/**
 * Briefing Lab orchestration — additive experiment path.
 * Default unpaid path uses heuristic Lab editors (no OpenAI/Tavily spend).
 * Paid OpenAI / fresh search require explicit founder env authorization.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import {
  LabEditionReviewSchema,
  LabResultSchema,
  LabSlateSchema,
  LabStorySchema,
  applyAccuracyGates,
  buildSyntheticLabCorpusDump,
  compareLabToProduction,
  exportHasFullCorpus,
  heuristicEditionReview,
  heuristicLabSlate,
  heuristicLabSynthesize,
  packetsByClusterId,
  parseLabPrefs,
  renderLabBriefingMarkdown,
  sampleLabCandidatePool,
  structuralRubricForStory,
  type BriefingLabDump,
  type LabCandidateCard,
  type LabEditionReview,
  type LabExperiment,
  type LabResult,
  type LabSlate,
  type LabStory,
  type EvidencePacket,
  ResearchPlanSchema,
  researchQueriesForTier,
  sanitizeReaderProse,
} from "@signal/domain";
import { getLlmConfig } from "./config.js";
import { completeJson } from "./provider.js";
import {
  ResearchOrchestrator,
  createResearchPlan,
  createResearchProvider,
  getResearchConfig,
  researchEventWithFixture,
  MemoryCostLedgerStore,
  ResearchBudgetTracker,
} from "./research/index.js";

export const BRIEFING_LAB_PROMPT_VERSION = "signal-briefing-lab-v1";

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
}

function labProviderLabel(
  forceHeuristic: boolean,
  allowPaidInference: boolean,
): string {
  if (forceHeuristic) return "heuristic";
  const cfg = getLlmConfig();
  if (allowPaidInference && cfg.provider === "openai" && cfg.openaiAuthorized) {
    return `openai:${cfg.openaiModel}`;
  }
  if (cfg.provider === "ollama") return `ollama:${cfg.ollamaModel}`;
  return "heuristic";
}

function paidInferenceAuthorized(allowPaidInference: boolean): boolean {
  if (!allowPaidInference) return false;
  const cfg = getLlmConfig();
  return cfg.provider === "openai" && cfg.openaiAuthorized;
}

async function llmLabSlate(
  cards: LabCandidateCard[],
  prefs: ReturnType<typeof parseLabPrefs>,
): Promise<LabSlate | null> {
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
    // Enforce allowlisted ids only.
    const allow = new Set(cards.map((c) => c.id));
    const selected = parsed.data.selected.filter((s) => allow.has(s.id));
    return LabSlateSchema.parse({
      ...parsed.data,
      selected,
      deferred: parsed.data.deferred.filter((d) => allow.has(d.id)),
    });
  } catch {
    return null;
  }
}

async function llmLabSynthesize(input: {
  card: LabCandidateCard;
  slateItem: LabSlate["selected"][number];
  packet?: EvidencePacket | null;
}): Promise<LabStory | null> {
  const system = `You are Signal Briefing Lab's story synthesizer (${BRIEFING_LAB_PROMPT_VERSION}).
Write a coherent briefing story from the candidate card and evidence packet only.
Do NOT invent experts, statistics, or events absent from the materials.
Separate layers clearly:
- facts: established, attributed developments
- interpretation: why it matters / mechanism (label as interpretive)
- uncertainty: gaps, disputes, confidence limits
- implications: forward-looking watchpoints (inference, not fact)
Return ONE JSON object:
{"id":"...","rank":1,"headline":"...","facts":"...","interpretation":"...","uncertainty":"...","implications":"...","theme":"...","groupId":"...","whyIncluded":"...","sourcesUsed":["..."],"packetId":"optional"}`;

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
      packetId: input.packet?.packetId,
    });
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

async function llmEditionReview(stories: LabStory[]): Promise<LabEditionReview | null> {
  const system = `You are Signal Briefing Lab's final edition editor (${BRIEFING_LAB_PROMPT_VERSION}).
Evaluate the draft slate for redundancy, significance, balance, narrative coherence, and whether each story deserves inclusion.
You MAY remove weak stories. Keep ideally 5–10; fewer is fine if quality demands it.
Never invent new story ids.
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
      accuracyGate: s.accuracyGate,
      accuracyGateReasons: s.accuracyGateReasons,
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
    return LabEditionReviewSchema.parse({
      ...parsed.data,
      keptIds: parsed.data.keptIds.filter((id) => allow.has(id)),
      removed: parsed.data.removed.filter((r) => allow.has(r.id)),
    });
  } catch {
    return null;
  }
}

async function resolvePacketForStory(input: {
  experiment: LabExperiment;
  clusterId: string;
  title: string;
  summary: string;
  topics: string[];
  cached: EvidencePacket | undefined;
  allowPaidSearch: boolean;
  researchObjectives: string[];
}): Promise<{ packet: EvidencePacket | null; searchCostUsd: number }> {
  if (input.experiment === "cached") {
    return { packet: input.cached ?? null, searchCostUsd: 0 };
  }

  const event = {
    eventId: input.clusterId,
    title: input.title,
    summary: input.summary,
    topics: input.topics,
    durableEventKey: input.clusterId,
  };

  const maxQueries = researchQueriesForTier("briefing", 8);
  const basePlan = createResearchPlan(event, { maxQueries });
  const plan = ResearchPlanSchema.parse({
    ...basePlan,
    objectives: [
      ...new Set([...basePlan.objectives, ...input.researchObjectives]),
    ],
  });

  // Fresh research: unpaid/CI uses fixture provider only — never silent paid.
  const researchCfg = getResearchConfig();
  const paid =
    input.allowPaidSearch &&
    researchCfg.searchEnabled &&
    researchCfg.allowPaidSearchNetwork &&
    (researchCfg.providerId === "tavily" || researchCfg.providerId === "exa");

  if (!paid) {
    const result = await researchEventWithFixture(event, {
      editionMode: "fixture",
    });
    // Prefer fixture packet; if empty and we have a cached export packet, keep cache as assist.
    const packet =
      result.packet.documents.length > 0
        ? result.packet
        : (input.cached ?? result.packet);
    return { packet, searchCostUsd: 0 };
  }

  const provider = createResearchProvider({
    providerId: researchCfg.providerId,
    config: researchCfg,
  });
  const ledger = new MemoryCostLedgerStore();
  const tracker = new ResearchBudgetTracker(researchCfg.envelope, ledger);
  const orchestrator = new ResearchOrchestrator({
    provider,
    config: researchCfg,
    budgetTracker: tracker,
    costLedger: ledger,
    editionMode: "live",
  });
  const result = await orchestrator.researchEvent(event, plan);
  return {
    packet: result.packet,
    searchCostUsd: result.job.costUsd,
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

  if (!exportHasFullCorpus(dump)) {
    structuralNotes.push(
      "Export missing full_preselection corpus — re-run edition:export after Briefing Lab export fix.",
    );
  }

  const { cards, warnings } = sampleLabCandidatePool(dump, prefs, {
    min: opts.candidateMin,
    max: opts.candidateMax,
  });
  structuralNotes.push(...warnings);

  const cardMap = new Map(cards.map((c) => [c.id, c]));
  const cachedPackets = packetsByClusterId(dump);

  const useLlm = paidInferenceAuthorized(allowPaidInference) && !forceHeuristic;
  const provider = labProviderLabel(forceHeuristic || !useLlm, allowPaidInference);

  let slate: LabSlate;
  if (useLlm) {
    const llmSlate = await llmLabSlate(cards, prefs);
    if (llmSlate) {
      slate = llmSlate;
      llmNotes.push("slate:llm");
    } else {
      slate = heuristicLabSlate(cards, prefs);
      structuralNotes.push("SLATE_LLM_FALLBACK_HEURISTIC");
    }
  } else {
    slate = heuristicLabSlate(cards, prefs);
    structuralNotes.push("slate:heuristic");
  }

  let searchSpend = 0;
  const draftStories: LabStory[] = [];
  const usedPackets = new Map<string, EvidencePacket>(cachedPackets);
  for (const item of slate.selected) {
    const card = cardMap.get(item.id);
    if (!card) continue;
    const { packet, searchCostUsd } = await resolvePacketForStory({
      experiment: opts.experiment,
      clusterId: card.id,
      title: card.title,
      summary: card.snippet,
      topics: card.topics,
      cached: cachedPackets.get(card.id),
      allowPaidSearch,
      researchObjectives: item.researchObjectives,
    });
    searchSpend += searchCostUsd;
    if (packet) usedPackets.set(card.id, packet);

    let story: LabStory | null = null;
    if (useLlm) {
      story = await llmLabSynthesize({ card, slateItem: item, packet });
      if (story) llmNotes.push(`synth:llm:${card.id}`);
    }
    if (!story) {
      story = heuristicLabSynthesize({ card, slateItem: item, packet });
      structuralNotes.push(`synth:heuristic:${card.id}`);
    }
    draftStories.push(story);
  }

  const gated = applyAccuracyGates(draftStories, cardMap, usedPackets);

  let editionReview: LabEditionReview;
  if (useLlm) {
    const llmReview = await llmEditionReview(gated);
    if (llmReview) {
      // Accuracy fails always removed even if LLM kept them.
      const accuracyFails = gated
        .filter((s) => s.accuracyGate === "fail")
        .map((s) => s.id);
      const removed = [
        ...llmReview.removed,
        ...accuracyFails
          .filter((id) => !llmReview.removed.some((r) => r.id === id))
          .map((id) => ({
            id,
            reason: "accuracy_gate_forced",
          })),
      ];
      const removedSet = new Set(removed.map((r) => r.id));
      editionReview = LabEditionReviewSchema.parse({
        ...llmReview,
        keptIds: llmReview.keptIds.filter(
          (id) => !removedSet.has(id) && gated.some((s) => s.id === id),
        ),
        removed,
      });
      llmNotes.push("review:llm");
    } else {
      editionReview = heuristicEditionReview(gated, prefs);
      structuralNotes.push("REVIEW_LLM_FALLBACK_HEURISTIC");
    }
  } else {
    editionReview = heuristicEditionReview(gated, prefs);
    structuralNotes.push("review:heuristic");
  }

  const keptSet = new Set(editionReview.keptIds);
  const publishedStories = gated
    .filter((s) => keptSet.has(s.id) && s.accuracyGate === "pass")
    .map((s, idx) => ({
      ...s,
      rank: idx + 1,
      removedByEditionReview: false,
    }));

  // Mark removed on full story list for diagnostics.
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
            (s.accuracyGate === "fail" ? "accuracy_gate" : "edition_review"),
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

  const result = LabResultSchema.parse({
    _meta: {
      label: "briefing-lab",
      experiment: opts.experiment,
      provider,
      noPaidCalls: !(allowPaidInference || allowPaidSearch),
      synthetic: Boolean(dump._meta?.synthetic || dump.edition?.isFixture),
      candidatePoolSize: cards.length,
      generatedAt: new Date().toISOString(),
      costEstimateUsd: {
        inference: 0,
        search: searchSpend,
        total: searchSpend,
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
