/**
 * Briefing Lab orchestration — additive experiment path.
 * Default unpaid path uses heuristic Lab editors (no OpenAI/Tavily spend).
 * Paid OpenAI / fresh search require explicit founder env authorization.
 * In founder-paid mode, editorial stage failures are explicit (no silent heuristic fallback).
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import {
  LabEditionReviewSchema,
  LabResultSchema,
  LabSlateSchema,
  LabStorySchema,
  accountEditionResearchSpend,
  applyAccuracyGates,
  buildSyntheticLabCorpusDump,
  compareLabToProduction,
  describeCorpusProvenance,
  exportHasFullCorpus,
  heuristicEditionReview,
  heuristicLabSlate,
  heuristicLabSynthesize,
  packetsByClusterId,
  parseLabPrefs,
  renderLabBriefingMarkdown,
  sampleLabCandidatePool,
  shouldIssuePaidResearch,
  structuralRubricForStory,
  type BriefingLabDump,
  type LabCandidateCard,
  type LabCostReport,
  type LabEditionReview,
  type LabExperiment,
  type LabResult,
  type LabSlate,
  type LabStageMethod,
  type LabStory,
  type EvidencePacket,
  ResearchPlanSchema,
  researchQueriesForTier,
  sanitizeReaderProse,
} from "@signal/domain";
import { getLlmConfig } from "./config.js";
import {
  beginRunMetrics,
  completeJson,
  getRunLedgerDelta,
  summarizeRunLedger,
  type LlmCallResult,
} from "./provider.js";
import {
  ResearchOrchestrator,
  createResearchPlan,
  createResearchProvider,
  getResearchConfig,
  researchEventWithFixture,
  FileCostLedgerStore,
  MemoryCostLedgerStore,
  ResearchBudgetTracker,
  computeSpentUsd as computeSpentUsdFromLedger,
  worstCaseSearchReserveUsd,
  type CostLedgerStore,
  type ResearchOrchestrationResult,
} from "./research/index.js";

export const BRIEFING_LAB_PROMPT_VERSION = "signal-briefing-lab-v1";

export class BriefingLabStageError extends Error {
  readonly stage: string;
  constructor(stage: string, message: string) {
    super(`[briefing-lab:${stage}] ${message}`);
    this.name = "BriefingLabStageError";
    this.stage = stage;
  }
}

export interface RunBriefingLabOptions {
  dump: BriefingLabDump;
  experiment: LabExperiment;
  /** Force heuristic editors even if OpenAI is configured (CI / agents). */
  forceHeuristic?: boolean;
  /** Allow paid OpenAI calls — founder only; agents must leave false. */
  allowPaidInference?: boolean;
  /** Allow paid search on fresh experiment — founder only. */
  allowPaidSearch?: boolean;
  outDir?: string;
  candidateMin?: number;
  candidateMax?: number;
  /**
   * Inject a durable (or test) cost ledger for paid search.
   * Production paid path defaults to FileCostLedgerStore under SIGNAL_DATA_DIR.
   */
  costLedger?: CostLedgerStore;
  /** Optional path for FileCostLedgerStore when costLedger is not injected. */
  costLedgerPath?: string;
  /**
   * Test seam: inject a shared research orchestrator factory for paid fresh runs.
   * Production path builds one orchestrator with a shared budget tracker.
   */
  paidResearchFactory?: (ctx: {
    tracker: ResearchBudgetTracker;
    ledger: CostLedgerStore;
  }) => ResearchOrchestrator;
}

/**
 * Open the durable research cost ledger for paid Lab search.
 * Fail closed if historical spending cannot be read or verified.
 */
export async function openDurableLabSearchLedger(opts?: {
  ledger?: CostLedgerStore;
  ledgerPath?: string;
}): Promise<{ ledger: CostLedgerStore; source: string; historicalSpentUsd: number }> {
  if (opts?.ledger) {
    try {
      const entries = await opts.ledger.list();
      return {
        ledger: opts.ledger,
        source: "injected",
        historicalSpentUsd: computeSpentUsdFromLedger(entries, "search"),
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new BriefingLabStageError(
        "budget",
        `Historical search spending ledger unreadable (fail-closed): ${message}`,
      );
    }
  }
  try {
    const ledger = new FileCostLedgerStore(opts?.ledgerPath);
    const entries = await ledger.list();
    return {
      ledger,
      source: opts?.ledgerPath ?? "file:SIGNAL_DATA_DIR/cost-ledger/cost-stage-ledger.json",
      historicalSpentUsd: computeSpentUsdFromLedger(entries, "search"),
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new BriefingLabStageError(
      "budget",
      `Historical search spending ledger unreadable (fail-closed): ${message}`,
    );
  }
}

function labModelLabel(): string {
  const cfg = getLlmConfig();
  if (cfg.provider === "openai") return `openai:${cfg.openaiModel}`;
  if (cfg.provider === "ollama") return `ollama:${cfg.ollamaModel}`;
  return "heuristic";
}

function paidInferenceAuthorized(allowPaidInference: boolean): boolean {
  if (!allowPaidInference) return false;
  const cfg = getLlmConfig();
  return cfg.provider === "openai" && cfg.openaiAuthorized;
}

function stageMethod(
  method: LabStageMethod["method"],
  model?: string,
): LabStageMethod {
  return {
    method,
    model: model ?? (method === "llm" ? labModelLabel() : "heuristic"),
    promptVersion:
      method === "llm" ? BRIEFING_LAB_PROMPT_VERSION : undefined,
  };
}

async function llmLabSlate(
  cards: LabCandidateCard[],
  prefs: ReturnType<typeof parseLabPrefs>,
): Promise<{ slate: LabSlate; call: LlmCallResult } | null> {
  const system = `You are Signal Briefing Lab's editor-in-chief (${BRIEFING_LAB_PROMPT_VERSION}).
You have full editorial authority over today's briefing slate.
Select 5–10 stories from the candidate cards (fewer if the corpus is thin — never invent ids).
Group related stories, rank by significance, and name research objectives per story.
Do not merely copy productionBriefing flags. Prefer understanding over popularity.
Return ONE JSON object:
{
  "selected": [{"id":"...","rank":1,"groupId":"...","theme":"...","whySelected":"...","personalVsGlobal":"global|personal|both","researchObjectives":["development","historical_context","competing_perspectives","evidence_gaps","primary_source"]}],
  "deferred": [{"id":"...","reason":"..."}],
  "groups": [{"id":"...","label":"...","memberIds":["..."]}],
  "omissionsNote":"..."
}`;

  const user = JSON.stringify({
    prefs: {
      briefingLength: prefs.briefingLength,
      categories: prefs.categories,
    },
    candidates: cards.map((c) => ({
      id: c.id,
      title: c.title,
      topics: c.topics,
      publishers: c.publishers,
      sourceCount: c.sourceCount,
      globalImportance: c.globalImportance,
      discoveryScore: c.discoveryScore,
      snippet: c.snippet.slice(0, 220),
      previouslyReported: c.previouslyReported,
      materialUpdate: c.materialUpdate,
      inProductionBriefing: c.inProductionBriefing,
      stratum: c.stratum,
    })),
  });

  const completion = await completeJson({
    system,
    user,
    operation: "briefing_lab_slate",
    promptVersion: BRIEFING_LAB_PROMPT_VERSION,
    numPredict: 4096,
    schemaName: "signal_briefing_lab_slate",
    cacheParts: ["lab-slate", String(cards.length), String(prefs.briefingLength)],
    acceptCached: (content) => LabSlateSchema.safeParse(JSON.parse(content)).success,
  });

  if (!completion.content) return null;
  try {
    const parsed = LabSlateSchema.safeParse(JSON.parse(completion.content));
    if (!parsed.success) return null;
    const allow = new Set(cards.map((c) => c.id));
    const selected = parsed.data.selected.filter((s) => allow.has(s.id));
    return {
      slate: LabSlateSchema.parse({
        ...parsed.data,
        selected,
        deferred: parsed.data.deferred.filter((d) => allow.has(d.id)),
      }),
      call: completion,
    };
  } catch {
    return null;
  }
}

async function llmLabSynthesize(input: {
  card: LabCandidateCard;
  slateItem: LabSlate["selected"][number];
  packet?: EvidencePacket | null;
}): Promise<{ story: LabStory; call: LlmCallResult } | null> {
  const system = `You are Signal Briefing Lab's story synthesizer (${BRIEFING_LAB_PROMPT_VERSION}).
Write a coherent briefing story from the candidate card and evidence packet only.
Do NOT invent experts, statistics, or events absent from the materials.
Every factual claim MUST list sourceIds drawn only from provided document ids / publishers / urls.
Separate layers clearly:
- facts: established, attributed developments
- interpretation: why it matters / mechanism (label as interpretive)
- uncertainty: gaps, disputes, confidence limits
- implications: forward-looking watchpoints (inference, not fact)
Return ONE JSON object:
{"id":"...","rank":1,"headline":"...","facts":"...","interpretation":"...","uncertainty":"...","implications":"...","theme":"...","groupId":"...","whyIncluded":"...","sourcesUsed":["doc_or_publisher"],"factualClaims":[{"text":"...","sourceIds":["..."]}],"packetId":"optional"}`;

  const user = JSON.stringify({
    slate: input.slateItem,
    card: {
      id: input.card.id,
      title: input.card.title,
      topics: input.card.topics,
      publishers: input.card.publishers,
      snippet: input.card.snippet,
      globalImportance: input.card.globalImportance,
    },
    packet: input.packet
      ? {
          packetId: input.packet.packetId,
          sufficiency: input.packet.sufficiency,
          supportingEvidence: input.packet.supportingEvidence.slice(0, 6),
          conflictingEvidence: input.packet.conflictingEvidence.slice(0, 4),
          historicalContext: input.packet.historicalContext.slice(0, 4),
          unresolvedQuestions: input.packet.unresolvedQuestions.slice(0, 4),
          statistics: input.packet.statistics.slice(0, 4),
          excerpts: input.packet.excerpts.slice(0, 6).map((e) => ({
            text: e.text.slice(0, 400),
            sourceDocumentId: e.sourceDocumentId,
          })),
          documents: input.packet.documents.slice(0, 6).map((d) => ({
            id: d.id,
            publisher: d.publisher,
            title: d.title.slice(0, 120),
            url: d.url,
            sourceClass: d.sourceClass,
          })),
        }
      : null,
  });

  const completion = await completeJson({
    system,
    user,
    operation: "briefing_lab_synthesize",
    promptVersion: BRIEFING_LAB_PROMPT_VERSION,
    numPredict: 2048,
    schemaName: "signal_briefing_lab_story",
    cacheParts: [
      "lab-synth",
      input.card.id,
      input.packet?.packetId ?? "none",
    ],
    acceptCached: (content) => LabStorySchema.safeParse(JSON.parse(content)).success,
  });

  if (!completion.content) return null;
  try {
    const raw = JSON.parse(completion.content);
    const parsed = LabStorySchema.safeParse({
      ...raw,
      id: input.card.id,
      rank: input.slateItem.rank,
      facts: sanitizeReaderProse(String(raw.facts ?? ""), 800),
      interpretation: sanitizeReaderProse(String(raw.interpretation ?? ""), 600),
      uncertainty: sanitizeReaderProse(String(raw.uncertainty ?? ""), 500),
      implications: sanitizeReaderProse(String(raw.implications ?? ""), 500),
      headline: sanitizeReaderProse(String(raw.headline ?? input.card.title), 140),
      sourcesUsed: Array.isArray(raw.sourcesUsed) ? raw.sourcesUsed : [],
      factualClaims: Array.isArray(raw.factualClaims) ? raw.factualClaims : [],
      packetId: input.packet?.packetId,
    });
    return parsed.success ? { story: parsed.data, call: completion } : null;
  } catch {
    return null;
  }
}

async function llmEditionReview(
  stories: LabStory[],
): Promise<{ review: LabEditionReview; call: LlmCallResult } | null> {
  const system = `You are Signal Briefing Lab's final edition editor (${BRIEFING_LAB_PROMPT_VERSION}).
Evaluate the draft slate for redundancy, significance, balance, narrative coherence, and whether each story deserves inclusion.
You MAY remove weak stories. Keep ideally 5–10; fewer is fine if quality demands it.
Never invent new story ids. Stories with evidenceStatus other than verified must be removed.
Return ONE JSON object:
{"keptIds":["..."],"removed":[{"id":"...","reason":"..."}],"redundancyNotes":[],"balanceNotes":[],"coherenceNotes":[],"significanceNotes":[],"overallNote":"..."}`;

  const user = JSON.stringify({
    stories: stories.map((s) => ({
      id: s.id,
      rank: s.rank,
      headline: s.headline,
      theme: s.theme,
      facts: s.facts.slice(0, 280),
      interpretation: s.interpretation.slice(0, 200),
      evidenceStatus: s.evidenceStatus,
      accuracyGate: s.accuracyGate,
      accuracyGateReasons: s.accuracyGateReasons,
      plausibility: s.plausibility,
    })),
  });

  const completion = await completeJson({
    system,
    user,
    operation: "briefing_lab_edition_review",
    promptVersion: BRIEFING_LAB_PROMPT_VERSION,
    numPredict: 2048,
    schemaName: "signal_briefing_lab_review",
    cacheParts: ["lab-review", ...stories.map((s) => s.id)],
    acceptCached: (content) =>
      LabEditionReviewSchema.safeParse(JSON.parse(content)).success,
  });

  if (!completion.content) return null;
  try {
    const parsed = LabEditionReviewSchema.safeParse(JSON.parse(completion.content));
    if (!parsed.success) return null;
    const allow = new Set(stories.map((s) => s.id));
    return {
      review: LabEditionReviewSchema.parse({
        ...parsed.data,
        keptIds: parsed.data.keptIds.filter((id) => allow.has(id)),
        removed: parsed.data.removed.filter((r) => allow.has(r.id)),
      }),
      call: completion,
    };
  } catch {
    return null;
  }
}

interface LabResearchContext {
  experiment: LabExperiment;
  allowPaidSearch: boolean;
  /** Shared across the entire Lab run — durable for paid search. */
  tracker: ResearchBudgetTracker;
  ledger: CostLedgerStore;
  orchestrator: ResearchOrchestrator | null;
  editionCapUsd: number;
  cumulativeLimitUsd: number;
  historicalSpentUsd: number;
  editionNewSpendUsd: number;
  /** Actual new search spend this run (never clamped). */
  runSearchSpendUsd: number;
  skippedDueToBudget: number;
  budgetViolations: string[];
}

async function resolvePacketForStory(
  ctx: LabResearchContext,
  input: {
    clusterId: string;
    title: string;
    summary: string;
    topics: string[];
    cached: EvidencePacket | undefined;
    researchObjectives: string[];
  },
): Promise<{
  packet: EvidencePacket | null;
  searchCostUsd: number;
  skippedBudget: boolean;
}> {
  if (ctx.experiment === "cached") {
    return { packet: input.cached ?? null, searchCostUsd: 0, skippedBudget: false };
  }

  const event = {
    eventId: input.clusterId,
    title: input.title,
    summary: input.summary,
    topics: input.topics,
    durableEventKey: input.clusterId,
  };

  const researchCfg = getResearchConfig();
  const paid =
    ctx.allowPaidSearch &&
    researchCfg.searchEnabled &&
    researchCfg.allowPaidSearchNetwork &&
    (researchCfg.providerId === "tavily" || researchCfg.providerId === "exa");

  const desiredQueries = researchQueriesForTier("briefing", 8);

  if (!paid) {
    const basePlan = createResearchPlan(event, { maxQueries: desiredQueries });
    const plan = ResearchPlanSchema.parse({
      ...basePlan,
      objectives: [
        ...new Set([...basePlan.objectives, ...input.researchObjectives]),
      ],
    });
    const result = await researchEventWithFixture(event, {
      editionMode: "fixture",
    });
    // Fixture path ignores the plan contents for billing; keep call for continuity.
    void plan;
    const packet =
      result.packet.documents.length > 0
        ? result.packet
        : (input.cached ?? result.packet);
    return { packet, searchCostUsd: 0, skippedBudget: false };
  }

  if (!ctx.orchestrator) {
    throw new BriefingLabStageError(
      "research",
      "Paid search authorized but shared research orchestrator was not initialized.",
    );
  }

  // Enforce renewable edition cap before dispatch (cumulative envelope still
  // gated inside ResearchBudgetTracker.reserve).
  if (
    !shouldIssuePaidResearch({
      paidResearchAllowed: true,
      editionCapUsd: ctx.editionCapUsd,
      newSpendUsd: ctx.editionNewSpendUsd,
    })
  ) {
    ctx.skippedDueToBudget += 1;
    return {
      packet: input.cached ?? null,
      searchCostUsd: 0,
      skippedBudget: true,
    };
  }

  const remainingEdition = Math.max(
    0,
    ctx.editionCapUsd - ctx.editionNewSpendUsd,
  );
  const perQueryReserve = worstCaseSearchReserveUsd(
    researchCfg.providerId,
    researchCfg.maxRetries,
  );
  const affordableQueries =
    perQueryReserve <= 0
      ? desiredQueries
      : Math.floor(remainingEdition / perQueryReserve);
  if (affordableQueries < 1) {
    ctx.skippedDueToBudget += 1;
    return {
      packet: input.cached ?? null,
      searchCostUsd: 0,
      skippedBudget: true,
    };
  }

  // Refuse when durable cumulative ledger remaining cannot cover one query.
  let ledgerSpent: number;
  try {
    ledgerSpent = computeSpentUsdFromLedger(
      await ctx.ledger.list(),
      "search",
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new BriefingLabStageError(
      "budget",
      `Historical search spending ledger unreadable mid-run (fail-closed): ${message}`,
    );
  }
  if (
    ctx.cumulativeLimitUsd > 0 &&
    ledgerSpent + perQueryReserve > ctx.cumulativeLimitUsd + 1e-9
  ) {
    ctx.skippedDueToBudget += 1;
    return {
      packet: input.cached ?? null,
      searchCostUsd: 0,
      skippedBudget: true,
    };
  }

  const basePlan = createResearchPlan(event, {
    maxQueries: Math.min(desiredQueries, affordableQueries),
  });
  const plan = ResearchPlanSchema.parse({
    ...basePlan,
    objectives: [
      ...new Set([...basePlan.objectives, ...input.researchObjectives]),
    ],
  });

  const result: ResearchOrchestrationResult = await ctx.orchestrator.researchEvent(
    event,
    plan,
  );
  const accounted = accountEditionResearchSpend({
    packetCostUsd: result.job.costUsd,
    cacheHit: result.job.cacheHit,
  });
  // Preserve actual spend — never clamp to remaining budget.
  ctx.editionNewSpendUsd += accounted.newSpendUsd;
  ctx.runSearchSpendUsd += accounted.newSpendUsd;
  if (
    ctx.editionCapUsd > 0 &&
    ctx.editionNewSpendUsd > ctx.editionCapUsd + 1e-9
  ) {
    const over = Number(
      (ctx.editionNewSpendUsd - ctx.editionCapUsd).toFixed(6),
    );
    ctx.budgetViolations.push(
      `EDITION_CAP_OVERAGE: actual edition search spend ${ctx.editionNewSpendUsd.toFixed(6)} exceeded cap ${ctx.editionCapUsd} by ${over}`,
    );
  }

  return {
    packet: result.packet,
    searchCostUsd: accounted.newSpendUsd,
    skippedBudget: false,
  };
}

export async function runBriefingLab(
  opts: RunBriefingLabOptions,
): Promise<LabResult> {
  const forceHeuristic = opts.forceHeuristic ?? true;
  const allowPaidInference = opts.allowPaidInference ?? false;
  const allowPaidSearch = opts.allowPaidSearch ?? false;
  const dump = opts.dump;
  const prefs = parseLabPrefs(dump);
  const structuralNotes: string[] = [];
  const llmNotes: string[] = [];
  const synthesisMethods: Record<string, LabStageMethod> = {};

  const paidEditorialMode = allowPaidInference;
  if (paidEditorialMode) {
    if (forceHeuristic) {
      throw new BriefingLabStageError(
        "config",
        "Founder-paid inference mode cannot force heuristic editors. Omit --heuristic.",
      );
    }
    if (!paidInferenceAuthorized(true)) {
      throw new BriefingLabStageError(
        "config",
        "Paid inference requested but SIGNAL_LLM_PROVIDER=openai + OPENAI_API_KEY authorization is missing.",
      );
    }
  }

  if (!exportHasFullCorpus(dump)) {
    structuralNotes.push(
      "Export missing full_preselection corpus — re-run edition:export after Briefing Lab export fix.",
    );
  }

  const corpusProvenance = describeCorpusProvenance(dump);
  structuralNotes.push(`corpusKind:${corpusProvenance.corpusKind}`);
  if (corpusProvenance.mayIncludePostEditionMaterial) {
    structuralNotes.push(
      "CORPUS_MAY_INCLUDE_POST_EDITION_MATERIAL — not a faithful same-day replay.",
    );
  }

  const { cards, warnings } = sampleLabCandidatePool(dump, prefs, {
    min: opts.candidateMin,
    max: opts.candidateMax,
  });
  structuralNotes.push(...warnings);

  const cardMap = new Map(cards.map((c) => [c.id, c]));
  const cachedPackets = packetsByClusterId(dump);

  const useLlm = paidEditorialMode || (!forceHeuristic && getLlmConfig().provider === "ollama");
  const providerLabel = useLlm ? labModelLabel() : "heuristic";

  // Shared research budget for the entire Lab run.
  // Paid search uses the durable FileCostLedgerStore (cumulative history).
  // Unpaid/fixture paths use an empty in-memory ledger (no historical spend).
  const researchCfg = getResearchConfig();
  const editionCapUsd = allowPaidSearch
    ? researchCfg.bounds.editionResearchSpendingUsd || 0.35
    : 0;
  const searchLimitUsd = allowPaidSearch ? researchCfg.searchLimitUsd : 0;

  let ledger: CostLedgerStore;
  let ledgerSource: string;
  let historicalSpentUsd = 0;
  if (allowPaidSearch && opts.experiment === "fresh") {
    const opened = await openDurableLabSearchLedger({
      ledger: opts.costLedger,
      ledgerPath: opts.costLedgerPath,
    });
    ledger = opened.ledger;
    ledgerSource = opened.source;
    historicalSpentUsd = opened.historicalSpentUsd;
    structuralNotes.push(
      `search_ledger:${ledgerSource}:historical_spent=${historicalSpentUsd}`,
    );
  } else {
    ledger = opts.costLedger ?? new MemoryCostLedgerStore();
    ledgerSource = opts.costLedger ? "injected" : "memory:unpaid";
  }

  const envelope = {
    ...researchCfg.envelope,
    searchEnabled: Boolean(allowPaidSearch && researchCfg.searchEnabled),
    searchLimitUsd,
  };
  const tracker = new ResearchBudgetTracker(envelope, ledger);
  let sharedOrch: ResearchOrchestrator | null = null;
  if (
    opts.experiment === "fresh" &&
    allowPaidSearch &&
    researchCfg.searchEnabled &&
    researchCfg.allowPaidSearchNetwork &&
    (researchCfg.providerId === "tavily" || researchCfg.providerId === "exa")
  ) {
    // If cumulative history already exhausts the founder ceiling, do not
    // construct a live paid orchestrator path that could dispatch searches.
    const cumulativeExhausted =
      searchLimitUsd > 0 && historicalSpentUsd + 1e-9 >= searchLimitUsd;
    if (cumulativeExhausted) {
      structuralNotes.push(
        `CUMULATIVE_SEARCH_EXHAUSTED: historical ${historicalSpentUsd} >= limit ${searchLimitUsd}`,
      );
    } else {
      sharedOrch =
        opts.paidResearchFactory?.({ tracker, ledger }) ??
        new ResearchOrchestrator({
          provider: createResearchProvider({
            providerId: researchCfg.providerId,
            config: researchCfg,
          }),
          config: {
            ...researchCfg,
            searchLimitUsd,
            bounds: {
              ...researchCfg.bounds,
              providerSpendingUsd: searchLimitUsd,
              editionResearchSpendingUsd: editionCapUsd,
            },
            envelope,
          },
          budgetTracker: tracker,
          costLedger: ledger,
          editionMode: "live",
        });
    }
  }

  const researchCtx: LabResearchContext = {
    experiment: opts.experiment,
    allowPaidSearch,
    tracker,
    ledger,
    orchestrator: sharedOrch,
    editionCapUsd,
    cumulativeLimitUsd: searchLimitUsd,
    historicalSpentUsd,
    editionNewSpendUsd: 0,
    runSearchSpendUsd: 0,
    skippedDueToBudget: 0,
    budgetViolations: [],
  };

  const inferenceCheckpoint = beginRunMetrics();

  let slate: LabSlate;
  let slateMethod: LabStageMethod;
  if (useLlm) {
    const llmSlate = await llmLabSlate(cards, prefs);
    if (!llmSlate) {
      if (paidEditorialMode) {
        throw new BriefingLabStageError(
          "slate",
          "Editorial selection LLM call failed; refusing silent heuristic fallback in paid mode.",
        );
      }
      slate = heuristicLabSlate(cards, prefs);
      slateMethod = stageMethod("heuristic");
      structuralNotes.push("SLATE_UNPAID_FALLBACK_HEURISTIC");
    } else {
      slate = llmSlate.slate;
      slateMethod = stageMethod("llm");
      llmNotes.push(`slate:llm:${llmSlate.call.model}`);
    }
  } else {
    slate = heuristicLabSlate(cards, prefs);
    slateMethod = stageMethod("heuristic");
    structuralNotes.push("slate:heuristic");
  }

  const draftStories: LabStory[] = [];
  const usedPackets = new Map<string, EvidencePacket>(cachedPackets);

  // If cumulative history already exhausted the ceiling, count every selected
  // story as budget-skipped without dispatching paid search.
  if (
    allowPaidSearch &&
    opts.experiment === "fresh" &&
    searchLimitUsd > 0 &&
    historicalSpentUsd + 1e-9 >= searchLimitUsd
  ) {
    researchCtx.skippedDueToBudget += slate.selected.length;
    for (const item of slate.selected) {
      structuralNotes.push(`research_skipped_budget:${item.id}:cumulative_exhausted`);
    }
  }

  for (const item of slate.selected) {
    const card = cardMap.get(item.id);
    if (!card) continue;

    // When cumulative is exhausted we still synthesize from cached packets only.
    const skipPaidDispatch =
      allowPaidSearch &&
      opts.experiment === "fresh" &&
      searchLimitUsd > 0 &&
      historicalSpentUsd + 1e-9 >= searchLimitUsd;

    const { packet, searchCostUsd, skippedBudget } = skipPaidDispatch
      ? {
          packet: cachedPackets.get(card.id) ?? null,
          searchCostUsd: 0,
          skippedBudget: true,
        }
      : await resolvePacketForStory(researchCtx, {
          clusterId: card.id,
          title: card.title,
          summary: card.snippet,
          topics: card.topics,
          cached: cachedPackets.get(card.id),
          researchObjectives: item.researchObjectives,
        });
    if (skippedBudget && !skipPaidDispatch) {
      structuralNotes.push(`research_skipped_budget:${card.id}`);
    }
    void searchCostUsd;
    if (packet) usedPackets.set(card.id, packet);

    if (useLlm) {
      const llmStory = await llmLabSynthesize({ card, slateItem: item, packet });
      if (!llmStory) {
        if (paidEditorialMode) {
          throw new BriefingLabStageError(
            "synthesis",
            `Synthesis LLM call failed for ${card.id}; refusing silent heuristic fallback in paid mode.`,
          );
        }
        draftStories.push(
          heuristicLabSynthesize({ card, slateItem: item, packet }),
        );
        synthesisMethods[card.id] = stageMethod("heuristic");
        structuralNotes.push(`synth:unpaid_fallback_heuristic:${card.id}`);
      } else {
        draftStories.push(llmStory.story);
        synthesisMethods[card.id] = stageMethod("llm", llmStory.call.model);
        llmNotes.push(`synth:llm:${card.id}:${llmStory.call.model}`);
      }
    } else {
      draftStories.push(
        heuristicLabSynthesize({ card, slateItem: item, packet }),
      );
      synthesisMethods[card.id] = stageMethod("heuristic");
      structuralNotes.push(`synth:heuristic:${card.id}`);
    }
  }

  const gated = applyAccuracyGates(draftStories, cardMap, usedPackets);

  let editionReview: LabEditionReview;
  let reviewMethod: LabStageMethod;
  if (useLlm) {
    const llmReview = await llmEditionReview(gated);
    if (!llmReview) {
      if (paidEditorialMode) {
        throw new BriefingLabStageError(
          "review",
          "Edition review LLM call failed; refusing silent heuristic fallback in paid mode.",
        );
      }
      editionReview = heuristicEditionReview(gated, prefs);
      reviewMethod = stageMethod("heuristic");
      structuralNotes.push("REVIEW_UNPAID_FALLBACK_HEURISTIC");
    } else {
      const accuracyFails = gated
        .filter((s) => s.evidenceStatus !== "verified")
        .map((s) => s.id);
      const removed = [
        ...llmReview.review.removed,
        ...accuracyFails
          .filter((id) => !llmReview.review.removed.some((r) => r.id === id))
          .map((id) => ({
            id,
            reason: "evidence_status_forced",
          })),
      ];
      const removedSet = new Set(removed.map((r) => r.id));
      editionReview = LabEditionReviewSchema.parse({
        ...llmReview.review,
        keptIds: llmReview.review.keptIds.filter(
          (id) => !removedSet.has(id) && gated.some((s) => s.id === id),
        ),
        removed,
      });
      reviewMethod = stageMethod("llm", llmReview.call.model);
      llmNotes.push(`review:llm:${llmReview.call.model}`);
    }
  } else {
    editionReview = heuristicEditionReview(gated, prefs);
    reviewMethod = stageMethod("heuristic");
    structuralNotes.push("review:heuristic");
  }

  const keptSet = new Set(editionReview.keptIds);
  const publishedStories = gated
    .filter(
      (s) =>
        keptSet.has(s.id) &&
        s.accuracyGate === "pass" &&
        s.evidenceStatus === "verified",
    )
    .map((s, idx) => ({
      ...s,
      rank: idx + 1,
      removedByEditionReview: false,
    }));

  const removedMap = new Map(
    editionReview.removed.map((r) => [r.id, r.reason]),
  );
  const stories = gated.map((s) =>
    removedMap.has(s.id) || !keptSet.has(s.id)
      ? {
          ...s,
          removedByEditionReview: true,
          removalReason:
            removedMap.get(s.id) ??
            (s.evidenceStatus !== "verified"
              ? `evidence_status:${s.evidenceStatus}`
              : "edition_review"),
        }
      : s,
  );

  const compare = compareLabToProduction(
    dump.briefingIds ?? [],
    publishedStories.map((s) => s.id),
  );

  const rubricStories: Record<string, ReturnType<typeof structuralRubricForStory>> =
    {};
  for (const s of publishedStories) {
    rubricStories[s.id] = structuralRubricForStory(s, {
      inProduction: (dump.briefingIds ?? []).includes(s.id),
    });
  }

  const markdown = renderLabBriefingMarkdown({
    editionDate: dump.edition?.editionDate,
    experiment: opts.experiment,
    stories: publishedStories,
    editionReview,
    compare,
    omissionsNote: slate.omissionsNote,
  });

  const inferenceDelta = summarizeRunLedger(getRunLedgerDelta(inferenceCheckpoint));
  let ledgerSpentSearch = historicalSpentUsd;
  try {
    ledgerSpentSearch = computeSpentUsdFromLedger(
      await ledger.list(),
      "search",
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new BriefingLabStageError(
      "budget",
      `Historical search spending ledger unreadable at finalize (fail-closed): ${message}`,
    );
  }
  const runSearchSpend = researchCtx.runSearchSpendUsd;
  const editionOverageUsd = Math.max(
    0,
    Number((researchCtx.editionNewSpendUsd - editionCapUsd).toFixed(6)),
  );
  const cumulativeOverageUsd = Math.max(
    0,
    Number((ledgerSpentSearch - searchLimitUsd).toFixed(6)),
  );
  if (searchLimitUsd > 0 && cumulativeOverageUsd > 0) {
    researchCtx.budgetViolations.push(
      `CUMULATIVE_CAP_OVERAGE: durable search spend ${ledgerSpentSearch.toFixed(6)} exceeded limit ${searchLimitUsd} by ${cumulativeOverageUsd}`,
    );
  }
  for (const v of researchCtx.budgetViolations) {
    structuralNotes.push(v);
  }
  const costs: LabCostReport = {
    inference: {
      authorized: allowPaidInference,
      actualUsd: Number(inferenceDelta.costUsd.toFixed(6)),
      reservedUsd: 0,
      cacheSavingsUsd: Number(inferenceDelta.cacheSavingsUsd.toFixed(6)),
      inputTokens: inferenceDelta.inputTokens,
      outputTokens: inferenceDelta.outputTokens,
      calls: inferenceDelta.calls,
      cacheHits: inferenceDelta.cacheHits,
    },
    search: {
      authorized: allowPaidSearch,
      editionCapUsd,
      cumulativeLimitUsd: searchLimitUsd,
      historicalSpentUsd: Number(historicalSpentUsd.toFixed(6)),
      actualUsd: Number(runSearchSpend.toFixed(6)),
      ledgerSpentUsd: Number(ledgerSpentSearch.toFixed(6)),
      skippedDueToBudget: researchCtx.skippedDueToBudget,
      editionOverageUsd: editionCapUsd > 0 ? editionOverageUsd : 0,
      cumulativeOverageUsd: searchLimitUsd > 0 ? cumulativeOverageUsd : 0,
      budgetViolations: [...new Set(researchCtx.budgetViolations)],
      ledgerSource,
    },
    totalActualUsd: Number(
      (inferenceDelta.costUsd + runSearchSpend).toFixed(6),
    ),
  };

  // Never claim paid inference was $0 when authorized calls ran.
  if (
    allowPaidInference &&
    inferenceDelta.calls > 0 &&
    costs.inference.actualUsd <= 0 &&
    inferenceDelta.cacheHits < inferenceDelta.calls
  ) {
    structuralNotes.push(
      "INFERENCE_COST_ANOMALY: paid inference calls recorded without positive actualUsd — check usage ledger.",
    );
  }

  const result = LabResultSchema.parse({
    _meta: {
      label: "briefing-lab",
      experiment: opts.experiment,
      provider: providerLabel,
      noPaidCalls: !(allowPaidInference || allowPaidSearch),
      synthetic: Boolean(dump._meta?.synthetic || dump.edition?.isFixture),
      candidatePoolSize: cards.length,
      generatedAt: new Date().toISOString(),
      costEstimateUsd: {
        // Mirrors actuals — never invents a lower clamped figure.
        inference: costs.inference.actualUsd,
        search: costs.search.actualUsd,
        total: costs.totalActualUsd,
      },
      costs,
      corpusProvenance,
      stageMethods: {
        slate: slateMethod,
        synthesis: synthesisMethods,
        review: reviewMethod,
      },
    },
    slate,
    stories,
    publishedStories,
    editionReview,
    compare,
    rubric: { stories: rubricStories },
    evaluations: {
      structural: structuralNotes,
      llm: llmNotes,
      human: [],
    },
    markdown,
  });

  if (opts.outDir) {
    const dir = resolve(opts.outDir);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      resolve(dir, "lab-result.json"),
      JSON.stringify(result, null, 2),
    );
    writeFileSync(resolve(dir, "briefing.md"), result.markdown);
  }

  return result;
}

export { buildSyntheticLabCorpusDump };
