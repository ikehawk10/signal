/**
 * Briefing Lab orchestration — additive experiment path.
 * Default unpaid path uses heuristic Lab editors (no OpenAI/Tavily spend).
 * Paid OpenAI / fresh search require explicit founder env authorization.
 * In founder-paid mode, editorial stage failures are explicit (no silent heuristic fallback).
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import {
  LAB_DEFERRED_NEAR_MISS_MAX,
  LabEditionReviewSchema,
  LabResultSchema,
  LabSlateSchema,
  LabStorySchema,
  accountEditionResearchSpend,
  applyAccuracyGates,
  buildSyntheticLabCorpusDump,
  citationsFromPacket,
  compareLabExperiments,
  compareLabToProduction,
  describeCorpusProvenance,
  emptyLabCostReport,
  exportHasFullCorpus,
  hasUsableEvidence,
  heuristicEditionReview,
  heuristicLabSlate,
  heuristicLabSynthesize,
  lockedSlateFromLabResult,
  normalizeLabResult,
  packetsByClusterId,
  parseLabPrefs,
  renderLabBriefingMarkdown,
  sampleLabCandidatePool,
  shouldIssuePaidResearch,
  structuralRubricForStory,
  summarizeLabResearchOutcomes,
  type BriefingLabDump,
  type LabCandidateCard,
  type LabCompletionStatus,
  type LabCostReport,
  type LabEditionReview,
  type LabExperiment,
  type LabExperimentCompare,
  type LabResult,
  type LabSlate,
  type LabStageMethod,
  type LabStory,
  type LabStoryResearchOutcome,
  type EvidencePacket,
  type ResearchProvider,
  ResearchPlanSchema,
  researchQueriesForTier,
  sanitizeReaderProse,
  planLabV2Budget,
} from "@signal/domain";
import { getLlmConfig } from "./config.js";
import { labFormatSchemaForProvider } from "./briefing-lab-json-schema.js";
import {
  beginRunMetrics,
  completeJson,
  getRunLedgerDelta,
  summarizeRunLedger,
  type LlmCallResult,
  type LlmFailureClass,
} from "./provider.js";
import {
  ResearchOrchestrator,
  createResearchPlan,
  extendPlanWithLabObjectives,
  getResearchConfig,
  researchEventWithFixture,
  FileCostLedgerStore,
  MemoryCostLedgerStore,
  ResearchBudgetTracker,
  computeSpentUsd as computeSpentUsdFromLedger,
  worstCaseHealthReserveUsd,
  worstCaseSearchReserveUsd,
  type CostLedgerStore,
  type ResearchOrchestrationResult,
} from "./research/index.js";
import {
  LabCheckpointStore,
  assertLabLiveResearchReadiness,
  createLabResearchOrchestrator,
  labEvidencePacketFingerprint,
  labResearchCheckpointFingerprint,
  labStorySkippedSynthesis,
  labSynthesisCheckpointFingerprint,
  outcomeFromPacket,
} from "./briefing-lab-research.js";
import { RESEARCH_WORKFLOW_VERSION } from "./research/index.js";
import {
  assertLiveAdaptersNotMocks,
  buildLabV2ReviewRequest,
  createLlmDirector,
  resolveLabV2Adapters,
  runInvestigativeAgent,
  MockContentExtractAdapter,
  MockSemanticClaimAssessor,
} from "./briefing-lab-v2/index.js";
import {
  createLlmJournalist,
  reconcileMissedV3NvidiaRetrievalSpend,
  runLabV3Pipeline,
  type LabV3Journalist,
} from "./briefing-lab-v3/index.js";
import { FixtureResearchProvider } from "./research/providers/fixture.js";
import {
  resolveSignalTracer,
  type SignalSpan,
  type SignalTracer,
} from "./langsmith/tracer.js";
import {
  LANGSMITH_SPAN,
  startEditionTrace,
  withSpan,
} from "./langsmith/instrumentation.js";

export const BRIEFING_LAB_PROMPT_VERSION = "signal-briefing-lab-v3";

export { BriefingLabStageError } from "./briefing-lab-errors.js";
import { BriefingLabStageError } from "./briefing-lab-errors.js";
import {
  CombinedCeilingBudgetTracker,
  LabCombinedBudget,
  UnifiedCostLedgerStore,
  readSearchSpendFromLedger,
  reconcileSearchSpendReadings,
} from "./briefing-lab-budget.js";

/** Structured diagnostics for a failed Lab LLM stage (fail-closed). */
export interface LabStageFailureDiagnostics {
  kind:
    | "provider_error"
    | "truncated"
    | "json_parse"
    | "zod_validation"
    | "empty_content"
    | "unknown";
  failureClass?: LlmFailureClass;
  truncated?: boolean;
  providerError?: string;
  parseError?: string;
  zodIssues?: string[];
  refusal?: string;
  provider?: string;
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  estimatedCostUsd?: number;
  cacheHit?: boolean;
}

function formatStageFailureMessage(
  headline: string,
  diagnostics?: LabStageFailureDiagnostics,
): string {
  if (!diagnostics) return headline;
  const parts = [headline, `kind=${diagnostics.kind}`];
  if (diagnostics.failureClass) parts.push(`failureClass=${diagnostics.failureClass}`);
  if (diagnostics.truncated) parts.push("truncated=true");
  if (diagnostics.providerError) {
    parts.push(`providerError=${diagnostics.providerError.slice(0, 400)}`);
  }
  if (diagnostics.parseError) {
    parts.push(`parseError=${diagnostics.parseError.slice(0, 240)}`);
  }
  if (diagnostics.zodIssues?.length) {
    parts.push(`zod=${diagnostics.zodIssues.slice(0, 6).join("; ")}`);
  }
  if (diagnostics.refusal) parts.push(`refusal=${diagnostics.refusal.slice(0, 160)}`);
  if (diagnostics.provider || diagnostics.model) {
    parts.push(`model=${diagnostics.provider ?? "?"}/${diagnostics.model ?? "?"}`);
  }
  if (
    diagnostics.inputTokens != null ||
    diagnostics.outputTokens != null ||
    diagnostics.estimatedCostUsd != null
  ) {
    parts.push(
      `tokens_in=${diagnostics.inputTokens ?? 0}/out=${diagnostics.outputTokens ?? 0}/usd=${diagnostics.estimatedCostUsd ?? 0}`,
    );
  }
  return parts.join(" | ");
}

function diagnosticsFromCall(
  call: LlmCallResult,
  extras?: Partial<LabStageFailureDiagnostics>,
): LabStageFailureDiagnostics {
  const inferredKind: LabStageFailureDiagnostics["kind"] = call.truncated
    ? "truncated"
    : call.error
      ? "provider_error"
      : "empty_content";
  return {
    failureClass: call.failureClass,
    truncated: call.truncated,
    providerError: call.error,
    refusal: call.refusal,
    provider: call.provider,
    model: call.model,
    inputTokens: call.inputTokensEst,
    outputTokens: call.outputTokensEst,
    estimatedCostUsd: call.estimatedCostUsd,
    cacheHit: call.provider === "cache",
    ...extras,
    kind: extras?.kind ?? inferredKind,
  };
}

function safeAcceptCached(
  parse: (content: string) => boolean,
): (content: string) => boolean {
  return (content) => {
    try {
      return parse(content);
    } catch {
      return false;
    }
  };
}

function writeLabFailureArtifact(
  outDir: string | undefined,
  payload: Record<string, unknown>,
): string | undefined {
  if (!outDir) return undefined;
  const dir = resolve(outDir);
  mkdirSync(dir, { recursive: true });
  const path = resolve(dir, "lab-failure.json");
  writeFileSync(path, JSON.stringify(payload, null, 2));
  return path;
}

function inferenceCostSnapshot(checkpoint: { ledgerIndex: number }): LabCostReport["inference"] {
  const delta = summarizeRunLedger(getRunLedgerDelta(checkpoint));
  return {
    authorized: true,
    actualUsd: Number(delta.costUsd.toFixed(6)),
    reservedUsd: 0,
    cacheSavingsUsd: Number(delta.cacheSavingsUsd.toFixed(6)),
    inputTokens: delta.inputTokens,
    outputTokens: delta.outputTokens,
    calls: delta.calls,
    cacheHits: delta.cacheHits,
  };
}

function throwPaidStageFailure(input: {
  stage: string;
  headline: string;
  diagnostics: LabStageFailureDiagnostics;
  outDir?: string;
  experiment: LabExperiment;
  inferenceCheckpoint: { ledgerIndex: number };
  allowPaidSearch: boolean;
  editionCapUsd: number;
  searchLimitUsd: number;
  historicalSpentUsd: number;
  runSearchSpendUsd: number;
  skippedDueToBudget: number;
  budgetViolations: string[];
  ledgerSource: string;
  extra?: Record<string, unknown>;
}): never {
  const inference = inferenceCostSnapshot(input.inferenceCheckpoint);
  const searchActual = Number(input.runSearchSpendUsd.toFixed(6));
  const failureArtifactPath = writeLabFailureArtifact(input.outDir, {
    stage: input.stage,
    experiment: input.experiment,
    generatedAt: new Date().toISOString(),
    diagnostics: input.diagnostics,
    costs: {
      inference,
      search: {
        authorized: input.allowPaidSearch,
        editionCapUsd: input.editionCapUsd,
        cumulativeLimitUsd: input.searchLimitUsd,
        historicalSpentUsd: input.historicalSpentUsd,
        actualUsd: searchActual,
        ledgerSpentUsd: Number(
          (input.historicalSpentUsd + input.runSearchSpendUsd).toFixed(6),
        ),
        skippedDueToBudget: input.skippedDueToBudget,
        editionOverageUsd: 0,
        cumulativeOverageUsd: 0,
        budgetViolations: [...input.budgetViolations],
        ledgerSource: input.ledgerSource,
      },
      totalActualUsd: Number((inference.actualUsd + searchActual).toFixed(6)),
    },
    promptVersion: BRIEFING_LAB_PROMPT_VERSION,
    ...input.extra,
  });
  throw new BriefingLabStageError(
    input.stage,
    formatStageFailureMessage(input.headline, input.diagnostics),
    { diagnostics: input.diagnostics, failureArtifactPath },
  );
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
   * Lock the editorial slate from Experiment A (skip slate LLM).
   * Enables controlled A→B research comparison on the same eight stories.
   */
  lockedSlate?: LabSlate;
  /** Prior Exp A lab-result for story-by-story research-quality comparison. */
  compareWith?: LabResult;
  /**
   * Combined inference+search ceiling for this Lab run (Experiment B default $0.75).
   * Fail closed when authorization/ledger is unavailable; does not erase history.
   */
  combinedLimitUsd?: number;
  /**
   * Inject a durable (or test) cost ledger for paid search.
   * Production paid path defaults to FileCostLedgerStore under SIGNAL_DATA_DIR.
   */
  costLedger?: CostLedgerStore;
  /** Optional path for FileCostLedgerStore when costLedger is not injected. */
  costLedgerPath?: string;
  /**
   * Additional searchable spend histories to reconcile (e.g. production
   * DrizzleCostLedgerStore). Required for paid fresh search unless tests inject
   * a single `costLedger` with `skipProductionLedgerReconcile`.
   */
  productionSearchLedger?: CostLedgerStore;
  /** Test/founder escape: skip requiring production DB ledger reconciliation. */
  skipProductionLedgerReconcile?: boolean;
  /** Founder: accept max(file, db) when ledgers diverge slightly. */
  acceptLedgerMaxOnDivergence?: boolean;
  /**
   * Recovery: serve durable LLM cache hits only; refuse paid provider dispatch
   * on cache miss. Does not increase budgets or reset ledgers.
   */
  cacheOnly?: boolean;
  /**
   * Test seam: inject a shared research orchestrator factory for paid fresh runs.
   * Production path builds one orchestrator with a shared budget tracker.
   */
  paidResearchFactory?: (ctx: {
    tracker: ResearchBudgetTracker;
    ledger: CostLedgerStore;
  }) => ResearchOrchestrator;
  /**
   * Lab research engine. Default `v1` (deterministic orchestrator).
   * `v2` enables the bounded investigative agent (Lab-only; opt-in via CLI).
   * `v3` enables staged Scope→Research→Dossier→Journalism→Verify (Lab-only).
   */
  researchEngine?: "v1" | "v2" | "v3";
  /**
   * Test-only V2 agent overrides (scripted director / mock extract / semantic).
   * Production CLI never sets this — default remains model-directed.
   */
  v2AgentOverrides?: {
    director?: import("./briefing-lab-v2/agent.js").LabV2AgentDirector;
    directorMode?: "llm" | "scripted";
    worldIdByStoryId?: Record<string, import("./briefing-lab-v2/fixtures.js").LabV2FixtureWorldId>;
    provider?: import("@signal/domain").ResearchProvider;
    extractAdapter?: import("./briefing-lab-v2/extract.js").ContentExtractPort;
    semanticAssessor?: import("./briefing-lab-v2/semantic.js").SemanticClaimAssessor;
  };
  /**
   * Explicit offline/test V3 overrides (scripted researcher / structural journalist / mocks).
   * Authorized live V3 refuses implicit scripted/structural/mock defaults.
   */
  v3Overrides?: {
    director?: import("./briefing-lab-v2/agent.js").LabV2AgentDirector;
    journalist?: LabV3Journalist;
    provider?: import("@signal/domain").ResearchProvider;
    extractAdapter?: import("./briefing-lab-v2/extract.js").ContentExtractPort;
    semanticAssessor?: import("./briefing-lab-v2/semantic.js").SemanticClaimAssessor;
    /** When true, allow scripted/structural/mock adapters for offline tests. */
    allowOfflineTestDoubles?: boolean;
  };
  /**
   * Optional LangSmith tracer. When omitted, resolves from env (disabled by
   * default). Tracing is observational only — never gates spend or publication.
   */
  tracer?: SignalTracer;
}

/**
 * Open the unified durable search ledger.
 * Production DB (`DrizzleCostLedgerStore`) is authoritative.
 *
 * - `readOnly: true` (preflight): in-memory union by entry id only — never
 *   calls append/updateEntry/import on either store.
 * - paid execution (default): imports unique historical file rows into the DB
 *   so every reservation sees durable full history via list().
 *
 * Fail closed if history cannot be read. Does not raise SIGNAL_SEARCH_LIMIT_USD.
 */
export async function openDurableLabSearchLedger(opts?: {
  ledger?: CostLedgerStore;
  ledgerPath?: string;
  productionSearchLedger?: CostLedgerStore;
  skipProductionLedgerReconcile?: boolean;
  acceptLedgerMaxOnDivergence?: boolean;
  /** When true, compute union in memory only — no persistent ledger mutation. */
  readOnly?: boolean;
}): Promise<{
  ledger: CostLedgerStore;
  source: string;
  historicalSpentUsd: number;
  reconcileNotes: string[];
}> {
  const reconcileNotes: string[] = [];

  let fileLedger: CostLedgerStore | null = null;
  let fileSource = "file:SIGNAL_DATA_DIR/cost-ledger/cost-stage-ledger.json";
  if (opts?.ledger && !opts.productionSearchLedger) {
    // Test/injected single-ledger path — treat as the full history store.
    const reading = await readSearchSpendFromLedger("injected", opts.ledger);
    reconcileNotes.push(`search_history:injected=${reading.spentUsd.toFixed(6)}`);
    return {
      ledger: opts.ledger,
      source: "injected",
      historicalSpentUsd: reading.spentUsd,
      reconcileNotes,
    };
  }

  if (opts?.ledger) {
    fileLedger = opts.ledger;
    fileSource = "injected_file_side";
  } else {
    try {
      fileLedger = new FileCostLedgerStore(opts?.ledgerPath);
      fileSource =
        opts?.ledgerPath ?? "file:SIGNAL_DATA_DIR/cost-ledger/cost-stage-ledger.json";
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new BriefingLabStageError(
        "budget",
        `Historical search spending file ledger unreadable (fail-closed): ${message}`,
      );
    }
  }

  const skipProd =
    opts?.skipProductionLedgerReconcile === true ||
    process.env.SIGNAL_LAB_SKIP_PRODUCTION_LEDGER === "true";

  if (!opts?.productionSearchLedger) {
    if (!skipProd) {
      throw new BriefingLabStageError(
        "budget",
        "Paid Lab search requires the production DB search ledger (DrizzleCostLedgerStore) as the authoritative store. Pass productionSearchLedger or set SIGNAL_LAB_SKIP_PRODUCTION_LEDGER=true only after founder acknowledgment that DB history is unavailable.",
      );
    }
    reconcileNotes.push(
      "production_ledger_skipped:founder_or_test_override:file_only",
    );
    const reading = await readSearchSpendFromLedger(fileSource, fileLedger);
    reconcileNotes.push(
      `search_history:${fileSource}=${reading.spentUsd.toFixed(6)}`,
    );
    return {
      ledger: fileLedger,
      source: fileSource,
      historicalSpentUsd: reading.spentUsd,
      reconcileNotes,
    };
  }

  const readOnly = opts.readOnly === true;
  const unified = new UnifiedCostLedgerStore(
    opts.productionSearchLedger,
    fileLedger,
    { mirrorWritesToSecondary: !readOnly, readOnly },
  );

  if (readOnly) {
    const inspected = await unified.inspectMerge();
    reconcileNotes.push(...inspected.notes);
    reconcileNotes.push(
      "unified_ledger:authoritative=production:drizzle_cost_stage_ledger:mode=read_only_in_memory_union",
    );
  } else {
    const imported = await unified.importUniqueSecondaryEntries();
    reconcileNotes.push(...imported.notes);
    reconcileNotes.push(
      "unified_ledger:authoritative=production:drizzle_cost_stage_ledger:mode=paid_import",
    );
  }

  // Diagnostic: raw per-source sums (union spend is authoritative).
  const prodReading = await readSearchSpendFromLedger(
    "production:drizzle_cost_stage_ledger",
    opts.productionSearchLedger,
  );
  const fileReading = await readSearchSpendFromLedger(fileSource, fileLedger);
  reconcileNotes.push(
    `search_history:${prodReading.source}=${prodReading.spentUsd.toFixed(6)}`,
  );
  reconcileNotes.push(
    `search_history:${fileReading.source}=${fileReading.spentUsd.toFixed(6)}`,
  );

  const acceptMax =
    opts.acceptLedgerMaxOnDivergence === true ||
    process.env.SIGNAL_LAB_ACCEPT_LEDGER_MAX === "true";
  // Soft diagnostic only — union-by-id is the spend used for reservations.
  try {
    reconcileSearchSpendReadings({
      readings: [fileReading, prodReading],
      acceptMaxOnDivergence: true,
    });
  } catch {
    /* unreachable with acceptMax */
  }
  if (
    Math.abs(prodReading.spentUsd - fileReading.spentUsd) > 0.01 + 1e-9 &&
    !acceptMax
  ) {
    reconcileNotes.push(
      `search_ledger_sum_divergence:file=$${fileReading.spentUsd.toFixed(4)}:db=$${prodReading.spentUsd.toFixed(4)}:using_unified_union_by_id`,
    );
  }

  const historicalSpentUsd = computeSpentUsdFromLedger(
    await unified.list(),
    "search",
  );
  reconcileNotes.push(
    `search_history:unified_union=${historicalSpentUsd.toFixed(6)}`,
  );

  return {
    ledger: unified,
    source: readOnly
      ? "unified:production_db+file:read_only"
      : "unified:production_db+file",
    historicalSpentUsd,
    reconcileNotes,
  };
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

type LabLlmStageResult<T> =
  | { ok: true; value: T; call: LlmCallResult }
  | { ok: false; call: LlmCallResult; diagnostics: LabStageFailureDiagnostics };

export interface LabLlmRequestPayload {
  system: string;
  user: string;
  formatSchema: Record<string, unknown>;
  numPredict: number;
  schemaName: string;
  operation: string;
}

/** Actual slate request payload (used for both dispatch and cost reservation). */
export function buildLabSlateRequest(
  cards: LabCandidateCard[],
  prefs: ReturnType<typeof parseLabPrefs>,
): LabLlmRequestPayload {
  const cfg = getLlmConfig();
  const system = `You are Signal Briefing Lab's editor-in-chief (${BRIEFING_LAB_PROMPT_VERSION}).
You have full editorial authority over today's briefing slate.
Select 5–10 stories from the candidate cards (fewer if the corpus is thin — never invent ids).
Group related stories, rank by significance, and name research objectives per story.
Do not merely copy productionBriefing flags. Prefer understanding over popularity.
CRITICAL OUTPUT BUDGET: deferred[] is ONLY for up to ${LAB_DEFERRED_NEAR_MISS_MAX} near-misses with short reasons.
Do NOT list or explain every rejected candidate — put the rest in a brief omissionsNote.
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
    deferredBudget: {
      maxItems: LAB_DEFERRED_NEAR_MISS_MAX,
      rule: "near_misses_only",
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

  return {
    system,
    user,
    formatSchema: labFormatSchemaForProvider(cfg.provider, "slate"),
    numPredict:
      cfg.provider === "openai"
        ? Math.min(cfg.openaiMaxOutputTokens, 4096)
        : Math.min(cfg.ollamaNumPredict, 4096),
    schemaName: "signal_briefing_lab_slate",
    operation: "briefing_lab_slate",
  };
}

/** Actual synthesis request payload including research evidence + schema. */
export function buildLabSynthesizeRequest(input: {
  card: LabCandidateCard;
  slateItem: LabSlate["selected"][number];
  packet?: EvidencePacket | null;
}): LabLlmRequestPayload {
  const cfg = getLlmConfig();
  const system = `You are Signal Briefing Lab's story synthesizer (${BRIEFING_LAB_PROMPT_VERSION}).
Write natural, engaging journalism from the candidate card and evidence packet only.
Do NOT invent experts, statistics, dates, or events absent from the materials.
ANSWER the research objectives when evidence supports answers — do not merely list open questions.
If evidence is insufficient for an objective, say so briefly under uncertainty without inventing filler.
Establish WHEN the development occurred (or that dating is unclear) before claiming contemporary relevance.
Separate layers clearly:
- facts: established, attributed, dated developments (not publisher-name-only claims)
- interpretation: why it matters and broader consequences (label as interpretive)
- uncertainty: genuine gaps and disputes only
- implications: forward-looking watchpoints grounded in the evidence
Reader-facing rules:
- Prefer publisher names in prose; never dump internal document ids into facts/interpretation.
- citations[] must use readable labels + http(s) urls from the packet when available.
- sourcesUsed may include document ids for grounding; citations are for the reader.
Every factual claim MUST list sourceIds drawn only from provided document ids / publishers / urls.
Return ONE JSON object:
{"id":"...","rank":1,"headline":"...","facts":"...","interpretation":"...","uncertainty":"...","implications":"...","theme":"...","groupId":"...","whyIncluded":"...","sourcesUsed":["publisher_or_doc"],"factualClaims":[{"text":"...","sourceIds":["..."]}],"citations":[{"label":"Reuters","url":"https://..."}],"packetId":""}`;

  const user = JSON.stringify({
    researchObjectives: input.slateItem.researchObjectives,
    editorialBrief:
      "Leave the reader substantially better informed. Answer questions the slate asked research to resolve.",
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
          coverageLabel: input.packet.coverageLabel,
          supportingEvidence: input.packet.supportingEvidence.slice(0, 8),
          conflictingEvidence: input.packet.conflictingEvidence.slice(0, 6),
          historicalContext: input.packet.historicalContext.slice(0, 6),
          unresolvedQuestions: input.packet.unresolvedQuestions.slice(0, 6),
          statistics: input.packet.statistics.slice(0, 6),
          excerpts: input.packet.excerpts.slice(0, 8).map((e) => ({
            text: e.text.slice(0, 500),
            sourceDocumentId: e.sourceDocumentId,
          })),
          documents: input.packet.documents.slice(0, 8).map((d) => ({
            id: d.id,
            publisher: d.publisher,
            title: d.title.slice(0, 160),
            url: d.url,
            sourceClass: d.sourceClass,
            publishedAt: d.publishedAt,
            retrievedAt: d.retrievedAt,
          })),
        }
      : null,
  });

  return {
    system,
    user,
    formatSchema: labFormatSchemaForProvider(cfg.provider, "story"),
    numPredict: 2048,
    schemaName: "signal_briefing_lab_story",
    operation: "briefing_lab_synthesize",
  };
}

/** Actual edition-review request payload + schema. */
export function buildLabReviewRequest(stories: LabStory[]): LabLlmRequestPayload {
  const cfg = getLlmConfig();
  const anyV2 = stories.some(
    (s) =>
      s.researchEngine === "v2" ||
      s.researchEngine === "v3" ||
      Boolean(s.body),
  );
  const system = anyV2
    ? `You are Signal Briefing Lab V2's final edition editor (${BRIEFING_LAB_PROMPT_VERSION}).
Stories use natural journalistic body prose — there is no forced Facts/Interpretation/Implications format.
Evaluate redundancy, significance, balance, coherence, and sentence completeness on the FULL body.
You MAY remove weak, held, incomplete, or unverified stories. Keep ideally 5–10.
Never invent new story ids. Stories with evidenceStatus other than verified must be removed.
Return ONE JSON object:
{"keptIds":["..."],"removed":[{"id":"...","reason":"..."}],"redundancyNotes":[],"balanceNotes":[],"coherenceNotes":[],"significanceNotes":[],"overallNote":"..."}`
    : `You are Signal Briefing Lab's final edition editor (${BRIEFING_LAB_PROMPT_VERSION}).
Evaluate the draft slate for redundancy, significance, balance, narrative coherence, and whether each story deserves inclusion.
You MAY remove weak stories. Keep ideally 5–10; fewer is fine if quality demands it.
Never invent new story ids. Stories with evidenceStatus other than verified must be removed.
Return ONE JSON object:
{"keptIds":["..."],"removed":[{"id":"...","reason":"..."}],"redundancyNotes":[],"balanceNotes":[],"coherenceNotes":[],"significanceNotes":[],"overallNote":"..."}`;

  const user = JSON.stringify({
    stories: stories.map((s) =>
      s.body
        ? {
            id: s.id,
            rank: s.rank,
            headline: s.headline,
            theme: s.theme,
            body: s.body,
            uncertaintyNotes: s.uncertaintyNotes ?? [],
            evidenceStatus: s.evidenceStatus,
            accuracyGate: s.accuracyGate,
            accuracyGateReasons: s.accuracyGateReasons,
            verificationLabels: s.verificationLabels,
            plausibility: s.plausibility,
          }
        : {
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
          },
    ),
  });
  void buildLabV2ReviewRequest;

  return {
    system,
    user,
    formatSchema: labFormatSchemaForProvider(cfg.provider, "review"),
    numPredict: 2048,
    schemaName: "signal_briefing_lab_review",
    operation: "briefing_lab_edition_review",
  };
}

async function llmLabSlate(
  cards: LabCandidateCard[],
  prefs: ReturnType<typeof parseLabPrefs>,
  opts?: { cacheOnly?: boolean },
): Promise<LabLlmStageResult<LabSlate>> {
  const req = buildLabSlateRequest(cards, prefs);
  const completion = await completeJson({
    system: req.system,
    user: req.user,
    operation: req.operation,
    promptVersion: BRIEFING_LAB_PROMPT_VERSION,
    formatSchema: req.formatSchema,
    numPredict: req.numPredict,
    schemaName: req.schemaName,
    cacheParts: ["lab-slate", String(cards.length), String(prefs.briefingLength)],
    cacheOnly: opts?.cacheOnly,
    acceptCached: safeAcceptCached(
      (content) => LabSlateSchema.safeParse(JSON.parse(content)).success,
    ),
  });

  if (!completion.content) {
    return {
      ok: false,
      call: completion,
      diagnostics: diagnosticsFromCall(completion),
    };
  }

  let raw: unknown;
  try {
    raw = JSON.parse(completion.content);
  } catch (err) {
    return {
      ok: false,
      call: completion,
      diagnostics: diagnosticsFromCall(completion, {
        kind: completion.truncated ? "truncated" : "json_parse",
        parseError: err instanceof Error ? err.message : String(err),
      }),
    };
  }

  const parsed = LabSlateSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      call: completion,
      diagnostics: diagnosticsFromCall(completion, {
        kind: "zod_validation",
        zodIssues: parsed.error.issues.map(
          (i) => `${i.path.join(".") || "(root)"}: ${i.message}`,
        ),
      }),
    };
  }

  const allow = new Set(cards.map((c) => c.id));
  const selected = parsed.data.selected.filter((s) => allow.has(s.id));
  const deferred = parsed.data.deferred
    .filter((d) => allow.has(d.id))
    .slice(0, LAB_DEFERRED_NEAR_MISS_MAX);
  return {
    ok: true,
    value: LabSlateSchema.parse({
      ...parsed.data,
      selected,
      deferred,
    }),
    call: completion,
  };
}

async function llmLabSynthesize(input: {
  card: LabCandidateCard;
  slateItem: LabSlate["selected"][number];
  packet?: EvidencePacket | null;
  cacheOnly?: boolean;
}): Promise<LabLlmStageResult<LabStory>> {
  const req = buildLabSynthesizeRequest(input);
  const completion = await completeJson({
    system: req.system,
    user: req.user,
    operation: req.operation,
    promptVersion: BRIEFING_LAB_PROMPT_VERSION,
    formatSchema: req.formatSchema,
    numPredict: req.numPredict,
    schemaName: req.schemaName,
    cacheParts: [
      "lab-synth",
      input.card.id,
      input.packet?.packetId ?? "none",
    ],
    cacheOnly: input.cacheOnly,
    acceptCached: safeAcceptCached((content) => {
      const raw = JSON.parse(content) as Record<string, unknown>;
      return LabStorySchema.safeParse({
        ...raw,
        id: input.card.id,
        rank: input.slateItem.rank,
      }).success;
    }),
  });

  if (!completion.content) {
    return {
      ok: false,
      call: completion,
      diagnostics: diagnosticsFromCall(completion),
    };
  }

  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(completion.content) as Record<string, unknown>;
  } catch (err) {
    return {
      ok: false,
      call: completion,
      diagnostics: diagnosticsFromCall(completion, {
        kind: completion.truncated ? "truncated" : "json_parse",
        parseError: err instanceof Error ? err.message : String(err),
      }),
    };
  }

  const modelCitations = Array.isArray(raw.citations)
    ? raw.citations
        .map((c) => {
          if (!c || typeof c !== "object") return null;
          const row = c as { label?: unknown; url?: unknown };
          const label = String(row.label ?? "").trim();
          if (!label) return null;
          return { label, url: String(row.url ?? "").trim() };
        })
        .filter((c): c is { label: string; url: string } => Boolean(c))
    : [];
  const citations =
    modelCitations.length > 0 ? modelCitations : citationsFromPacket(input.packet);

  const parsed = LabStorySchema.safeParse({
    ...raw,
    id: input.card.id,
    rank: input.slateItem.rank,
    facts: sanitizeReaderProse(String(raw.facts ?? ""), 900),
    interpretation: sanitizeReaderProse(String(raw.interpretation ?? ""), 700),
    uncertainty: sanitizeReaderProse(String(raw.uncertainty ?? ""), 500),
    implications: sanitizeReaderProse(String(raw.implications ?? ""), 500),
    headline: sanitizeReaderProse(String(raw.headline ?? input.card.title), 140),
    sourcesUsed: Array.isArray(raw.sourcesUsed) ? raw.sourcesUsed : [],
    factualClaims: Array.isArray(raw.factualClaims) ? raw.factualClaims : [],
    citations,
    packetId: input.packet?.packetId ?? (typeof raw.packetId === "string" ? raw.packetId || undefined : undefined),
  });
  if (!parsed.success) {
    return {
      ok: false,
      call: completion,
      diagnostics: diagnosticsFromCall(completion, {
        kind: "zod_validation",
        zodIssues: parsed.error.issues.map(
          (i) => `${i.path.join(".") || "(root)"}: ${i.message}`,
        ),
      }),
    };
  }
  return { ok: true, value: parsed.data, call: completion };
}

async function llmEditionReview(
  stories: LabStory[],
  opts?: { cacheOnly?: boolean },
): Promise<LabLlmStageResult<LabEditionReview>> {
  const req = buildLabReviewRequest(stories);
  const completion = await completeJson({
    system: req.system,
    user: req.user,
    operation: req.operation,
    promptVersion: BRIEFING_LAB_PROMPT_VERSION,
    formatSchema: req.formatSchema,
    numPredict: req.numPredict,
    schemaName: req.schemaName,
    cacheParts: ["lab-review", ...stories.map((s) => s.id)],
    cacheOnly: opts?.cacheOnly,
    acceptCached: safeAcceptCached(
      (content) => LabEditionReviewSchema.safeParse(JSON.parse(content)).success,
    ),
  });

  if (!completion.content) {
    return {
      ok: false,
      call: completion,
      diagnostics: diagnosticsFromCall(completion),
    };
  }

  let raw: unknown;
  try {
    raw = JSON.parse(completion.content);
  } catch (err) {
    return {
      ok: false,
      call: completion,
      diagnostics: diagnosticsFromCall(completion, {
        kind: completion.truncated ? "truncated" : "json_parse",
        parseError: err instanceof Error ? err.message : String(err),
      }),
    };
  }

  const parsed = LabEditionReviewSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      call: completion,
      diagnostics: diagnosticsFromCall(completion, {
        kind: "zod_validation",
        zodIssues: parsed.error.issues.map(
          (i) => `${i.path.join(".") || "(root)"}: ${i.message}`,
        ),
      }),
    };
  }
  const allow = new Set(stories.map((s) => s.id));
  return {
    ok: true,
    value: LabEditionReviewSchema.parse({
      ...parsed.data,
      keptIds: parsed.data.keptIds.filter((id) => allow.has(id)),
      removed: parsed.data.removed.filter((r) => allow.has(r.id)),
    }),
    call: completion,
  };
}

interface LabResearchContext {
  experiment: LabExperiment;
  allowPaidSearch: boolean;
  /** Shared across the entire Lab run — durable for paid search. */
  tracker: ResearchBudgetTracker;
  ledger: CostLedgerStore;
  orchestrator: ResearchOrchestrator | null;
  /**
   * Armed live ResearchProvider when paid search is authorized.
   * Never silently substituted with FixtureResearchProvider.
   */
  liveResearchProvider: ResearchProvider | null;
  providerId: string;
  editionCapUsd: number;
  cumulativeLimitUsd: number;
  historicalSpentUsd: number;
  editionNewSpendUsd: number;
  /** Actual new search spend this run (never clamped). */
  runSearchSpendUsd: number;
  skippedDueToBudget: number;
  budgetViolations: string[];
  /** Combined Lab ceiling (inference + search); enforced per paid call. */
  combinedBudget: LabCombinedBudget | null;
  /** Readiness already paid a shared health probe — story dispatch needs queries only. */
  readinessHealthPaid: boolean;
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
  skippedCombinedLimit?: boolean;
  outcome: LabStoryResearchOutcome;
}> {
  if (ctx.experiment === "cached") {
    const packet = input.cached ?? null;
    return {
      packet,
      searchCostUsd: 0,
      skippedBudget: false,
      outcome: outcomeFromPacket({
        storyId: input.clusterId,
        packet,
        dispatchMode: "export_cache",
        providerId: "export",
        searchCostUsd: 0,
        cacheHit: true,
      }),
    };
  }

  const event = {
    eventId: input.clusterId,
    title: input.title,
    summary: input.summary,
    topics: input.topics,
    durableEventKey: input.clusterId,
  };

  const researchCfg = getResearchConfig();
  // Briefing Lab stories get a fuller query budget so objectives can answer
  // questions — not merely list them. Cap still respects edition affordability.
  const desiredQueries = researchQueriesForTier("briefing_lead", 8);

  // Unpaid fresh only: fixture research is explicit, never under --allow-paid-search.
  if (!ctx.allowPaidSearch) {
    const basePlan = createResearchPlan(event, { maxQueries: desiredQueries });
    const plan = extendPlanWithLabObjectives(
      basePlan,
      input.researchObjectives,
      event,
    );
    const result = await researchEventWithFixture(event, {
      editionMode: "fixture",
    });
    void plan;
    const packet =
      result.packet.documents.length > 0
        ? result.packet
        : (input.cached ?? result.packet);
    return {
      packet,
      searchCostUsd: 0,
      skippedBudget: false,
      outcome: outcomeFromPacket({
        storyId: input.clusterId,
        packet,
        dispatchMode: "fixture_unpaid",
        providerId: "fixture",
        searchCostUsd: 0,
      }),
    };
  }

  if (!ctx.orchestrator) {
    throw new BriefingLabStageError(
      "research",
      "Paid search authorized but shared research orchestrator was not initialized.",
    );
  }

  const budgetSkipOutcome = (
    packet: EvidencePacket | null,
    skippedCombinedLimit?: boolean,
  ) =>
    outcomeFromPacket({
      storyId: input.clusterId,
      packet,
      dispatchMode: "budget_skip",
      providerId: ctx.providerId,
      searchCostUsd: 0,
      warnings: skippedCombinedLimit
        ? ["combined_limit"]
        : ["edition_or_cumulative_budget"],
      cacheHit: Boolean(packet),
    });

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
    const packet = input.cached ?? null;
    return {
      packet,
      searchCostUsd: 0,
      skippedBudget: true,
      outcome: budgetSkipOutcome(packet),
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
  const healthReserve = ctx.readinessHealthPaid
    ? 0
    : worstCaseHealthReserveUsd(researchCfg.providerId);
  let affordableQueries =
    perQueryReserve <= 0
      ? desiredQueries
      : Math.floor(remainingEdition / perQueryReserve);

  // Combined Lab ceiling: require room for (optional) health + at least one search.
  if (ctx.combinedBudget && ctx.combinedBudget.limitUsd > 0) {
    const remainingCombined = ctx.combinedBudget.remainingUsd();
    const minNeed = healthReserve + perQueryReserve;
    if (remainingCombined + 1e-9 < minNeed) {
      ctx.skippedDueToBudget += 1;
      const packet = input.cached ?? null;
      return {
        packet,
        searchCostUsd: 0,
        skippedBudget: true,
        skippedCombinedLimit: true,
        outcome: budgetSkipOutcome(packet, true),
      };
    }
    if (perQueryReserve > 0) {
      const afterHealth = Math.max(0, remainingCombined - healthReserve);
      const combinedAffordable = Math.floor(afterHealth / perQueryReserve);
      affordableQueries = Math.min(affordableQueries, combinedAffordable);
    }
  }

  if (affordableQueries < 1) {
    ctx.skippedDueToBudget += 1;
    const packet = input.cached ?? null;
    const skippedCombinedLimit = Boolean(
      ctx.combinedBudget && ctx.combinedBudget.limitUsd > 0,
    );
    return {
      packet,
      searchCostUsd: 0,
      skippedBudget: true,
      skippedCombinedLimit,
      outcome: budgetSkipOutcome(packet, skippedCombinedLimit),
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
    const packet = input.cached ?? null;
    return {
      packet,
      searchCostUsd: 0,
      skippedBudget: true,
      outcome: budgetSkipOutcome(packet),
    };
  }

  const basePlan = createResearchPlan(event, {
    maxQueries: Math.min(desiredQueries, affordableQueries),
  });
  const plan = extendPlanWithLabObjectives(
    ResearchPlanSchema.parse(basePlan),
    input.researchObjectives,
    event,
  );
  // Re-cap after Lab objective expansion so we never exceed affordability.
  const affordablePlan = ResearchPlanSchema.parse({
    ...plan,
    queries: plan.queries.slice(0, Math.min(plan.queries.length, affordableQueries)),
    maxQueries: Math.min(plan.maxQueries, affordableQueries),
  });

  const result: ResearchOrchestrationResult = await ctx.orchestrator.researchEvent(
    event,
    affordablePlan,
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

  const budgetWarning = result.warnings.find((w) =>
    w.startsWith("search_budget_"),
  );
  const providerWarning = result.warnings.find(
    (w) =>
      w.startsWith("provider_disabled:") ||
      w.startsWith("provider_unhealthy:") ||
      w.startsWith("empty_evidence_packet"),
  );
  if (budgetWarning) {
    ctx.skippedDueToBudget += 1;
  }

  let dispatchMode: LabStoryResearchOutcome["dispatchMode"] = "live";
  if (result.job.cacheHit) dispatchMode = "live_cache_hit";
  else if (!hasUsableEvidence({ packet: result.packet })) {
    dispatchMode =
      result.job.status === "degraded" || providerWarning
        ? "live_degraded"
        : "live_empty";
  } else if (result.job.status === "degraded") {
    dispatchMode = "live_degraded";
  }

  return {
    packet: result.packet,
    searchCostUsd: accounted.newSpendUsd,
    skippedBudget: Boolean(budgetWarning),
    outcome: outcomeFromPacket({
      storyId: input.clusterId,
      packet: result.packet,
      dispatchMode,
      providerId: ctx.providerId,
      searchCostUsd: accounted.newSpendUsd,
      warnings: result.warnings,
      providerError: providerWarning ?? budgetWarning,
      cacheHit: result.job.cacheHit,
    }),
  };
}

export async function runBriefingLab(
  opts: RunBriefingLabOptions,
): Promise<LabResult> {
  const forceHeuristic = opts.forceHeuristic ?? true;
  const cacheOnly = opts.cacheOnly === true;
  const allowPaidInference = opts.allowPaidInference ?? false;
  // Cache-only recovery never dispatches paid search network I/O.
  const allowPaidSearch = cacheOnly ? false : (opts.allowPaidSearch ?? false);
  const researchEngine = opts.researchEngine ?? "v1";
  const dump = opts.dump;
  const prefs = parseLabPrefs(dump);
  const structuralNotes: string[] = [];
  const llmNotes: string[] = [];
  const synthesisMethods: Record<string, LabStageMethod> = {};
  const tracer = resolveSignalTracer(opts.tracer);
  let editionSpan: SignalSpan | null = null;
  try {
    editionSpan = await startEditionTrace(tracer, {
      editionId: dump.edition?.id,
      experimentId: opts.experiment,
      researchEngine,
    });
  } catch {
    editionSpan = null;
  }
  if (tracer.config.disabledReason) {
    structuralNotes.push(`langsmith:${tracer.config.disabledReason}`);
  } else if (tracer.enabled) {
    structuralNotes.push(
      `langsmith:enabled:project=${tracer.config.projectName}:env=${tracer.config.deploymentEnv}`,
    );
  }

  const paidEditorialMode = allowPaidInference || cacheOnly;
  if (paidEditorialMode) {
    if (forceHeuristic) {
      throw new BriefingLabStageError(
        "config",
        "Founder-paid inference mode cannot force heuristic editors. Omit --heuristic.",
      );
    }
    if (!cacheOnly && !paidInferenceAuthorized(true)) {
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

  const sampled = sampleLabCandidatePool(dump, prefs, {
    min: opts.candidateMin,
    max: opts.candidateMax,
  });
  const cards = [...sampled.cards];
  structuralNotes.push(...sampled.warnings);

  const cardMap = new Map(cards.map((c) => [c.id, c]));
  const cachedPackets = packetsByClusterId(dump);

  const useLlm = paidEditorialMode || (!forceHeuristic && getLlmConfig().provider === "ollama");
  const providerLabel = useLlm ? labModelLabel() : "heuristic";

  const combinedLimitUsd = Math.max(
    0,
    Number(
      opts.combinedLimitUsd ?? process.env.SIGNAL_LAB_COMBINED_LIMIT_USD ?? 0,
    ) || 0,
  );

  // Shared research budget for the entire Lab run.
  // Paid search reconciles production DB + file ledgers (cumulative history).
  // Unpaid/fixture paths use an empty in-memory ledger (no historical spend).
  const researchCfg = getResearchConfig();
  const editionCapUsd = allowPaidSearch
    ? researchCfg.bounds.editionResearchSpendingUsd || 0.35
    : 0;
  // Do NOT silently raise the cumulative ceiling — preserve exhausted $1 unless
  // founder explicitly sets SIGNAL_SEARCH_LIMIT_USD to a new authorized amount.
  const searchLimitUsd = allowPaidSearch ? researchCfg.searchLimitUsd : 0;

  let ledger: CostLedgerStore;
  let ledgerSource: string;
  let historicalSpentUsd = 0;
  if (allowPaidSearch && opts.experiment === "fresh") {
    const opened = await openDurableLabSearchLedger({
      ledger: opts.costLedger,
      ledgerPath: opts.costLedgerPath,
      productionSearchLedger: opts.productionSearchLedger,
      skipProductionLedgerReconcile: opts.skipProductionLedgerReconcile,
      acceptLedgerMaxOnDivergence: opts.acceptLedgerMaxOnDivergence,
    });
    ledger = opened.ledger;
    ledgerSource = opened.source;
    historicalSpentUsd = opened.historicalSpentUsd;
    structuralNotes.push(
      `search_ledger:${ledgerSource}:historical_spent=${historicalSpentUsd}`,
    );
    structuralNotes.push(...opened.reconcileNotes);
    // Idempotent one-time adjustment for the first paid V3 Nvidia run's missed
    // durable search/extract settles ($0.05). Fixed entry id prevents double-count
    // across file↔PGlite union. Healthcheck ($0.01) was already ledgered.
    if (researchEngine === "v3") {
      try {
        const rca = await reconcileMissedV3NvidiaRetrievalSpend(ledger);
        structuralNotes.push(...rca.notes);
        if (rca.applied) {
          historicalSpentUsd = Number(
            (historicalSpentUsd + 0.05).toFixed(6),
          );
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        structuralNotes.push(`v3_rca_reconcile_failed:${message}`);
      }
    }
  } else {
    ledger = opts.costLedger ?? new MemoryCostLedgerStore();
    ledgerSource = opts.costLedger ? "injected" : "memory:unpaid";
  }

  const envelope = {
    ...researchCfg.envelope,
    searchEnabled: Boolean(allowPaidSearch && researchCfg.searchEnabled),
    searchLimitUsd,
  };

  // Combined ceiling must wrap the search tracker so every paid search/health
  // reservation is gated before network I/O.
  const inferenceCheckpoint = beginRunMetrics();
  const combinedBudget =
    combinedLimitUsd > 0 && (allowPaidInference || allowPaidSearch)
      ? new LabCombinedBudget(combinedLimitUsd, inferenceCheckpoint)
      : null;
  if (combinedBudget) {
    structuralNotes.push(...combinedBudget.notes);
  }

  const tracker: ResearchBudgetTracker = combinedBudget
    ? new CombinedCeilingBudgetTracker(envelope, ledger, combinedBudget)
    : new ResearchBudgetTracker(envelope, ledger);

  const checkpoints = opts.outDir
    ? new LabCheckpointStore(opts.outDir)
    : null;
  const researchByStoryId: Record<string, LabStoryResearchOutcome> = {};
  let researchReadinessMeta:
    | LabResult["_meta"]["researchReadiness"]
    | undefined;
  let readinessHealthPaid = false;
  let sharedOrch: ResearchOrchestrator | null = null;
  let liveProviderId: string = researchCfg.providerId;

  // Paid fresh: validate live research readiness BEFORE any paid inference
  // (including unlocked slate). Test factory injects a pre-armed orchestrator
  // and skips the billable readiness health probe.
  if (opts.experiment === "fresh" && allowPaidSearch && !cacheOnly) {
    if (opts.paidResearchFactory) {
      sharedOrch = opts.paidResearchFactory({ tracker, ledger });
      liveProviderId = researchCfg.providerId;
      researchReadinessMeta = {
        ready: true,
        providerId: liveProviderId,
        providerArmed: true,
        canFundLiveSearch: true,
        notes: ["test_paid_research_factory_injected"],
      };
      structuralNotes.push("research_readiness:test_factory");
    } else {
      const readiness = await assertLabLiveResearchReadiness({
        researchCfg,
        historicalSpentUsd,
        searchLimitUsd,
        combinedBudget,
        tracker,
      });
      readinessHealthPaid = true;
      liveProviderId = readiness.providerId;
      researchReadinessMeta = {
        ready: readiness.ready,
        providerId: readiness.providerId,
        providerArmed: readiness.providerArmed,
        canFundLiveSearch: readiness.canFundLiveSearch,
        healthOk: readiness.healthOk,
        notes: readiness.notes,
      };
      structuralNotes.push(...readiness.notes.map((n) => `research_readiness:${n}`));
      sharedOrch = createLabResearchOrchestrator({
        provider: readiness.provider!,
        researchCfg,
        tracker,
        ledger,
        searchLimitUsd,
        editionCapUsd,
        envelope,
        cacheDir: opts.outDir
          ? resolve(opts.outDir, "research-cache")
          : undefined,
      });
      // Account readiness health against this-run search spend (ledger already settled).
      // CombinedCeilingBudgetTracker.settle already mirrored combined search actuals.
    }
  }

  const researchCtx: LabResearchContext = {
    experiment: opts.experiment,
    allowPaidSearch,
    tracker,
    ledger,
    orchestrator: sharedOrch,
    liveResearchProvider: sharedOrch ? sharedOrch.getProvider() : null,
    providerId: liveProviderId,
    editionCapUsd,
    cumulativeLimitUsd: searchLimitUsd,
    historicalSpentUsd,
    editionNewSpendUsd: 0,
    runSearchSpendUsd: 0,
    skippedDueToBudget: 0,
    budgetViolations: [],
    combinedBudget,
    readinessHealthPaid,
  };
  if (readinessHealthPaid && researchReadinessMeta) {
    // Health probe settled on the durable ledger during readiness.
    const healthUsd = worstCaseHealthReserveUsd(researchCfg.providerId);
    researchCtx.runSearchSpendUsd += healthUsd;
    researchCtx.editionNewSpendUsd += healthUsd;
  }

  const paidFailureCtx = {
    outDir: opts.outDir,
    experiment: opts.experiment,
    inferenceCheckpoint,
    allowPaidSearch,
    editionCapUsd,
    searchLimitUsd,
    historicalSpentUsd,
    get runSearchSpendUsd() {
      return researchCtx.runSearchSpendUsd;
    },
    get skippedDueToBudget() {
      return researchCtx.skippedDueToBudget;
    },
    get budgetViolations() {
      return researchCtx.budgetViolations;
    },
    ledgerSource,
  };

  let slate: LabSlate;
  let slateMethod: LabStageMethod;
  if (opts.lockedSlate) {
    const allow = new Set(cards.map((c) => c.id));
    // Also accept locked ids present in the full dump corpus (Exp A may
    // have selected cards still in the export even if sampling differs).
    for (const row of dump.corpus?.clusters ?? dump.stories ?? []) {
      if (row?.id) allow.add(String(row.id));
    }
    const selected = opts.lockedSlate.selected.filter((s) => allow.has(s.id));
    if (selected.length === 0) {
      throw new BriefingLabStageError(
        "slate",
        "Locked Exp A slate has no selected ids present in the export corpus (fail-closed).",
      );
    }
    // Ensure locked cards are in cardMap for synthesis (sample may have omitted some).
    for (const item of selected) {
      if (cardMap.has(item.id)) continue;
      const fromCorpus = (dump.corpus?.clusters ?? dump.stories ?? []).find(
        (c) => c.id === item.id,
      );
      if (!fromCorpus) continue;
      const card = {
        id: fromCorpus.id,
        title: fromCorpus.title ?? item.id,
        topics: fromCorpus.topics ?? [],
        publishers: fromCorpus.publishers ?? [],
        sourceCount: fromCorpus.sourceCount ?? 1,
        globalImportance: fromCorpus.globalImportance ?? 0.5,
        discoveryScore: fromCorpus.discoveryScore ?? 0.3,
        snippet:
          fromCorpus.summary ??
          fromCorpus.representative?.snippet ??
          "",
        previouslyReported: Boolean(fromCorpus.previouslyReported),
        materialUpdate: Boolean(fromCorpus.materialUpdate),
        inProductionBriefing: Boolean(
          (fromCorpus as { inPublishedEdition?: boolean }).inPublishedEdition,
        ),
        stratum: "production_anchor" as const,
      };
      cards.push(card);
      cardMap.set(card.id, card);
    }
    slate = LabSlateSchema.parse({
      ...opts.lockedSlate,
      selected,
      deferred: (opts.lockedSlate.deferred ?? []).filter((d) => allow.has(d.id)),
    });
    slateMethod = stageMethod("skipped", "locked_from_experiment_a");
    structuralNotes.push(
      `SLATE_LOCKED_REPLAY: reused ${selected.length} stories from Experiment A (research is the experimental variable).`,
    );
  } else if (useLlm) {
    const slateReq = buildLabSlateRequest(cards, prefs);
    const slateReserve =
      combinedBudget && paidEditorialMode
        ? combinedBudget.estimateInferenceReserve({
            system: slateReq.system,
            user: slateReq.user,
            formatSchema: slateReq.formatSchema,
            numPredict: slateReq.numPredict,
          })
        : 0;
    if (combinedBudget && paidEditorialMode) {
      combinedBudget.reserve(slateReserve, "slate");
    }
    let llmSlate: Awaited<ReturnType<typeof llmLabSlate>>;
    try {
      llmSlate = await llmLabSlate(cards, prefs, { cacheOnly });
    } finally {
      if (combinedBudget && paidEditorialMode) {
        combinedBudget.release(slateReserve);
        combinedBudget.assertUsageLedgerHealthy();
      }
    }
    if (!llmSlate.ok) {
      if (paidEditorialMode) {
        throwPaidStageFailure({
          ...paidFailureCtx,
          stage: "slate",
          headline:
            "Editorial selection LLM call failed; refusing silent heuristic fallback in paid mode.",
          diagnostics: llmSlate.diagnostics,
          extra: { candidatePoolSize: cards.length },
        });
      }
      slate = heuristicLabSlate(cards, prefs);
      slateMethod = stageMethod("heuristic");
      structuralNotes.push("SLATE_UNPAID_FALLBACK_HEURISTIC");
      structuralNotes.push(
        `slate_llm_failure:${llmSlate.diagnostics.kind}:${llmSlate.diagnostics.failureClass ?? "none"}`,
      );
    } else {
      slate = llmSlate.value;
      slateMethod = stageMethod("llm");
      llmNotes.push(`slate:llm:${llmSlate.call.model}`);
    }
  } else {
    slate = heuristicLabSlate(cards, prefs);
    slateMethod = stageMethod("heuristic");
    structuralNotes.push("slate:heuristic");
  }

  // Checkpoint recovery is per-story (research + synthesis) only — slate and
  // edition-review are not restored from disk.
  structuralNotes.push("checkpoint_recovery_scope:per_story_only");

  try {
    await withSpan(
      editionSpan,
      {
        name: LANGSMITH_SPAN.storySelection,
        runType: "chain",
        inputs: {
          selectedCount: slate.selected.length,
          deferredCount: slate.deferred?.length ?? 0,
          method: slateMethod.method,
        },
        metadata: {
          experimentId: opts.experiment,
          researchEngine,
        },
        tags: ["slate", "prioritization"],
      },
      async () => undefined,
    );
  } catch {
    /* fail-open */
  }

  const draftStories: LabStory[] = [];
  const usedPackets = new Map<string, EvidencePacket>(cachedPackets);
  const v2DiagnosticsByStory: Record<string, unknown> = {};
  const v3DiagnosticsByStory: Record<string, unknown> = {};
  let v2ExtractSpendUsd = 0;

  // Lab V2/V3: reserve narrative + verification + edition review BEFORE investigative spend.
  const v2BudgetPlan =
    researchEngine === "v2" || researchEngine === "v3"
      ? planLabV2Budget({
          totalCeilingUsd:
            combinedBudget?.limitUsd && combinedBudget.limitUsd > 0
              ? combinedBudget.limitUsd
              : (opts.combinedLimitUsd ?? 0.75),
          storyCount: Math.max(1, slate.selected.length),
        })
      : null;
  if (v2BudgetPlan && researchEngine === "v2") {
    structuralNotes.push(
      `research_engine:v2:investigative_headroom=$${v2BudgetPlan.investigativeHeadroomUsd}:extract_budget=$${v2BudgetPlan.extractBudgetUsd}:reserved_narrative=$${v2BudgetPlan.reservedForNarrativeSynthesisUsd}:reserved_verify=$${v2BudgetPlan.reservedForClaimVerificationUsd}:reserved_review=$${v2BudgetPlan.reservedForEditionReviewUsd}`,
    );
  }
  if (v2BudgetPlan && researchEngine === "v3") {
    structuralNotes.push(
      `research_engine:v3:staged_pipeline:investigative_headroom=$${v2BudgetPlan.investigativeHeadroomUsd}:reserved_narrative=$${v2BudgetPlan.reservedForNarrativeSynthesisUsd}:reserved_verify=$${v2BudgetPlan.reservedForClaimVerificationUsd}:reserved_review=$${v2BudgetPlan.reservedForEditionReviewUsd}`,
    );
  }

  for (const item of slate.selected) {
    const card = cardMap.get(item.id);
    if (!card) continue;

    // ——— Lab V3 staged pipeline (Scope→Research→Dossier→Journalism→Verify) ———
    if (researchEngine === "v3") {
      let v3Provider: import("@signal/domain").ResearchProvider;
      let v3DispatchMode: "live" | "fixture_unpaid" = "fixture_unpaid";
      if (allowPaidSearch) {
        const live = researchCtx.liveResearchProvider;
        if (!live || live.id === "fixture") {
          throw new BriefingLabStageError(
            "research",
            "Lab V3 paid path requires the armed live research provider; refusing silent FixtureResearchProvider substitution.",
            {
              diagnostics: {
                kind: "provider_error",
                providerError: "v3_live_provider_missing",
                provider: researchCtx.providerId,
              },
            },
          );
        }
        v3Provider = live;
        v3DispatchMode = "live";
      } else if (opts.v3Overrides?.provider) {
        v3Provider = opts.v3Overrides.provider;
      } else {
        v3Provider = new FixtureResearchProvider();
      }

      const v3Adapters = resolveLabV2Adapters({
        allowPaidSearch,
        researchCfg,
        overrides: {
          extractAdapter: opts.v3Overrides?.extractAdapter,
          semanticAssessor: opts.v3Overrides?.semanticAssessor,
        },
        cacheOnly,
      });
      structuralNotes.push(
        `v3_adapters:${v3Adapters.mode}:extract=${v3Adapters.extractAdapter.id}`,
      );

      // Scripted/structural/mocks only when explicitly opted into offline test doubles.
      const offlineDoubles =
        opts.v3Overrides?.allowOfflineTestDoubles === true;

      if (allowPaidSearch || allowPaidInference) {
        // Authorized live V3 — real adapters + model-driven roles; fail closed.
        if (!offlineDoubles) {
          try {
            assertLiveAdaptersNotMocks({
              extractAdapter: v3Adapters.extractAdapter,
              semanticAssessor: v3Adapters.semanticAssessor,
            });
          } catch (err) {
            throw new BriefingLabStageError(
              "research",
              err instanceof Error
                ? err.message
                : "Lab V3 live path refused mock adapters; required live adapters unavailable.",
              {
                diagnostics: {
                  kind: "provider_error",
                  providerError: "v3_live_adapters_unavailable",
                  provider: researchCtx.providerId,
                },
              },
            );
          }
          if (
            v3Adapters.extractAdapter instanceof MockContentExtractAdapter ||
            v3Adapters.semanticAssessor instanceof MockSemanticClaimAssessor
          ) {
            throw new BriefingLabStageError(
              "research",
              "Lab V3 live path refused mock extract/semantic adapters; required live adapters unavailable.",
              {
                diagnostics: {
                  kind: "provider_error",
                  providerError: "v3_live_adapters_unavailable",
                  provider: researchCtx.providerId,
                },
              },
            );
          }
        } else {
          structuralNotes.push("v3_live_test_doubles_explicit");
        }
      } else if (!offlineDoubles) {
        // Unpaid CLI without explicit doubles still uses model-driven roles
        // (Ollama/OpenAI via createLlmDirector / createLlmJournalist) + offline mocks.
        structuralNotes.push("v3_unpaid_model_driven_with_offline_adapters");
      }

      let storySpan: SignalSpan | null = null;
      try {
        if (editionSpan) {
          storySpan = await editionSpan.child({
            name: LANGSMITH_SPAN.story,
            runType: "chain",
            inputs: {
              storyId: card.id,
              title: card.title,
              rank: item.rank,
            },
            metadata: {
              storyId: card.id,
              experimentId: opts.experiment,
              researchEngine: "v3",
              LANGSMITH_ALLOW_MODEL_IO: "false",
              LANGSMITH_ALLOW_SOURCE_CONTENT: "false",
            },
            tags: ["story", "v3"],
          });
        }
      } catch {
        storySpan = null;
      }

      // Scripted/structural ONLY via explicit offline overrides — never silent default on live.
      const useTestDoubles =
        opts.v3Overrides?.allowOfflineTestDoubles === true &&
        (opts.v3Overrides?.director || opts.v3Overrides?.journalist);
      if (
        (allowPaidSearch || allowPaidInference) &&
        useTestDoubles &&
        !opts.v3Overrides?.allowOfflineTestDoubles
      ) {
        throw new BriefingLabStageError(
          "config",
          "Lab V3 live path refused scripted/structural journalist defaults without allowOfflineTestDoubles.",
        );
      }

      const v3Director =
        opts.v3Overrides?.director ??
        createLlmDirector({
          storyTitle: card.title,
          storySummary: card.snippet,
          cacheOnly,
          reserveInference: researchCtx.combinedBudget
            ? (reserveInput) => {
                const est = researchCtx.combinedBudget!.estimateInferenceReserve({
                  system: reserveInput.system,
                  user: reserveInput.user,
                  formatSchema: reserveInput.formatSchema,
                  numPredict: reserveInput.numPredict,
                });
                return researchCtx.combinedBudget!.reserve(
                  est,
                  `${reserveInput.label}:${card.id}`,
                );
              }
            : undefined,
          releaseInference: researchCtx.combinedBudget
            ? (amount) => researchCtx.combinedBudget!.release(amount)
            : undefined,
        });
      const v3Journalist =
        opts.v3Overrides?.journalist ??
        createLlmJournalist({
          cacheOnly,
          reserveInference: researchCtx.combinedBudget
            ? (reserveInput) => {
                const est = researchCtx.combinedBudget!.estimateInferenceReserve({
                  system: reserveInput.system,
                  user: reserveInput.user,
                  formatSchema: reserveInput.formatSchema,
                  numPredict: reserveInput.numPredict,
                });
                return researchCtx.combinedBudget!.reserve(
                  est,
                  `${reserveInput.label}:${card.id}`,
                );
              }
            : undefined,
          releaseInference: researchCtx.combinedBudget
            ? (amount) => researchCtx.combinedBudget!.release(amount)
            : undefined,
        });

      // Guard: live path must not silently fall back to structural journalist.
      if (
        (allowPaidSearch || allowPaidInference) &&
        !opts.v3Overrides?.journalist &&
        !opts.v3Overrides?.allowOfflineTestDoubles
      ) {
        // createLlmJournalist is already selected above.
      } else if (
        !opts.v3Overrides?.journalist &&
        opts.v3Overrides?.allowOfflineTestDoubles
      ) {
        // Offline tests may omit journalist only if they set allowOfflineTestDoubles
        // and we still prefer structural when explicitly requested via override.
      }

      const v3Result = await runLabV3Pipeline({
        card,
        slateItem: item,
        provider: v3Provider,
        director: v3Director,
        journalist: v3Journalist,
        extractAdapter: v3Adapters.extractAdapter,
        semanticAssessor: v3Adapters.semanticAssessor,
        allowPaidSearch,
        allowPaidExtract: allowPaidSearch,
        totalCeilingUsd: v2BudgetPlan?.totalCeilingUsd,
        storyCountForBudget: slate.selected.length,
        combinedBudget: researchCtx.combinedBudget ?? undefined,
        budget: researchCtx.tracker,
        tracer,
        parentSpan: storySpan ?? undefined,
      });

      try {
        await storySpan?.end({
          outputs: {
            held: v3Result.held,
            holdReason: v3Result.story.holdReason,
            evidenceStatus: v3Result.story.evidenceStatus,
            stages: v3Result.stageTrace.map((s) => s.stage),
            stageSpentUsd: v3Result.stageTrace.map((s) => ({
              stage: s.stage,
              spentUsd: s.spentUsd,
              ok: s.ok,
              durationMs: s.durationMs,
            })),
            queriesExecuted: v3Result.packet?.queriesExecuted?.length ?? 0,
            dossierProvenance: (v3Result.dossier?.documents ?? []).map((d) => ({
              id: d.id,
              provenance: d.provenance,
            })),
          },
          status: v3Result.held ? "hold" : "ok",
          error: v3Result.held ? v3Result.story.holdReason : undefined,
          metadata: {
            storyId: card.id,
            researchEngine: "v3",
            tavilySearchCostUsd: v3Result.diagnostics.costs.searchCostUsd,
            tavilyExtractCostUsd: v3Result.diagnostics.costs.extractCostUsd,
            LANGSMITH_ALLOW_MODEL_IO: "false",
            LANGSMITH_ALLOW_SOURCE_CONTENT: "false",
            pipelineVersion: v3Result.diagnostics.pipelineVersion,
          },
        });
      } catch {
        /* fail-open */
      }

      if (v3Result.packet) usedPackets.set(card.id, v3Result.packet);
      v3DiagnosticsByStory[card.id] = {
        stageTrace: v3Result.stageTrace,
        diagnostics: v3Result.diagnostics,
        briefObjectives: v3Result.brief.objectives.map((o) => ({
          intent: o.intent,
          questionId: o.questionId,
        })),
        queriesExecuted: v3Result.packet?.queriesExecuted ?? [],
        researchObjectives: v3Result.packet?.researchObjectives ?? [],
        dossierDocCount: v3Result.dossier?.documents.length ?? 0,
        dossierProvenance: (v3Result.dossier?.documents ?? []).map((d) => ({
          id: d.id,
          provenance: d.provenance,
          sourceClass: d.sourceClass,
        })),
        retainedExtracts:
          v3Result.dossier?.documents.filter(
            (d) => d.provenance === "extracted_retained",
          ).length ?? 0,
        unresolvedQuestions: v3Result.dossier?.unresolvedQuestions ?? [],
        gaps: v3Result.dossier?.gaps ?? [],
      };
      v2ExtractSpendUsd += v3Result.diagnostics.costs.extractCostUsd;
      const storyRetrievalUsd = Number(
        (
          v3Result.diagnostics.costs.searchCostUsd +
          v3Result.diagnostics.costs.extractCostUsd
        ).toFixed(6),
      );
      researchCtx.editionNewSpendUsd += storyRetrievalUsd;
      researchCtx.runSearchSpendUsd += storyRetrievalUsd;
      const outcome = outcomeFromPacket({
        storyId: card.id,
        packet: v3Result.packet,
        dispatchMode: v3DispatchMode,
        providerId: v3Provider.id,
        searchCostUsd: v3Result.diagnostics.costs.searchCostUsd,
        extractCostUsd: v3Result.diagnostics.costs.extractCostUsd,
        researchEngine: "v3",
        holdReason: v3Result.held ? v3Result.story.holdReason : undefined,
        warnings: v3Result.held
          ? [`held:${v3Result.story.holdReason ?? "unknown"}`]
          : [],
      });
      researchByStoryId[card.id] = outcome;
      draftStories.push(v3Result.story);
      synthesisMethods[card.id] = stageMethod(
        v3Result.held ? "skipped" : "llm",
        v3Result.held ? "v3_held" : "v3_staged_pipeline",
      );
      structuralNotes.push(
        v3Result.held
          ? `v3_held:${card.id}:${v3Result.story.holdReason}`
          : `v3_pipeline:${card.id}:verified=${v3Result.story.verificationLabels?.verified ?? false}`,
      );
      if (checkpoints && v3Result.packet) {
        const fp = labEvidencePacketFingerprint(v3Result.packet);
        checkpoints.writeResearchPacket({
          storyId: card.id,
          fingerprint: `labv3:${fp}`,
          packet: v3Result.packet,
          outcome,
          originalSearchCostUsd: outcome.searchCostUsd,
        });
        checkpoints.writeInferenceStory({
          storyId: card.id,
          fingerprint: `labv3:synth:${fp}`,
          story: v3Result.story,
          packetFingerprint: fp,
          promptVersion: BRIEFING_LAB_PROMPT_VERSION,
          model: "lab-v3-staged",
        });
      }
      continue;
    }

    // ——— Lab V2 investigative agent path (Option A) ———
    if (researchEngine === "v2") {
      // Paid authorized → real configured provider; never silent fixture.
      // Unpaid/offline → explicit fixture provider only.
      let v2Provider: import("@signal/domain").ResearchProvider;
      let v2DispatchMode: "live" | "fixture_unpaid" = "fixture_unpaid";
      if (allowPaidSearch) {
        const live = researchCtx.liveResearchProvider;
        if (!live || live.id === "fixture") {
          throw new BriefingLabStageError(
            "research",
            "Lab V2 paid path requires the armed live research provider; refusing silent FixtureResearchProvider substitution.",
            {
              diagnostics: {
                kind: "provider_error",
                providerError: "v2_live_provider_missing",
                provider: researchCtx.providerId,
              },
            },
          );
        }
        v2Provider = live;
        v2DispatchMode = "live";
      } else if (opts.v2AgentOverrides?.provider) {
        v2Provider = opts.v2AgentOverrides.provider;
      } else {
        v2Provider = new FixtureResearchProvider();
      }

      // Live path: real TavilyExtractAdapter + LlmSemanticClaimAssessor (fail-closed).
      // Offline: mocks only. Explicit overrides allowed for tests.
      const v2Adapters = resolveLabV2Adapters({
        allowPaidSearch,
        researchCfg,
        overrides: {
          extractAdapter: opts.v2AgentOverrides?.extractAdapter,
          semanticAssessor: opts.v2AgentOverrides?.semanticAssessor,
        },
        cacheOnly,
      });
      structuralNotes.push(
        `v2_adapters:${v2Adapters.mode}:extract=${v2Adapters.extractAdapter.id}:semantic=${v2Adapters.semanticAssessor instanceof Object ? v2Adapters.semanticAssessor.constructor.name : "unknown"}`,
      );

      let storySpan: SignalSpan | null = null;
      try {
        if (editionSpan) {
          storySpan = await editionSpan.child({
            name: LANGSMITH_SPAN.story,
            runType: "chain",
            inputs: {
              storyId: card.id,
              title: card.title,
              rank: item.rank,
            },
            metadata: {
              storyId: card.id,
              experimentId: opts.experiment,
              researchEngine: "v2",
            },
            tags: ["story", "v2"],
          });
        }
      } catch {
        storySpan = null;
      }

      const agentResult = await runInvestigativeAgent({
        card,
        slateItem: item,
        provider: v2Provider,
        budget: researchCtx.tracker,
        budgetPlan: v2BudgetPlan ?? undefined,
        totalCeilingUsd: v2BudgetPlan?.totalCeilingUsd,
        storyCountForBudget: slate.selected.length,
        maxQueries: 4,
        inferenceExhausted: false,
        combinedBudget: researchCtx.combinedBudget,
        checkpoints: checkpoints ?? undefined,
        allowPaidSearch: allowPaidSearch,
        allowPaidExtract: allowPaidSearch,
        // Authorized live research → live connectors; offline/unpaid stays fixture.
        primaryMode: allowPaidSearch ? "live" : "fixture",
        extractAdapter: v2Adapters.extractAdapter,
        semanticAssessor: v2Adapters.semanticAssessor,
        allowMockAdaptersOnLiveTestPath:
          allowPaidSearch && v2Adapters.mode === "offline_mock",
        director: opts.v2AgentOverrides?.director,
        directorMode: opts.v2AgentOverrides?.directorMode,
        worldId: opts.v2AgentOverrides?.worldIdByStoryId?.[card.id],
        cacheOnly: cacheOnly || undefined,
        tracer,
        parentSpan: storySpan ?? undefined,
      });
      try {
        await storySpan?.end({
          outputs: {
            held: agentResult.held,
            holdReason: agentResult.story.holdReason,
            evidenceStatus: agentResult.story.evidenceStatus,
          },
          status: agentResult.held ? "hold" : "ok",
          error: agentResult.held ? agentResult.story.holdReason : undefined,
          metadata: {
            storyId: card.id,
            researchEngine: "v2",
            tavilySearchCostUsd: agentResult.diagnostics.costs.searchCostUsd,
            tavilyExtractCostUsd: agentResult.diagnostics.costs.extractCostUsd,
          },
        });
      } catch {
        /* fail-open */
      }
      if (agentResult.packet) usedPackets.set(card.id, agentResult.packet);
      v2DiagnosticsByStory[card.id] = agentResult.diagnostics;
      v2ExtractSpendUsd += agentResult.diagnostics.costs.extractCostUsd;
      // Combined retrieval spend: search + extract (both settle on the search-stage ledger).
      // extractUsd remains a separate observational breakdown; do not add it again to totals.
      const storyRetrievalUsd = Number(
        (
          agentResult.diagnostics.costs.searchCostUsd +
          agentResult.diagnostics.costs.extractCostUsd
        ).toFixed(6),
      );
      researchCtx.editionNewSpendUsd += storyRetrievalUsd;
      researchCtx.runSearchSpendUsd += storyRetrievalUsd;
      const outcome = outcomeFromPacket({
        storyId: card.id,
        packet: agentResult.packet,
        dispatchMode: v2DispatchMode,
        providerId: v2Provider.id,
        searchCostUsd: agentResult.diagnostics.costs.searchCostUsd,
        extractCostUsd: agentResult.diagnostics.costs.extractCostUsd,
        researchEngine: "v2",
        holdReason: agentResult.held
          ? agentResult.story.holdReason
          : undefined,
        warnings: agentResult.held
          ? [`held:${agentResult.story.holdReason ?? "unknown"}`]
          : [],
      });
      researchByStoryId[card.id] = outcome;
      draftStories.push(agentResult.story);
      synthesisMethods[card.id] = stageMethod(
        agentResult.held ? "skipped" : "llm",
        agentResult.held ? "v2_held" : "v2_investigative_agent",
      );
      structuralNotes.push(
        agentResult.held
          ? `v2_held:${card.id}:${agentResult.story.holdReason}`
          : `v2_agent:${card.id}:verified=${agentResult.story.verificationLabels?.verified ?? false}`,
      );
      if (checkpoints && agentResult.packet) {
        const fp = labEvidencePacketFingerprint(agentResult.packet);
        checkpoints.writeResearchPacket({
          storyId: card.id,
          fingerprint: `labv2:${fp}`,
          packet: agentResult.packet,
          outcome,
          originalSearchCostUsd: outcome.searchCostUsd,
        });
        checkpoints.writeInferenceStory({
          storyId: card.id,
          fingerprint: `labv2:synth:${fp}`,
          story: agentResult.story,
          packetFingerprint: fp,
          promptVersion: BRIEFING_LAB_PROMPT_VERSION,
          model: "lab-v2-agent",
        });
      }
      continue;
    }

    let combinedPreflightSkip = false;
    let skipPaidDispatch = false;

    // Combined ceiling preflight: remaining must cover one search
    // (readiness already paid shared health when armed).
    if (
      combinedBudget &&
      allowPaidSearch &&
      opts.experiment === "fresh" &&
      sharedOrch
    ) {
      const minNeed = worstCaseSearchReserveUsd(
        researchCfg.providerId,
        researchCfg.maxRetries,
      );
      if (combinedBudget.remainingUsd() + 1e-9 < minNeed) {
        skipPaidDispatch = true;
        combinedPreflightSkip = true;
        researchCtx.skippedDueToBudget += 1;
        structuralNotes.push(
          `research_skipped_combined_limit:${card.id}:remaining=$${combinedBudget.remainingUsd().toFixed(4)}<need=$${minNeed.toFixed(4)}`,
        );
      }
    }

    let packet: EvidencePacket | null;
    let skippedBudget = false;
    let skippedCombinedLimit = false;
    let outcome: LabStoryResearchOutcome;
    let researchFromCheckpoint = false;

    const desiredQueries = researchQueriesForTier("briefing_lead", 8);
    const planEvent = {
      eventId: card.id,
      title: card.title,
      summary: card.snippet,
      topics: card.topics,
      durableEventKey: card.id,
    };
    const basePlan = createResearchPlan(planEvent, { maxQueries: desiredQueries });
    const extendedPlan = extendPlanWithLabObjectives(
      basePlan,
      item.researchObjectives,
      planEvent,
    );
    const researchFingerprint = labResearchCheckpointFingerprint({
      storyId: card.id,
      title: card.title,
      summary: card.snippet,
      topics: card.topics,
      researchObjectives: item.researchObjectives,
      providerId: liveProviderId,
      planQueryTexts: extendedPlan.queries.map((q) => q.text),
      maxQueries: desiredQueries,
      searchEnabled: Boolean(allowPaidSearch && researchCfg.searchEnabled),
      allowPaidSearchNetwork: researchCfg.allowPaidSearchNetwork,
      maxRetries: researchCfg.maxRetries,
      editionMode: allowPaidSearch ? "live" : "fixture",
      workflowVersion: RESEARCH_WORKFLOW_VERSION,
    });

    const researchCheckpoint = checkpoints
      ? checkpoints.loadResearchPacket(card.id, researchFingerprint)
      : { ok: false as const, reason: "missing" as const };
    if (
      researchCheckpoint.ok &&
      hasUsableEvidence({ packet: researchCheckpoint.value.packet })
    ) {
      // Reuse prior paid research — does not bypass readiness (already asserted)
      // and does not append new search spend to the durable ledger.
      packet = researchCheckpoint.value.packet;
      outcome = {
        ...researchCheckpoint.value.outcome,
        dispatchMode: "checkpoint_recovery",
        searchCostUsd: 0,
        cacheHit: true,
        synthesisSkipped: false,
        warnings: [
          ...researchCheckpoint.value.outcome.warnings,
          `reused_original_search_cost_usd:${researchCheckpoint.value.originalSearchCostUsd}`,
        ],
      };
      researchFromCheckpoint = true;
      structuralNotes.push(
        `research_checkpoint_hit:${card.id}:fingerprint=${researchFingerprint.slice(0, 12)}`,
      );
    } else {
      if (researchCheckpoint.ok === false && researchCheckpoint.reason === "fingerprint_mismatch") {
        structuralNotes.push(
          `research_checkpoint_rejected:${card.id}:fingerprint_mismatch`,
        );
      }
      if (skipPaidDispatch) {
        packet = cachedPackets.get(card.id) ?? null;
        skippedBudget = true;
        skippedCombinedLimit = combinedPreflightSkip;
        outcome = outcomeFromPacket({
          storyId: card.id,
          packet,
          dispatchMode: "budget_skip",
          providerId: liveProviderId,
          searchCostUsd: 0,
          warnings: ["combined_limit_preflight"],
          cacheHit: Boolean(packet),
        });
      } else {
        const resolved = await resolvePacketForStory(researchCtx, {
          clusterId: card.id,
          title: card.title,
          summary: card.snippet,
          topics: card.topics,
          cached: cachedPackets.get(card.id),
          researchObjectives: item.researchObjectives,
        });
        packet = resolved.packet;
        skippedBudget = resolved.skippedBudget;
        skippedCombinedLimit = Boolean(resolved.skippedCombinedLimit);
        outcome = resolved.outcome;
      }
    }

    if (skippedCombinedLimit && !combinedPreflightSkip) {
      structuralNotes.push(
        `research_skipped_combined_limit:${card.id}:insufficient_remaining_authorization`,
      );
    } else if (skippedBudget && !skipPaidDispatch && !researchFromCheckpoint) {
      structuralNotes.push(`research_skipped_budget:${card.id}`);
    }
    if (packet) usedPackets.set(card.id, packet);
    if (checkpoints && packet && !researchFromCheckpoint) {
      checkpoints.writeResearchPacket({
        storyId: card.id,
        fingerprint: researchFingerprint,
        packet,
        outcome,
        originalSearchCostUsd: outcome.searchCostUsd,
      });
    }

    const usable = hasUsableEvidence({ packet });
    // Per-story gate: never pay for synthesis without usable evidence.
    // Authentic live/export/checkpoint cache with usable docs is allowed at $0 search.
    if (allowPaidSearch && opts.experiment === "fresh" && !usable) {
      const skipReason = `no_usable_evidence:${outcome.dispatchMode}`;
      outcome = {
        ...outcome,
        usableEvidence: false,
        synthesisSkipped: true,
        synthesisSkipReason: skipReason,
      };
      researchByStoryId[card.id] = outcome;
      draftStories.push(
        labStorySkippedSynthesis({
          card,
          slateItem: item,
          packet,
          reason: skipReason,
        }),
      );
      synthesisMethods[card.id] = stageMethod("skipped", "no_usable_evidence");
      structuralNotes.push(`synth_skipped:${card.id}:${skipReason}`);
      checkpoints?.writePartial({
        phase: "research",
        storyId: card.id,
        outcome,
        researchFingerprint,
        runSearchSpendUsd: researchCtx.runSearchSpendUsd,
      });
      continue;
    }

    const synthReq = buildLabSynthesizeRequest({
      card,
      slateItem: item,
      packet,
    });
    const packetFingerprint = labEvidencePacketFingerprint(packet);
    const synthModel = useLlm ? labModelLabel() : "heuristic";
    const synthesisFingerprint = labSynthesisCheckpointFingerprint({
      storyId: card.id,
      packetFingerprint,
      promptVersion: BRIEFING_LAB_PROMPT_VERSION,
      model: synthModel,
      system: synthReq.system,
      user: synthReq.user,
      formatSchema: synthReq.formatSchema,
    });
    const synthCheckpoint = checkpoints
      ? checkpoints.loadInferenceStory(card.id, synthesisFingerprint)
      : { ok: false as const, reason: "missing" as const };
    if (synthCheckpoint.ok) {
      draftStories.push(synthCheckpoint.value);
      synthesisMethods[card.id] = stageMethod("skipped", "checkpoint_recovery");
      structuralNotes.push(
        `synth_checkpoint_hit:${card.id}:fingerprint=${synthesisFingerprint.slice(0, 12)}`,
      );
      researchByStoryId[card.id] = outcome;
      continue;
    }
    if (
      synthCheckpoint.ok === false &&
      synthCheckpoint.reason === "fingerprint_mismatch"
    ) {
      structuralNotes.push(
        `synth_checkpoint_rejected:${card.id}:fingerprint_mismatch`,
      );
    }

    if (useLlm) {
      const synthReserve =
        combinedBudget && paidEditorialMode
          ? combinedBudget.estimateInferenceReserve({
              system: synthReq.system,
              user: synthReq.user,
              formatSchema: synthReq.formatSchema,
              numPredict: synthReq.numPredict,
            })
          : 0;
      if (combinedBudget && paidEditorialMode) {
        combinedBudget.reserve(synthReserve, `synthesis:${card.id}`);
      }
      let llmStory: Awaited<ReturnType<typeof llmLabSynthesize>>;
      try {
        llmStory = await llmLabSynthesize({
          card,
          slateItem: item,
          packet,
          cacheOnly,
        });
      } finally {
        if (combinedBudget && paidEditorialMode) {
          combinedBudget.release(synthReserve);
          combinedBudget.assertUsageLedgerHealthy();
        }
      }
      if (!llmStory.ok) {
        if (paidEditorialMode) {
          throwPaidStageFailure({
            ...paidFailureCtx,
            stage: "synthesis",
            headline: `Synthesis LLM call failed for ${card.id}; refusing silent heuristic fallback in paid mode.`,
            diagnostics: llmStory.diagnostics,
            extra: { storyId: card.id },
          });
        }
        const fallback = heuristicLabSynthesize({
          card,
          slateItem: item,
          packet,
        });
        draftStories.push(fallback);
        synthesisMethods[card.id] = stageMethod("heuristic");
        structuralNotes.push(`synth:unpaid_fallback_heuristic:${card.id}`);
        structuralNotes.push(
          `synth_llm_failure:${card.id}:${llmStory.diagnostics.kind}`,
        );
        checkpoints?.writeInferenceStory({
          storyId: card.id,
          fingerprint: labSynthesisCheckpointFingerprint({
            storyId: card.id,
            packetFingerprint,
            promptVersion: BRIEFING_LAB_PROMPT_VERSION,
            model: "heuristic",
            system: synthReq.system,
            user: synthReq.user,
            formatSchema: synthReq.formatSchema,
          }),
          story: fallback,
          packetFingerprint,
          promptVersion: BRIEFING_LAB_PROMPT_VERSION,
          model: "heuristic",
        });
      } else {
        draftStories.push(llmStory.value);
        synthesisMethods[card.id] = stageMethod("llm", llmStory.call.model);
        llmNotes.push(`synth:llm:${card.id}:${llmStory.call.model}`);
        checkpoints?.writeInferenceStory({
          storyId: card.id,
          fingerprint: synthesisFingerprint,
          story: llmStory.value,
          packetFingerprint,
          promptVersion: BRIEFING_LAB_PROMPT_VERSION,
          model: synthModel,
        });
      }
    } else {
      const story = heuristicLabSynthesize({ card, slateItem: item, packet });
      draftStories.push(story);
      synthesisMethods[card.id] = stageMethod("heuristic");
      structuralNotes.push(`synth:heuristic:${card.id}`);
      checkpoints?.writeInferenceStory({
        storyId: card.id,
        fingerprint: synthesisFingerprint,
        story,
        packetFingerprint,
        promptVersion: BRIEFING_LAB_PROMPT_VERSION,
        model: "heuristic",
      });
    }
    researchByStoryId[card.id] = outcome;
    checkpoints?.writePartial({
      phase: "synthesis",
      storyId: card.id,
      outcome,
      researchFingerprint,
      synthesisFingerprint,
      runSearchSpendUsd: researchCtx.runSearchSpendUsd,
    });
  }

  const researchSummary = summarizeLabResearchOutcomes(
    Object.values(researchByStoryId),
  );
  if (
    allowPaidSearch &&
    opts.experiment === "fresh" &&
    !cacheOnly &&
    slate.selected.length > 0 &&
    researchSummary.usableEvidenceStories === 0
  ) {
    const failurePath = writeLabFailureArtifact(opts.outDir, {
      stage: "research",
      experiment: opts.experiment,
      generatedAt: new Date().toISOString(),
      completionStatus: "failed_research",
      researchByStoryId,
      researchSummary,
      researchReadiness: researchReadinessMeta,
      costs: {
        search: {
          authorized: true,
          actualUsd: researchCtx.runSearchSpendUsd,
          skippedDueToBudget: researchCtx.skippedDueToBudget,
        },
      },
      note: "Paid fresh research produced no usable evidence for any selected story; refusing edition review spend.",
    });
    throw new BriefingLabStageError(
      "research",
      "Paid fresh research produced no usable evidence for any selected story; refusing further paid inference (edition review). See lab-failure.json / checkpoints.",
      {
        diagnostics: {
          kind: "provider_error",
          providerError: "all_stories_insufficient_evidence",
          provider: liveProviderId,
        },
        failureArtifactPath: failurePath,
      },
    );
  }

  const gated = applyAccuracyGates(draftStories, cardMap, usedPackets);

  let editionReview: LabEditionReview;
  let reviewMethod: LabStageMethod;
  let reviewSpan: SignalSpan | null = null;
  try {
    if (editionSpan) {
      reviewSpan = await editionSpan.child({
        name: LANGSMITH_SPAN.editorialReview,
        runType: "chain",
        inputs: { draftCount: gated.length },
        metadata: { experimentId: opts.experiment, researchEngine },
        tags: ["editorial-review"],
      });
    }
  } catch {
    reviewSpan = null;
  }
  if (useLlm) {
    const reviewReq = buildLabReviewRequest(gated);
    const reviewReserve =
      combinedBudget && paidEditorialMode
        ? combinedBudget.estimateInferenceReserve({
            system: reviewReq.system,
            user: reviewReq.user,
            formatSchema: reviewReq.formatSchema,
            numPredict: reviewReq.numPredict,
          })
        : 0;
    if (combinedBudget && paidEditorialMode) {
      combinedBudget.reserve(reviewReserve, "edition_review");
    }
    let llmReview: Awaited<ReturnType<typeof llmEditionReview>>;
    try {
      llmReview = await llmEditionReview(gated, { cacheOnly });
    } finally {
      if (combinedBudget && paidEditorialMode) {
        combinedBudget.release(reviewReserve);
        combinedBudget.assertUsageLedgerHealthy();
      }
    }
    if (!llmReview.ok) {
      if (paidEditorialMode) {
        throwPaidStageFailure({
          ...paidFailureCtx,
          stage: "review",
          headline:
            "Edition review LLM call failed; refusing silent heuristic fallback in paid mode.",
          diagnostics: llmReview.diagnostics,
          extra: { draftStoryCount: gated.length },
        });
      }
      editionReview = heuristicEditionReview(gated, prefs);
      reviewMethod = stageMethod("heuristic");
      structuralNotes.push("REVIEW_UNPAID_FALLBACK_HEURISTIC");
      structuralNotes.push(
        `review_llm_failure:${llmReview.diagnostics.kind}:${llmReview.diagnostics.failureClass ?? "none"}`,
      );
    } else {
      const accuracyFails = gated
        .filter((s) => s.evidenceStatus !== "verified")
        .map((s) => s.id);
      const removed = [
        ...llmReview.value.removed,
        ...accuracyFails
          .filter((id) => !llmReview.value.removed.some((r) => r.id === id))
          .map((id) => ({
            id,
            reason: "evidence_status_forced",
          })),
      ];
      const removedSet = new Set(removed.map((r) => r.id));
      editionReview = LabEditionReviewSchema.parse({
        ...llmReview.value,
        keptIds: llmReview.value.keptIds.filter(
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
  try {
    await reviewSpan?.end({
      outputs: {
        keptCount: editionReview.keptIds.length,
        removedCount: editionReview.removed.length,
        method: reviewMethod.method,
      },
      status: "ok",
    });
  } catch {
    /* fail-open */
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
      extractUsd: Number(v2ExtractSpendUsd.toFixed(6)),
    },
    totalActualUsd: Number(
      (inferenceDelta.costUsd + runSearchSpend).toFixed(6),
    ),
  };
  if (researchEngine === "v2") {
    structuralNotes.push(
      `v2_extract_usd=${v2ExtractSpendUsd.toFixed(6)}`,
      `v2_stories_diagnosed=${Object.keys(v2DiagnosticsByStory).length}`,
    );
  }
  if (researchEngine === "v3") {
    structuralNotes.push(
      `v3_extract_usd=${v2ExtractSpendUsd.toFixed(6)}`,
      `v3_stories_diagnosed=${Object.keys(v3DiagnosticsByStory).length}`,
    );
  }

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

  if (
    combinedLimitUsd > 0 &&
    costs.totalActualUsd > combinedLimitUsd + 1e-9
  ) {
    structuralNotes.push(
      `COMBINED_LAB_LIMIT_OVERAGE: actual $${costs.totalActualUsd} exceeded combined ceiling $${combinedLimitUsd}`,
    );
  }

  if (cacheOnly) {
    structuralNotes.push(
      "CACHE_ONLY_RECOVERY: LLM served from durable cache only; paid search disabled; no new paid API calls.",
    );
  }

  const markdownCore = renderLabBriefingMarkdown({
    editionDate: dump.edition?.editionDate,
    experiment: opts.experiment,
    stories: publishedStories,
    editionReview,
    compare,
    omissionsNote: slate.omissionsNote,
  });

  // Persist completed briefing BEFORE A/B comparison so compare failures can
  // never discard paid research / synthesis work.
  let completionStatus: LabCompletionStatus = "completed";
  if (
    allowPaidSearch &&
    opts.experiment === "fresh" &&
    !cacheOnly &&
    publishedStories.length === 0 &&
    researchSummary.usableEvidenceStories === 0
  ) {
    completionStatus = "failed_research";
  } else if (
    allowPaidSearch &&
    opts.experiment === "fresh" &&
    !cacheOnly &&
    publishedStories.length === 0 &&
    researchSummary.liveDispatches + researchSummary.liveCacheHits === 0 &&
    researchSummary.fixtureFallbacks > 0
  ) {
    completionStatus = "failed_research";
    structuralNotes.push(
      "FAILED_RESEARCH: fixture fallback observed on paid search run (should be unreachable).",
    );
  }

  let result = LabResultSchema.parse({
    _meta: {
      label: "briefing-lab",
      experiment: opts.experiment,
      provider: providerLabel,
      noPaidCalls: !(allowPaidInference || allowPaidSearch) || cacheOnly,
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
      completionStatus,
      researchByStoryId,
      researchSummary,
      researchReadiness: researchReadinessMeta,
      researchEngine,
      ...(researchEngine === "v3"
        ? { v3DiagnosticsByStory }
        : {}),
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
    markdown: markdownCore,
  });

  persistLabArtifacts(opts.outDir, result);

  try {
    await editionSpan?.end({
      outputs: {
        publishedCount: publishedStories.length,
        heldOrRemoved:
          draftStories.length - publishedStories.length,
        researchEngine,
        completionStatus,
      },
      status: completionStatus.startsWith("failed") ? "error" : "ok",
      metadata: {
        experimentId: opts.experiment,
        researchEngine,
        editionId: dump.edition?.id,
      },
    });
    await tracer.flush();
  } catch {
    /* fail-open */
  }

  let experimentCompare: LabExperimentCompare | undefined;
  if (opts.compareWith) {
    try {
      const baseline = normalizeLabResult(opts.compareWith);
      const researchObjectivesByStoryId: Record<string, string[]> = {};
      for (const item of slate.selected) {
        researchObjectivesByStoryId[item.id] = item.researchObjectives ?? [];
      }
      experimentCompare = compareLabExperiments(
        {
          publishedStories: baseline.publishedStories,
          _meta: {
            experiment: baseline._meta.experiment,
            costs: baseline._meta.costs,
          },
        },
        {
          publishedStories: result.publishedStories,
          _meta: {
            experiment: result._meta.experiment,
            costs: result._meta.costs,
          },
        },
        { researchObjectivesByStoryId },
      );
      structuralNotes.push(
        `experiment_compare:shared=${experimentCompare.sharedStoryIds.length}:info_gain_avg=${experimentCompare.averages.informationGain}`,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      structuralNotes.push(`experiment_compare_failed:${message}`);
      if (opts.outDir) {
        writeLabFailureArtifact(opts.outDir, {
          stage: "experiment_compare",
          experiment: opts.experiment,
          generatedAt: new Date().toISOString(),
          error: message,
          note: "Core lab-result.json already persisted; A/B compare failed after briefing completion.",
        });
      }
    }
  }

  if (experimentCompare || structuralNotes.length > result.evaluations.structural.length) {
    const markdown = renderLabBriefingMarkdown({
      editionDate: dump.edition?.editionDate,
      experiment: opts.experiment,
      stories: publishedStories,
      editionReview,
      compare,
      omissionsNote: slate.omissionsNote,
      experimentCompare,
    });
    result = LabResultSchema.parse({
      ...result,
      experimentCompare,
      evaluations: {
        ...result.evaluations,
        structural: structuralNotes,
      },
      markdown,
    });
    persistLabArtifacts(opts.outDir, result, experimentCompare);
  }

  return result;
}

function persistLabArtifacts(
  outDir: string | undefined,
  result: LabResult,
  experimentCompare?: LabExperimentCompare,
): void {
  if (!outDir) return;
  const dir = resolve(outDir);
  mkdirSync(dir, { recursive: true });
  writeFileSync(resolve(dir, "lab-result.json"), JSON.stringify(result, null, 2));
  writeFileSync(resolve(dir, "briefing.md"), result.markdown);
  const compareDoc = experimentCompare ?? result.experimentCompare;
  if (compareDoc) {
    writeFileSync(
      resolve(dir, "ab-compare.json"),
      JSON.stringify(compareDoc, null, 2),
    );
  }
}

/**
 * Recover A/B comparison from existing Lab artifacts without paid API calls.
 * Normalizes older Exp A fields (e.g. missing citations) before compare.
 */
export function recoverLabAbCompare(input: {
  treatment: unknown;
  baseline: unknown;
  outDir?: string;
}): {
  treatment: LabResult;
  baseline: LabResult;
  experimentCompare: LabExperimentCompare;
} {
  const treatment = normalizeLabResult(input.treatment);
  const baseline = normalizeLabResult(input.baseline);
  const researchObjectivesByStoryId: Record<string, string[]> = {};
  for (const item of treatment.slate.selected) {
    researchObjectivesByStoryId[item.id] = item.researchObjectives ?? [];
  }
  const experimentCompare = compareLabExperiments(
    {
      publishedStories: baseline.publishedStories,
      _meta: {
        experiment: baseline._meta.experiment,
        costs: baseline._meta.costs ?? emptyLabCostReport(),
      },
    },
    {
      publishedStories: treatment.publishedStories,
      _meta: {
        experiment: treatment._meta.experiment,
        costs: treatment._meta.costs ?? emptyLabCostReport(),
      },
    },
    { researchObjectivesByStoryId },
  );

  const recovered = LabResultSchema.parse({
    ...treatment,
    experimentCompare,
    evaluations: {
      ...treatment.evaluations,
      structural: [
        ...treatment.evaluations.structural,
        "recovered_ab_compare:normalized_baseline_and_treatment:no_paid_calls",
      ],
    },
    markdown: renderLabBriefingMarkdown({
      editionDate: undefined,
      experiment: treatment._meta.experiment,
      stories: treatment.publishedStories,
      editionReview: treatment.editionReview,
      compare: treatment.compare,
      omissionsNote: treatment.slate.omissionsNote,
      experimentCompare,
    }),
  });

  persistLabArtifacts(input.outDir, recovered, experimentCompare);
  return { treatment: recovered, baseline, experimentCompare };
}

export interface LabPreflightReport {
  readOnly: true;
  paidCallsExecuted: false;
  lockedSlate: boolean;
  storyCount: number;
  ledgerSource: string;
  historicalSearchSpentUsd: number;
  cumulativeSearchLimitUsd: number;
  cumulativeSearchRemainingUsd: number;
  combinedLimitUsd: number;
  editionSearchCapUsd: number;
  projected: {
    searchWorstCaseUsd: number;
    inferenceWorstCaseUsd: number;
    totalWorstCaseUsd: number;
    perStorySearchReserveUsd: number;
    stages: Array<{ stage: string; estimatedUsd: number }>;
  };
  canDispatchPaidSearch: boolean;
  canAffordProjectedCombined: boolean;
  notes: string[];
  reconcileNotes: string[];
}

/**
 * Read-only Experiment B cost/authorization preflight.
 * Reports historical search spend, remaining ceilings, and projected costs
 * from actual request payloads. Never dispatches paid search or inference.
 */
export async function preflightBriefingLab(opts: {
  dump: BriefingLabDump;
  lockedSlate?: LabSlate;
  combinedLimitUsd?: number;
  costLedger?: CostLedgerStore;
  costLedgerPath?: string;
  productionSearchLedger?: CostLedgerStore;
  skipProductionLedgerReconcile?: boolean;
  candidateMin?: number;
  candidateMax?: number;
}): Promise<LabPreflightReport> {
  const notes: string[] = [];
  const dump = opts.dump;
  const prefs = parseLabPrefs(dump);
  const researchCfg = getResearchConfig();
  const combinedLimitUsd = Math.max(
    0,
    Number(
      opts.combinedLimitUsd ?? process.env.SIGNAL_LAB_COMBINED_LIMIT_USD ?? 0.75,
    ) || 0.75,
  );
  // Preflight reports the founder cumulative ceiling from env even when this
  // process has not opted into live paid search (read-only planning).
  const searchLimitUsd = Math.max(
    0,
    Number(process.env.SIGNAL_SEARCH_LIMIT_USD ?? researchCfg.searchLimitUsd) ||
      researchCfg.searchLimitUsd ||
      0,
  );
  const editionCapUsd = Math.max(
    0,
    Number(
      process.env.SIGNAL_EDITION_RESEARCH_LIMIT_USD ??
        researchCfg.bounds.editionResearchSpendingUsd ??
        0.35,
    ) || 0.35,
  );

  const opened = await openDurableLabSearchLedger({
    ledger: opts.costLedger,
    ledgerPath: opts.costLedgerPath,
    productionSearchLedger: opts.productionSearchLedger,
    skipProductionLedgerReconcile: opts.skipProductionLedgerReconcile,
    // Preflight must never mutate persistent spending records.
    readOnly: true,
  });

  const historicalSearchSpentUsd = opened.historicalSpentUsd;
  const cumulativeSearchRemainingUsd = Math.max(
    0,
    searchLimitUsd - historicalSearchSpentUsd,
  );
  const canDispatchPaidSearch =
    searchLimitUsd <= 0 ||
    historicalSearchSpentUsd + 1e-9 < searchLimitUsd;

  const sampled = sampleLabCandidatePool(dump, prefs, {
    min: opts.candidateMin,
    max: opts.candidateMax,
  });
  const cards = [...sampled.cards];
  const cardMap = new Map(cards.map((c) => [c.id, c]));
  const cachedPackets = packetsByClusterId(dump);

  let selected: LabSlate["selected"];
  let lockedSlate = false;
  if (opts.lockedSlate) {
    lockedSlate = true;
    const allow = new Set(cards.map((c) => c.id));
    for (const row of dump.corpus?.clusters ?? dump.stories ?? []) {
      if (row?.id) allow.add(String(row.id));
    }
    selected = opts.lockedSlate.selected.filter((s) => allow.has(s.id));
    notes.push(`locked_slate:${selected.length}_stories`);
  } else {
    const slate = heuristicLabSlate(cards, prefs);
    selected = slate.selected;
    notes.push("slate_projection:heuristic_placeholder_not_locked");
  }

  const healthReserve = worstCaseHealthReserveUsd(researchCfg.providerId);
  const searchReserve = worstCaseSearchReserveUsd(
    researchCfg.providerId,
    researchCfg.maxRetries,
  );
  const perStorySearch = healthReserve + searchReserve;
  // Cap projected paid search by remaining cumulative + edition affordability.
  const affordableByCumulative =
    searchLimitUsd <= 0
      ? selected.length
      : Math.floor(cumulativeSearchRemainingUsd / Math.max(perStorySearch, 1e-9));
  const affordableByEdition = Math.floor(
    editionCapUsd / Math.max(perStorySearch, 1e-9),
  );
  const projectedSearchStories = canDispatchPaidSearch
    ? Math.min(selected.length, affordableByCumulative, affordableByEdition)
    : 0;
  const searchWorstCaseUsd = Number(
    (projectedSearchStories * perStorySearch).toFixed(6),
  );

  // Inference projection from actual payloads (evidence + schema).
  // limitUsd=0 skips usage-ledger health gate; we only need estimate helpers.
  const scratchBudget = new LabCombinedBudget(0);
  const stages: Array<{ stage: string; estimatedUsd: number }> = [];
  let inferenceWorstCaseUsd = 0;

  if (!lockedSlate) {
    const slateReq = buildLabSlateRequest(cards, prefs);
    const slateUsd = scratchBudget.estimateInferenceReserve({
      system: slateReq.system,
      user: slateReq.user,
      formatSchema: slateReq.formatSchema,
      numPredict: slateReq.numPredict,
    });
    stages.push({ stage: "slate", estimatedUsd: slateUsd });
    inferenceWorstCaseUsd += slateUsd;
  } else {
    notes.push("slate_inference:skipped_locked_from_experiment_a");
  }

  const draftForReview: LabStory[] = [];
  for (const item of selected) {
    const card = cardMap.get(item.id) ?? {
      id: item.id,
      title: item.id,
      topics: [] as string[],
      publishers: [] as string[],
      sourceCount: 1,
      globalImportance: 0.5,
      discoveryScore: 0.3,
      snippet: "",
      previouslyReported: false,
      materialUpdate: false,
      inProductionBriefing: false,
      stratum: "production_anchor" as const,
    };
    const packet = cachedPackets.get(item.id) ?? null;
    const synthReq = buildLabSynthesizeRequest({
      card,
      slateItem: item,
      packet,
    });
    const synthUsd = scratchBudget.estimateInferenceReserve({
      system: synthReq.system,
      user: synthReq.user,
      formatSchema: synthReq.formatSchema,
      numPredict: synthReq.numPredict,
    });
    stages.push({ stage: `synthesis:${item.id}`, estimatedUsd: synthUsd });
    inferenceWorstCaseUsd += synthUsd;
    draftForReview.push(
      heuristicLabSynthesize({ card, slateItem: item, packet }),
    );
  }

  const reviewReq = buildLabReviewRequest(draftForReview);
  const reviewUsd = scratchBudget.estimateInferenceReserve({
    system: reviewReq.system,
    user: reviewReq.user,
    formatSchema: reviewReq.formatSchema,
    numPredict: reviewReq.numPredict,
  });
  stages.push({ stage: "edition_review", estimatedUsd: reviewUsd });
  inferenceWorstCaseUsd += reviewUsd;
  inferenceWorstCaseUsd = Number(inferenceWorstCaseUsd.toFixed(6));

  const totalWorstCaseUsd = Number(
    (searchWorstCaseUsd + inferenceWorstCaseUsd).toFixed(6),
  );
  const canAffordProjectedCombined =
    combinedLimitUsd <= 0 || totalWorstCaseUsd <= combinedLimitUsd + 1e-9;

  if (!canDispatchPaidSearch) {
    notes.push(
      `paid_search_blocked:cumulative_exhausted historical=$${historicalSearchSpentUsd.toFixed(4)} limit=$${searchLimitUsd.toFixed(4)}`,
    );
  }
  if (!canAffordProjectedCombined) {
    notes.push(
      `projected_combined_over_limit:$${totalWorstCaseUsd.toFixed(4)}>$${combinedLimitUsd.toFixed(4)}`,
    );
  }
  notes.push("preflight:read_only:no_paid_calls");

  return {
    readOnly: true,
    paidCallsExecuted: false,
    lockedSlate,
    storyCount: selected.length,
    ledgerSource: opened.source,
    historicalSearchSpentUsd: Number(historicalSearchSpentUsd.toFixed(6)),
    cumulativeSearchLimitUsd: searchLimitUsd,
    cumulativeSearchRemainingUsd: Number(
      cumulativeSearchRemainingUsd.toFixed(6),
    ),
    combinedLimitUsd,
    editionSearchCapUsd: editionCapUsd,
    projected: {
      searchWorstCaseUsd,
      inferenceWorstCaseUsd,
      totalWorstCaseUsd,
      perStorySearchReserveUsd: Number(perStorySearch.toFixed(6)),
      stages,
    },
    canDispatchPaidSearch,
    canAffordProjectedCombined,
    notes,
    reconcileNotes: opened.reconcileNotes,
  };
}

export { lockedSlateFromLabResult, compareLabExperiments };

export { buildSyntheticLabCorpusDump };
