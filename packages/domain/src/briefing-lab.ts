/**
 * Briefing Lab — isolated experimental editorial workflow (domain contracts).
 * Additive: does not change production Briefing selection or synthesis.
 */
import { z } from "zod";
import { EvidencePacketSchema, type EvidencePacket } from "./phase4/evidence-packet.js";
import {
  PreferencesSchema,
  type Preferences,
  type StoryAnalysis,
} from "./schemas.js";
import { sanitizeReaderProse, stripPublisherPrefix } from "./editorial-synthesis.js";

/** Target candidate-card pool for Lab editorial judgment. */
export const LAB_CANDIDATE_POOL = { min: 100, max: 150 } as const;
export const LAB_BRIEFING_STORIES = { min: 5, max: 10 } as const;
/**
 * Near-miss deferrals only — never enumerate every rejected candidate.
 * Explaining ~140 deferred cards under a 4k output budget truncates JSON.
 */
export const LAB_DEFERRED_NEAR_MISS_MAX = 12 as const;

export const LabExperimentSchema = z.enum(["cached", "fresh"]);
export type LabExperiment = z.infer<typeof LabExperimentSchema>;

export const LabResearchObjectiveSchema = z.enum([
  "development",
  "historical_context",
  "competing_perspectives",
  "evidence_gaps",
  "primary_source",
]);
export type LabResearchObjective = z.infer<typeof LabResearchObjectiveSchema>;

export const LabCandidateCardSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  topics: z.array(z.string()).default([]),
  publishers: z.array(z.string()).default([]),
  sourceCount: z.number().int().positive().default(1),
  globalImportance: z.number().min(0).max(1).default(0.5),
  discoveryScore: z.number().min(0).max(1).default(0.3),
  snippet: z.string().default(""),
  previouslyReported: z.boolean().default(false),
  materialUpdate: z.boolean().default(false),
  inProductionBriefing: z.boolean().default(false),
  stratum: z
    .enum([
      "importance",
      "consequential",
      "diversity",
      "personal",
      "production_anchor",
    ])
    .default("importance"),
});
export type LabCandidateCard = z.infer<typeof LabCandidateCardSchema>;

export const LabSlateItemSchema = z.object({
  id: z.string().min(1),
  rank: z.number().int().positive(),
  groupId: z.string().optional(),
  theme: z.string().optional(),
  whySelected: z.string().min(1),
  personalVsGlobal: z.enum(["global", "personal", "both"]).default("global"),
  researchObjectives: z.array(LabResearchObjectiveSchema).default([]),
});
export type LabSlateItem = z.infer<typeof LabSlateItemSchema>;

export const LabSlateSchema = z.object({
  selected: z.array(LabSlateItemSchema).min(0).max(LAB_BRIEFING_STORIES.max),
  deferred: z
    .array(
      z.object({
        id: z.string(),
        reason: z.string(),
      }),
    )
    .max(LAB_DEFERRED_NEAR_MISS_MAX)
    .default([]),
  groups: z
    .array(
      z.object({
        id: z.string(),
        label: z.string(),
        memberIds: z.array(z.string()),
      }),
    )
    .default([]),
  omissionsNote: z.string().default(""),
});
export type LabSlate = z.infer<typeof LabSlateSchema>;

/**
 * Rough output-token estimate for a deferred[] dump.
 * Used to document why unbounded deferred lists blow the slate budget.
 */
export function estimateLabDeferredOutputTokens(
  deferredCount: number,
  reasonAvgChars = 80,
): number {
  const perItemChars = 40 + Math.max(0, reasonAvgChars);
  return Math.ceil((Math.max(0, deferredCount) * perItemChars) / 4);
}

export const LabEvidenceStatusSchema = z.enum([
  "verified",
  "unsupported",
  "insufficient_evidence",
  /** Lab V2 only — structural grounding without corroboration/semantic verify. */
  "grounded",
  /** Lab V2 only — inference exhausted or gates force hold; never heuristic-fill. */
  "held",
]);
export type LabEvidenceStatus = z.infer<typeof LabEvidenceStatusSchema>;

/** How Lab obtained (or failed to obtain) research for one story. */
export const LabResearchDispatchModeSchema = z.enum([
  "live",
  "live_cache_hit",
  "export_cache",
  "checkpoint_recovery",
  "budget_skip",
  "cumulative_exhausted",
  "live_empty",
  "live_degraded",
  "fixture_unpaid",
  "error",
]);
export type LabResearchDispatchMode = z.infer<
  typeof LabResearchDispatchModeSchema
>;

export const LabStoryResearchOutcomeSchema = z.object({
  storyId: z.string().min(1),
  dispatchMode: LabResearchDispatchModeSchema,
  providerId: z.string().default("none"),
  cacheHit: z.boolean().default(false),
  searchCostUsd: z.number().nonnegative().default(0),
  /** Lab V2: extract/full-text stage cost — separately observable from search. */
  extractCostUsd: z.number().nonnegative().default(0),
  documentCount: z.number().int().nonnegative().default(0),
  sufficiency: z.string().default("insufficient"),
  usableEvidence: z.boolean().default(false),
  warnings: z.array(z.string()).default([]),
  providerError: z.string().optional(),
  packetId: z.string().optional(),
  synthesisSkipped: z.boolean().default(false),
  synthesisSkipReason: z.string().optional(),
  researchEngine: z.enum(["v1", "v2", "v3"]).default("v1"),
  holdReason: z.string().optional(),
});
export type LabStoryResearchOutcome = z.infer<
  typeof LabStoryResearchOutcomeSchema
>;

export const LabResearchSummarySchema = z.object({
  liveDispatches: z.number().int().nonnegative().default(0),
  liveCacheHits: z.number().int().nonnegative().default(0),
  exportCacheUses: z.number().int().nonnegative().default(0),
  fixtureFallbacks: z.number().int().nonnegative().default(0),
  budgetSkips: z.number().int().nonnegative().default(0),
  emptyPackets: z.number().int().nonnegative().default(0),
  usableEvidenceStories: z.number().int().nonnegative().default(0),
  synthesisSkipped: z.number().int().nonnegative().default(0),
});
export type LabResearchSummary = z.infer<typeof LabResearchSummarySchema>;

export const LabCompletionStatusSchema = z.enum([
  "completed",
  "failed_research",
  "failed_stage",
]);
export type LabCompletionStatus = z.infer<typeof LabCompletionStatusSchema>;

export function summarizeLabResearchOutcomes(
  outcomes: Iterable<LabStoryResearchOutcome>,
): LabResearchSummary {
  const summary = LabResearchSummarySchema.parse({});
  for (const o of outcomes) {
    if (o.dispatchMode === "live") summary.liveDispatches += 1;
    if (o.dispatchMode === "live_cache_hit") summary.liveCacheHits += 1;
    if (o.dispatchMode === "export_cache" || o.dispatchMode === "checkpoint_recovery") {
      summary.exportCacheUses += 1;
    }
    if (o.dispatchMode === "fixture_unpaid") summary.fixtureFallbacks += 1;
    if (
      o.dispatchMode === "budget_skip" ||
      o.dispatchMode === "cumulative_exhausted"
    ) {
      summary.budgetSkips += 1;
    }
    if (
      !o.usableEvidence ||
      o.dispatchMode === "live_empty" ||
      o.dispatchMode === "live_degraded" ||
      o.dispatchMode === "error"
    ) {
      summary.emptyPackets += 1;
    }
    if (o.usableEvidence) summary.usableEvidenceStories += 1;
    if (o.synthesisSkipped) summary.synthesisSkipped += 1;
  }
  return summary;
}

export const LabFactualClaimSchema = z.object({
  text: z.string().min(1),
  /** Document ids / publishers / urls from the evidence allowlist. */
  sourceIds: z.array(z.string().min(1)).default([]),
});
export type LabFactualClaim = z.infer<typeof LabFactualClaimSchema>;

/** Reader-facing citation — prefer publisher labels + clickable URLs over doc ids. */
export const LabCitationSchema = z.object({
  label: z.string().min(1),
  url: z.string().default(""),
});
export type LabCitation = z.infer<typeof LabCitationSchema>;

export const LabStorySchema = z
  .object({
    id: z.string().min(1),
    rank: z.number().int().positive(),
    headline: z.string().min(1),
    /**
     * V1 four-section fields. Lab V2 may leave these empty when `body` is set
     * (forced four-section reader format removed for V2).
     */
    facts: z.string().default(""),
    interpretation: z.string().default(""),
    uncertainty: z.string().default(""),
    implications: z.string().default(""),
    /**
     * Lab V2 journalistic narrative. When present, markdown renders body only
     * (no Facts / Interpretation / Uncertainty / Implications headings).
     */
    body: z.string().optional(),
    uncertaintyNotes: z.array(z.string()).default([]),
    theme: z.string().optional(),
    groupId: z.string().optional(),
    whyIncluded: z.string().default(""),
    sourcesUsed: z.array(z.string()).default([]),
    /** Explicit evidence-linked claims when the synthesizer provides them. */
    factualClaims: z.array(LabFactualClaimSchema).default([]),
    /** Readable citations for the briefing surface (not internal doc ids). */
    citations: z.array(LabCitationSchema).default([]),
    packetId: z.string().optional(),
    /**
     * Evidence grounding status — publication requires `verified`.
     * This is not a claim of human fact-checking.
     */
    evidenceStatus: LabEvidenceStatusSchema.default("insufficient_evidence"),
    /**
     * Publication gate derived from evidenceStatus (+ hard blockers).
     * Fail blocks publication; not an averaged rubric score.
     */
    accuracyGate: z.enum(["pass", "fail"]).default("fail"),
    accuracyGateReasons: z.array(z.string()).default([]),
    /**
     * Keyword/structure plausibility only — NOT factual verification.
     * Invented statistics can still fail evidenceStatus while overlapping vocabulary.
     */
    plausibility: z.enum(["pass", "fail"]).default("fail"),
    plausibilityReasons: z.array(z.string()).default([]),
    removedByEditionReview: z.boolean().default(false),
    removalReason: z.string().optional(),
    /** Lab V2 hold reason when inference exhausted or gates force hold. */
    holdReason: z.string().optional(),
    /** Lab research engine that produced this story (default v1). */
    researchEngine: z.enum(["v1", "v2", "v3"]).default("v1"),
    verificationLabels: z
      .object({
        grounded: z.boolean().default(false),
        primary_backed: z.boolean().default(false),
        corroborated: z.boolean().default(false),
        verified: z.boolean().default(false),
        held: z.boolean().default(false),
      })
      .optional(),
  })
  .superRefine((story, ctx) => {
    const hasBody = Boolean(story.body && story.body.trim().length >= 24);
    const hasClassic =
      story.facts.trim().length >= 1 &&
      story.interpretation.trim().length >= 1 &&
      story.implications.trim().length >= 1;
    if (!hasBody && !hasClassic) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          "Lab story requires either V2 body or V1 facts/interpretation/implications",
      });
    }
  });
export type LabStory = z.infer<typeof LabStorySchema>;

export const LabRubricScoresSchema = z.object({
  significance: z.number().min(1).max(5),
  accuracy: z.number().min(1).max(5),
  depth: z.number().min(1).max(5),
  informationGain: z.number().min(1).max(5),
  readability: z.number().min(1).max(5),
  diversity: z.number().min(1).max(5).optional(),
  personalization: z.number().min(1).max(5).optional(),
  notes: z.string().default(""),
  /** Who produced these scores. */
  judge: z.enum(["structural", "llm", "human", "heuristic"]).default("structural"),
});
export type LabRubricScores = z.infer<typeof LabRubricScoresSchema>;

export const LabEditionReviewSchema = z.object({
  keptIds: z.array(z.string()),
  removed: z
    .array(
      z.object({
        id: z.string(),
        reason: z.string(),
      }),
    )
    .default([]),
  redundancyNotes: z.array(z.string()).default([]),
  balanceNotes: z.array(z.string()).default([]),
  coherenceNotes: z.array(z.string()).default([]),
  significanceNotes: z.array(z.string()).default([]),
  overallNote: z.string().default(""),
});
export type LabEditionReview = z.infer<typeof LabEditionReviewSchema>;

export const LabCompareReportSchema = z.object({
  productionBriefingIds: z.array(z.string()),
  labBriefingIds: z.array(z.string()),
  sharedIds: z.array(z.string()),
  labOnlyIds: z.array(z.string()),
  productionOnlyIds: z.array(z.string()),
  sharedCount: z.number().int().nonnegative(),
  labCount: z.number().int().nonnegative(),
  productionCount: z.number().int().nonnegative(),
});
export type LabCompareReport = z.infer<typeof LabCompareReportSchema>;

/** Story-level A/B research-quality comparison (Exp A cached vs Exp B fresh). */
export const LabStoryCompareSchema = z.object({
  id: z.string(),
  headlineA: z.string().default(""),
  headlineB: z.string().default(""),
  /**
   * Heuristic proxy only — counts newly established, evidence-linked facts and
   * answered research objectives. Not a substitute for LLM/human editorial judgment.
   */
  scoringMethod: z.literal("heuristic_proxy").default("heuristic_proxy"),
  newlyEstablishedFacts: z.number().int().nonnegative().default(0),
  answeredResearchQuestions: z.number().int().nonnegative().default(0),
  /** Substantive information gain proxy (1–5) from grounded facts / answered objectives. */
  informationGain: z.number().min(1).max(5),
  researchDepth: z.number().min(1).max(5),
  sourceQuality: z.number().min(1).max(5),
  freshness: z.number().min(1).max(5),
  readability: z.number().min(1).max(5),
  answeredQuestionsDelta: z.number().int().default(0),
  notes: z.array(z.string()).default([]),
  proxyDisclaimer: z
    .string()
    .default(
      "Heuristic proxy only. Substantive research-quality judgment is reserved for LLM or human editorial review.",
    ),
});
export type LabStoryCompare = z.infer<typeof LabStoryCompareSchema>;

export const LabStageMethodSchema = z.object({
  method: z.enum(["heuristic", "llm", "skipped", "failed"]),
  model: z.string().default("none"),
  promptVersion: z.string().optional(),
});
export type LabStageMethod = z.infer<typeof LabStageMethodSchema>;

export const LabCostReportSchema = z.object({
  inference: z.object({
    authorized: z.boolean(),
    actualUsd: z.number().nonnegative().default(0),
    reservedUsd: z.number().nonnegative().default(0),
    cacheSavingsUsd: z.number().nonnegative().default(0),
    inputTokens: z.number().int().nonnegative().default(0),
    outputTokens: z.number().int().nonnegative().default(0),
    calls: z.number().int().nonnegative().default(0),
    cacheHits: z.number().int().nonnegative().default(0),
  }),
  search: z.object({
    authorized: z.boolean(),
    /** Renewable per-Lab-run / per-edition cap (SIGNAL_EDITION_RESEARCH_LIMIT_USD). */
    editionCapUsd: z.number().nonnegative().default(0),
    /** Cumulative founder-authorized ceiling (SIGNAL_SEARCH_LIMIT_USD). */
    cumulativeLimitUsd: z.number().nonnegative().default(0),
    /** Historical search spend loaded from the durable ledger at run start. */
    historicalSpentUsd: z.number().nonnegative().default(0),
    /**
     * Actual new search spend this Lab run (never clamped to remaining budget).
     * Overage vs edition/cumulative caps is reported in budgetViolations.
     */
    actualUsd: z.number().nonnegative().default(0),
    /** Total durable ledger search spend after this run (history + this run). */
    ledgerSpentUsd: z.number().nonnegative().default(0),
    skippedDueToBudget: z.number().int().nonnegative().default(0),
    editionOverageUsd: z.number().nonnegative().default(0),
    cumulativeOverageUsd: z.number().nonnegative().default(0),
    budgetViolations: z.array(z.string()).default([]),
    /** Durable ledger path or "memory:test" / "memory:unpaid". */
    ledgerSource: z.string().default("none"),
    /**
     * Lab V2: extract/full-text stage spend — separately observable from search
     * (not folded into search actualUsd diagnostics).
     */
    extractUsd: z.number().nonnegative().default(0),
  }),
  totalActualUsd: z.number().nonnegative().default(0),
});
export type LabCostReport = z.infer<typeof LabCostReportSchema>;

export const LabExperimentCompareSchema = z.object({
  baselineExperiment: LabExperimentSchema,
  treatmentExperiment: LabExperimentSchema,
  sharedStoryIds: z.array(z.string()),
  baselineOnlyIds: z.array(z.string()),
  treatmentOnlyIds: z.array(z.string()),
  stories: z.array(LabStoryCompareSchema),
  averages: z.object({
    informationGain: z.number(),
    researchDepth: z.number(),
    sourceQuality: z.number(),
    freshness: z.number(),
    readability: z.number(),
  }),
  costs: z.object({
    baseline: LabCostReportSchema.optional(),
    treatment: LabCostReportSchema.optional(),
  }),
  overallNote: z.string().default(""),
  /** Explicit label — averages are heuristic proxies, not editorial verdicts. */
  scoringMethod: z.literal("heuristic_proxy").default("heuristic_proxy"),
  substantiveJudgment: z
    .literal("reserved_for_llm_or_human")
    .default("reserved_for_llm_or_human"),
});
export type LabExperimentCompare = z.infer<typeof LabExperimentCompareSchema>;

export const LabCorpusProvenanceSchema = z.object({
  /** Historical edition the Lab is comparing against. */
  editionSnapshot: z.object({
    editionId: z.string().optional(),
    editionDate: z.string().optional(),
    version: z.number().optional(),
    publishedClusterCount: z.number().int().nonnegative().default(0),
  }),
  /**
   * Candidate corpus source. `edition_scoped_legacy` = old exports without
   * full_preselection. `live_db_at_export` includes current DB rows that may
   * post-date the edition and is NOT a faithful same-day replay.
   */
  corpusKind: z.enum([
    "synthetic",
    "edition_scoped_legacy",
    "live_db_at_export",
  ]),
  corpusScope: z.string().default("unknown"),
  corpusClusterCount: z.number().int().nonnegative().default(0),
  /** When the export was taken (ISO). */
  exportCutoffAt: z.string().optional(),
  /** True when corpus may include articles/analyses/packets after the edition. */
  mayIncludePostEditionMaterial: z.boolean().default(true),
  faithfulSameDayReplay: z.boolean().default(false),
  note: z.string().default(""),
});
export type LabCorpusProvenance = z.infer<typeof LabCorpusProvenanceSchema>;

export const LabResultSchema = z.object({
  _meta: z.object({
    label: z.literal("briefing-lab"),
    experiment: LabExperimentSchema,
    provider: z.string(),
    noPaidCalls: z.boolean(),
    synthetic: z.boolean().default(false),
    candidatePoolSize: z.number().int().nonnegative(),
    generatedAt: z.string(),
    /** @deprecated Prefer `costs` — kept for older consumers. */
    costEstimateUsd: z
      .object({
        inference: z.number().nonnegative().default(0),
        search: z.number().nonnegative().default(0),
        total: z.number().nonnegative().default(0),
      })
      .default({ inference: 0, search: 0, total: 0 }),
    costs: LabCostReportSchema,
    corpusProvenance: LabCorpusProvenanceSchema,
    stageMethods: z.object({
      slate: LabStageMethodSchema,
      synthesis: z.record(z.string(), LabStageMethodSchema).default({}),
      review: LabStageMethodSchema,
    }),
    /**
     * Run completion — `failed_research` means paid fresh research produced no
     * usable evidence (or readiness failed). Never treat as a quiet success.
     */
    completionStatus: LabCompletionStatusSchema.default("completed"),
    /** Per-story research dispatch diagnostics (Exp B visibility). */
    researchByStoryId: z
      .record(z.string(), LabStoryResearchOutcomeSchema)
      .default({}),
    researchSummary: LabResearchSummarySchema.default({}),
    researchReadiness: z
      .object({
        ready: z.boolean(),
        providerId: z.string().default("none"),
        providerArmed: z.boolean().default(false),
        canFundLiveSearch: z.boolean().default(false),
        healthOk: z.boolean().optional(),
        notes: z.array(z.string()).default([]),
      })
      .optional(),
    /** Lab research engine used for this run (default v1). */
    researchEngine: z.enum(["v1", "v2", "v3"]).default("v1"),
    /**
     * V3 per-story stage traces, costs, and dossier provenance diagnostics.
     * Metadata only — never includes model I/O or raw source bodies.
     */
    v3DiagnosticsByStory: z.record(z.string(), z.unknown()).optional(),
  }),
  slate: LabSlateSchema,
  stories: z.array(LabStorySchema),
  publishedStories: z.array(LabStorySchema),
  editionReview: LabEditionReviewSchema,
  compare: LabCompareReportSchema,
  rubric: z
    .object({
      slate: LabRubricScoresSchema.optional(),
      stories: z.record(z.string(), LabRubricScoresSchema).default({}),
    })
    .default({ stories: {} }),
  evaluations: z.object({
    structural: z.array(z.string()).default([]),
    llm: z.array(z.string()).default([]),
    human: z.array(z.string()).default([]),
  }),
  /** Present when Exp B was run with --compare-with Exp A. */
  experimentCompare: LabExperimentCompareSchema.optional(),
  markdown: z.string(),
});
export type LabResult = z.infer<typeof LabResultSchema>;

/** Default cost report for older artifacts that only carried costEstimateUsd. */
export function emptyLabCostReport(
  overrides?: Partial<{
    inferenceAuthorized: boolean;
    searchAuthorized: boolean;
    inferenceUsd: number;
    searchUsd: number;
  }>,
): LabCostReport {
  const inferenceUsd = overrides?.inferenceUsd ?? 0;
  const searchUsd = overrides?.searchUsd ?? 0;
  return LabCostReportSchema.parse({
    inference: {
      authorized: overrides?.inferenceAuthorized ?? false,
      actualUsd: inferenceUsd,
    },
    search: {
      authorized: overrides?.searchAuthorized ?? false,
      actualUsd: searchUsd,
      ledgerSpentUsd: searchUsd,
      extractUsd: 0,
    },
    totalActualUsd: Number((inferenceUsd + searchUsd).toFixed(6)),
  });
}

/** Normalize one story — fills newly introduced optional fields (citations, etc.). */
export function normalizeLabStory(raw: unknown): LabStory {
  return LabStorySchema.parse(raw ?? {});
}

/**
 * Normalize an older or partial Lab artifact for compare/recovery.
 * Applies defaults for fields introduced after Experiment A (citations,
 * factualClaims, evidenceStatus, costs, corpusProvenance, stageMethods, …).
 */
export function normalizeLabResult(raw: unknown): LabResult {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Invalid Briefing Lab result artifact (expected object).");
  }
  const obj = { ...(raw as Record<string, unknown>) };
  const metaIn =
    obj._meta && typeof obj._meta === "object" && !Array.isArray(obj._meta)
      ? { ...(obj._meta as Record<string, unknown>) }
      : {};

  if (Array.isArray(obj.stories)) {
    obj.stories = obj.stories.map((s) => normalizeLabStory(s));
  }
  if (Array.isArray(obj.publishedStories)) {
    obj.publishedStories = obj.publishedStories.map((s) => normalizeLabStory(s));
  }

  if (!metaIn.costs) {
    const est =
      metaIn.costEstimateUsd &&
      typeof metaIn.costEstimateUsd === "object" &&
      !Array.isArray(metaIn.costEstimateUsd)
        ? (metaIn.costEstimateUsd as Record<string, unknown>)
        : {};
    metaIn.costs = emptyLabCostReport({
      inferenceUsd: Number(est.inference ?? 0) || 0,
      searchUsd: Number(est.search ?? 0) || 0,
      inferenceAuthorized: metaIn.noPaidCalls === false,
      searchAuthorized: metaIn.noPaidCalls === false,
    });
  } else {
    metaIn.costs = LabCostReportSchema.parse(metaIn.costs);
  }

  if (!metaIn.corpusProvenance) {
    metaIn.corpusProvenance = LabCorpusProvenanceSchema.parse({
      editionSnapshot: {},
      corpusKind: "edition_scoped_legacy",
      note: "Normalized from older Lab artifact missing corpusProvenance.",
    });
  } else {
    metaIn.corpusProvenance = LabCorpusProvenanceSchema.parse(
      metaIn.corpusProvenance,
    );
  }

  if (!metaIn.stageMethods) {
    metaIn.stageMethods = {
      slate: { method: "heuristic", model: "unknown" },
      synthesis: {},
      review: { method: "heuristic", model: "unknown" },
    };
  }

  obj._meta = metaIn;
  if (!obj.editionReview) {
    obj.editionReview = { keptIds: [], removed: [] };
  }
  if (!obj.compare) {
    obj.compare = {
      productionBriefingIds: [],
      labBriefingIds: [],
      sharedIds: [],
      labOnlyIds: [],
      productionOnlyIds: [],
      sharedCount: 0,
      labCount: Array.isArray(obj.publishedStories)
        ? obj.publishedStories.length
        : 0,
      productionCount: 0,
    };
  }
  if (!obj.evaluations) {
    obj.evaluations = { structural: [], llm: [], human: [] };
  }
  if (typeof obj.markdown !== "string") {
    obj.markdown = "";
  }

  return LabResultSchema.parse(obj);
}

/** Load and validate a locked slate from a prior Lab result (Exp A → Exp B). */
export function lockedSlateFromLabResult(raw: unknown): LabSlate {
  try {
    return normalizeLabResult(raw).slate;
  } catch {
    // Tolerate partial prior artifacts that still carry a slate.
    const slate = (raw as { slate?: unknown })?.slate;
    return LabSlateSchema.parse(slate);
  }
}

/** Edition export shape consumed by Briefing Lab (corpus-aware). */
export type BriefingLabDump = {
  _meta?: {
    synthetic?: boolean;
    corpusScope?: string;
    corpusClusterCount?: number;
    publishedClusterCount?: number;
    exportedAt?: string;
    corpusKind?: string;
    mayIncludePostEditionMaterial?: boolean;
    faithfulSameDayReplay?: boolean;
    editionCutoffAt?: string;
    note?: string;
  };
  edition?: {
    id?: string;
    editionDate?: string;
    version?: number;
    isFixture?: boolean;
    metricsJson?: unknown;
  };
  prefs?: unknown;
  briefingIds?: string[];
  stories?: Array<{
    id: string;
    title: string;
    topics?: string[];
    globalImportance?: number;
    discoveryScore?: number;
    summary?: string;
    sourceCount?: number;
    publishers?: string[];
    previouslyReported?: boolean;
    materialUpdate?: boolean;
    representative?: {
      title?: string;
      snippet?: string;
      url?: string;
      publisher?: string;
    } | null;
  }>;
  corpus?: {
    clusterCount?: number;
    articleCount?: number;
    clusters?: Array<{
      id: string;
      title: string;
      topics?: string[];
      globalImportance?: number;
      discoveryScore?: number;
      summary?: string;
      sourceCount?: number;
      publishers?: string[];
      previouslyReported?: boolean;
      materialUpdate?: boolean;
      inPublishedEdition?: boolean;
      representative?: {
        title?: string;
        snippet?: string;
        url?: string;
        publisher?: string;
      } | null;
    }>;
    articlesByCluster?: Record<
      string,
      Array<{
        id: string;
        title: string;
        snippet: string;
        url: string;
        publisher: string;
      }>
    >;
  };
  analyses?: Record<string, unknown>;
  evidencePackets?: Array<{
    packetId?: string;
    clusterId?: string | null;
    eventId?: string;
    packetJson?: unknown;
    sufficiency?: string;
    coverageLabel?: string;
  }>;
};

export function corpusClustersFromDump(dump: BriefingLabDump): NonNullable<
  NonNullable<BriefingLabDump["corpus"]>["clusters"]
> {
  if (dump.corpus?.clusters?.length) return dump.corpus.clusters;
  // Legacy export: only edition-scoped stories — Lab still runs, but pool is thin.
  return (dump.stories ?? []).map((s) => ({
    ...s,
    inPublishedEdition: true,
  }));
}

export function exportHasFullCorpus(dump: BriefingLabDump): boolean {
  return (
    dump._meta?.corpusScope === "full_preselection" ||
    (dump.corpus?.clusterCount ?? 0) >
      (dump.briefingIds?.length ?? dump.stories?.length ?? 0)
  );
}

/**
 * Build a stratified candidate pool of 100–150 compact cards when the corpus
 * is large enough; otherwise take the full available corpus (no invented rows).
 */
export function sampleLabCandidatePool(
  dump: BriefingLabDump,
  prefs: Preferences,
  opts: { min?: number; max?: number } = {},
): { cards: LabCandidateCard[]; warnings: string[] } {
  const min = opts.min ?? LAB_CANDIDATE_POOL.min;
  const max = opts.max ?? LAB_CANDIDATE_POOL.max;
  const warnings: string[] = [];
  const briefingIds = new Set(dump.briefingIds ?? []);
  const clusters = corpusClustersFromDump(dump);

  if (!exportHasFullCorpus(dump) && clusters.length <= (briefingIds.size || 10)) {
    warnings.push(
      "CORPUS_THIN: export lacks full_preselection corpus — candidate pool may equal published edition items. Re-export with updated edition:export.",
    );
  }

  const topCats = [...prefs.categories]
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 3)
    .map((c) => c.category);

  type Row = {
    cluster: (typeof clusters)[number];
    card: LabCandidateCard;
  };

  const rows: Row[] = clusters.map((c) => {
    const snippet =
      c.representative?.snippet ||
      c.summary ||
      "";
    return {
      cluster: c,
      card: LabCandidateCardSchema.parse({
        id: c.id,
        title: c.title,
        topics: c.topics ?? [],
        publishers: c.publishers ?? [],
        sourceCount: c.sourceCount ?? 1,
        globalImportance: c.globalImportance ?? 0.5,
        discoveryScore: c.discoveryScore ?? 0.3,
        snippet: sanitizeReaderProse(snippet, 280),
        previouslyReported: Boolean(c.previouslyReported),
        materialUpdate: Boolean(c.materialUpdate),
        inProductionBriefing: briefingIds.has(c.id),
        stratum: "importance",
      }),
    };
  });

  const byImportance = [...rows].sort(
    (a, b) => b.card.globalImportance - a.card.globalImportance,
  );
  const selected = new Map<string, LabCandidateCard>();

  const take = (
    list: Row[],
    n: number,
    stratum: LabCandidateCard["stratum"],
    pred?: (r: Row) => boolean,
  ) => {
    let added = 0;
    for (const r of list) {
      if (selected.size >= max) break;
      if (pred && !pred(r)) continue;
      if (selected.has(r.card.id)) continue;
      selected.set(r.card.id, { ...r.card, stratum });
      added += 1;
      if (added >= n) break;
    }
  };

  // Always anchor production briefing ids.
  take(
    rows.filter((r) => briefingIds.has(r.card.id)),
    briefingIds.size || LAB_BRIEFING_STORIES.max,
    "production_anchor",
  );

  const importanceSlots = Math.ceil(max * 0.5);
  const consequentialSlots = Math.ceil(max * 0.15);
  const diversitySlots = Math.ceil(max * 0.2);
  const personalSlots = Math.ceil(max * 0.15);

  take(byImportance, importanceSlots, "importance");
  take(
    byImportance,
    consequentialSlots,
    "consequential",
    (r) =>
      r.card.materialUpdate ||
      r.card.globalImportance >= 0.72 ||
      r.card.sourceCount >= 3,
  );

  // Diversity: underrepresented topics / publishers.
  const topicCounts = new Map<string, number>();
  const pubCounts = new Map<string, number>();
  for (const c of selected.values()) {
    for (const t of c.topics) topicCounts.set(t, (topicCounts.get(t) ?? 0) + 1);
    for (const p of c.publishers) pubCounts.set(p, (pubCounts.get(p) ?? 0) + 1);
  }
  const diversityRanked = [...rows].sort((a, b) => {
    const aScore =
      a.card.topics.reduce((s, t) => s + (topicCounts.get(t) ?? 0), 0) +
      a.card.publishers.reduce((s, p) => s + (pubCounts.get(p) ?? 0), 0);
    const bScore =
      b.card.topics.reduce((s, t) => s + (topicCounts.get(t) ?? 0), 0) +
      b.card.publishers.reduce((s, p) => s + (pubCounts.get(p) ?? 0), 0);
    return aScore - bScore || b.card.globalImportance - a.card.globalImportance;
  });
  take(diversityRanked, diversitySlots, "diversity");

  take(
    byImportance,
    personalSlots,
    "personal",
    (r) =>
      r.card.topics.some((t) => topCats.includes(t as (typeof topCats)[number])) ||
      r.card.discoveryScore >= 0.4,
  );

  // Fill remaining slots by importance until max (or corpus exhausted).
  take(byImportance, max - selected.size, "importance");

  if (selected.size < min && clusters.length >= min) {
    warnings.push(
      `CANDIDATE_UNDERFILL: sampled ${selected.size} < target min ${min} despite larger corpus — check sampler.`,
    );
  } else if (clusters.length < min) {
    warnings.push(
      `CORPUS_BELOW_TARGET: only ${clusters.length} clusters available (target ${min}–${max}). Lab runs on full available corpus without inventing cards.`,
    );
  }

  const cards = [...selected.values()].sort(
    (a, b) => b.globalImportance - a.globalImportance,
  );
  return { cards, warnings };
}

export function packetsByClusterId(
  dump: BriefingLabDump,
): Map<string, EvidencePacket> {
  const map = new Map<string, EvidencePacket>();
  for (const row of dump.evidencePackets ?? []) {
    if (!row.clusterId) continue;
    const parsed = EvidencePacketSchema.safeParse(row.packetJson ?? row);
    if (parsed.success) map.set(row.clusterId, parsed.data);
  }
  return map;
}

function evidenceTextCorpus(evidence: {
  snippet?: string;
  packet?: EvidencePacket | null;
  title?: string;
}): string {
  return [
    evidence.title ?? "",
    evidence.snippet ?? "",
    ...(evidence.packet?.supportingEvidence ?? []),
    ...(evidence.packet?.historicalContext ?? []),
    ...(evidence.packet?.conflictingEvidence ?? []),
    ...(evidence.packet?.excerpts ?? []).map((e) => e.text),
    ...(evidence.packet?.documents ?? []).map((d) => `${d.title} ${d.publisher}`),
    ...(evidence.packet?.statistics ?? []).map((s) => `${s.claim} ${s.value}`),
  ]
    .map((s) => s.toLowerCase())
    .join("\n");
}

function evidenceAllowlist(evidence: {
  snippet?: string;
  packet?: EvidencePacket | null;
  title?: string;
  publishers?: string[];
}): Set<string> {
  const ids = new Set<string>();
  for (const p of evidence.publishers ?? []) {
    if (p.trim()) ids.add(p.trim().toLowerCase());
  }
  const packet = evidence.packet;
  if (!packet) return ids;
  for (const d of packet.documents) {
    if (d.id) ids.add(d.id.toLowerCase());
    if (d.publisher) ids.add(d.publisher.toLowerCase());
    if (d.url) ids.add(d.url.toLowerCase());
  }
  return ids;
}

/**
 * Usable evidence for Lab publication grounding.
 * Publisher names and candidate-card summaries alone are NOT sufficient —
 * require packet documents, excerpts, supporting evidence, or statistics.
 */
export function hasUsableEvidence(evidence: {
  snippet?: string;
  packet?: EvidencePacket | null;
  publishers?: string[];
}): boolean {
  void evidence.snippet;
  void evidence.publishers;
  const packet = evidence.packet;
  if (!packet) return false;
  return (
    packet.documents.length > 0 ||
    packet.supportingEvidence.length > 0 ||
    packet.excerpts.length > 0 ||
    packet.statistics.length > 0
  );
}

/** True when facts or packet materials carry an event-date / contemporaneity signal. */
export function hasEventDatingSignal(
  story: Pick<LabStory, "facts" | "headline"> & Partial<Pick<LabStory, "body">>,
  evidence: { packet?: EvidencePacket | null; snippet?: string; title?: string },
): boolean {
  const blob = [
    story.body ?? "",
    story.facts,
    story.headline,
    evidence.title ?? "",
    evidence.snippet ?? "",
    ...(evidence.packet?.supportingEvidence ?? []),
    ...(evidence.packet?.excerpts ?? []).map((e) => e.text),
    ...(evidence.packet?.documents ?? []).map(
      (d) => `${d.title} ${d.publishedAt ?? ""} ${d.retrievedAt}`,
    ),
  ].join(" ");
  return (
    /\b(?:20\d{2}|19\d{2})\b/.test(blob) ||
    /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/i.test(
      blob,
    ) ||
    /\b(?:today|yesterday|this week|last week|overnight|earlier (?:today|this week)|on \d{1,2}\b)/i.test(
      blob,
    ) ||
    /\d{4}-\d{2}-\d{2}/.test(blob)
  );
}

/**
 * Structural plausibility check only — keyword/structure overlap with available
 * evidence text. This is NOT factual verification and must not be presented as such.
 */
export function structuralPlausibilityCheck(
  story: Pick<LabStory, "facts" | "headline">,
  evidence: {
    snippet?: string;
    packet?: EvidencePacket | null;
    title?: string;
  },
): { pass: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const facts = sanitizeReaderProse(story.facts, 2000);
  if (!facts || facts.length < 24) {
    reasons.push("FACTS_TOO_THIN");
  }
  if (!hasUsableEvidence(evidence)) {
    reasons.push("NO_EVIDENCE_FOR_PLAUSIBILITY");
    return { pass: false, reasons };
  }
  const corpus = evidenceTextCorpus(evidence);
  const tokens = facts
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 5)
    .slice(0, 24);
  const hits = tokens.filter((t) => corpus.includes(t)).length;
  if (tokens.length >= 6 && hits / tokens.length < 0.2) {
    reasons.push("LOW_EVIDENCE_OVERLAP");
  }
  return { pass: reasons.length === 0, reasons };
}

/**
 * Mask outlet / brand numerals that are not quantitative claims
 * (e.g. "France 24", "Channel 4", "BBC 2") before statistic extraction.
 */
export function maskNonStatisticNumerals(text: string): string {
  return text
    .replace(
      /\b(?:france|channel|bbc|tv|rtl|nrk|sky|arte)\s*[- ]?\d{1,2}\b/gi,
      " ",
    )
    .replace(/\b\d{1,2}\s*\/\s*7\b/gi, " ");
}

/** Extract numeric/statistic tokens for grounding checks. */
export function extractStatisticTokens(text: string): string[] {
  const masked = maskNonStatisticNumerals(text);
  // Percentages and thousands-separated figures.
  const found =
    masked.match(/\b\d{1,3}(?:,\d{3})+(?:\.\d+)?%?|\b\d+(?:\.\d+)?%/g) ?? [];
  // Plain numbers: require 3+ digits so "24" from "France 24" never qualifies.
  // Years (2024) and magnitudes (150, 1000) still match.
  const plain = masked.match(/\b\d{3,}(?:\.\d+)?\b/g) ?? [];
  return [...new Set([...found, ...plain].map((s) => s.toLowerCase()))];
}

export interface LabEvidenceEvaluation {
  evidenceStatus: LabEvidenceStatus;
  /** Publication gate — pass only when verified. */
  accuracyGate: "pass" | "fail";
  reasons: string[];
  plausibility: "pass" | "fail";
  plausibilityReasons: string[];
}

/**
 * Evidence grounding evaluation for Lab stories.
 * Distinguishes verified / unsupported / insufficient_evidence.
 * Publication requires verified — this is structural grounding, not human fact-check.
 */
export function evaluateLabStoryEvidence(
  story: Pick<
    LabStory,
    "facts" | "headline" | "sourcesUsed" | "factualClaims"
  > &
    Partial<Pick<LabStory, "body" | "researchEngine" | "holdReason" | "verificationLabels">>,
  evidence: {
    snippet?: string;
    packet?: EvidencePacket | null;
    title?: string;
    publishers?: string[];
  },
): LabEvidenceEvaluation {
  const reasons: string[] = [];
  // Lab V2: prefer journalistic body; V1 uses facts section.
  const proseSource =
    story.body && story.body.trim().length > 0 ? story.body : story.facts;
  const facts = sanitizeReaderProse(proseSource, 2000);
  const plausibility = structuralPlausibilityCheck(
    { ...story, facts: proseSource },
    evidence,
  );

  if (story.holdReason || story.verificationLabels?.held) {
    return {
      evidenceStatus: "held",
      accuracyGate: "fail",
      reasons: ["HELD", story.holdReason ?? "held"],
      plausibility: plausibility.pass ? "pass" : "fail",
      plausibilityReasons: plausibility.reasons,
    };
  }

  // Lab V2/V3 stacked labels: publication requires redefined verified.
  if (
    (story.researchEngine === "v2" || story.researchEngine === "v3") &&
    story.verificationLabels
  ) {
    const labels = story.verificationLabels;
    if (labels.verified) {
      return {
        evidenceStatus: "verified",
        accuracyGate: "pass",
        reasons: [],
        plausibility: plausibility.pass ? "pass" : "fail",
        plausibilityReasons: plausibility.reasons,
      };
    }
    if (labels.grounded) {
      return {
        evidenceStatus: "grounded",
        accuracyGate: "fail",
        reasons: ["V2_GROUNDED_NOT_VERIFIED"],
        plausibility: plausibility.pass ? "pass" : "fail",
        plausibilityReasons: plausibility.reasons,
      };
    }
  }

  if (!hasUsableEvidence(evidence)) {
    return {
      evidenceStatus: "insufficient_evidence",
      accuracyGate: "fail",
      reasons: ["INSUFFICIENT_EVIDENCE"],
      plausibility: plausibility.pass ? "pass" : "fail",
      plausibilityReasons: plausibility.reasons,
    };
  }

  if (!facts || facts.length < 24) {
    reasons.push("FACTS_TOO_THIN");
  }

  const allow = evidenceAllowlist(evidence);
  const corpus = evidenceTextCorpus(evidence);

  // Validate story-level source identifiers.
  const sources = story.sourcesUsed.map((s) => s.trim()).filter(Boolean);
  if (sources.length === 0) {
    reasons.push("MISSING_SOURCE_IDENTIFIERS");
  }
  for (const src of sources) {
    if (!allow.has(src.toLowerCase())) {
      reasons.push(`INVALID_SOURCE_ID:${src}`);
    }
  }

  // Evidence-linked factual claims — when present, each claim needs ≥1 valid source.
  const claims = story.factualClaims ?? [];
  if (claims.length === 0) {
    reasons.push("MISSING_EVIDENCE_LINKED_CLAIMS");
  }
  for (const claim of claims) {
    if (!claim.sourceIds.length) {
      reasons.push(`CLAIM_UNLINKED:${claim.text.slice(0, 48)}`);
      continue;
    }
    for (const sid of claim.sourceIds) {
      if (!allow.has(sid.toLowerCase())) {
        reasons.push(`CLAIM_INVALID_SOURCE:${sid}`);
      }
    }
  }

  // Invented statistics: numeric claims absent from evidence (even with vocab overlap).
  for (const stat of extractStatisticTokens(facts)) {
    if (!corpus.includes(stat.toLowerCase())) {
      reasons.push(`UNSUPPORTED_STATISTIC:${stat}`);
    }
  }

  // Publisher names / candidate summaries alone never count as dated evidence.
  if (!hasEventDatingSignal(story, evidence)) {
    reasons.push("MISSING_EVENT_DATING");
  }

  // If every source id is only a card publisher and the packet has no documents,
  // treat as insufficient grounding even when allowlist matched.
  const packetDocs = evidence.packet?.documents?.length ?? 0;
  if (packetDocs === 0 && sources.length > 0) {
    const publisherOnly = sources.every((src) =>
      (evidence.publishers ?? []).some((p) => p.toLowerCase() === src.toLowerCase()),
    );
    if (publisherOnly) {
      reasons.push("PUBLISHER_NAME_ONLY_EVIDENCE");
    }
  }

  const expertClaims =
    facts.match(
      /\b([A-Z][a-z]+(?:\s[A-Z][a-z]+){1,2}),?\s+(?:a |an |the )?(?:professor|analyst|economist|official|spokesperson)\b/g,
    ) ?? [];
  for (const claim of expertClaims) {
    const name = claim.split(",")[0]?.trim() ?? "";
    if (name && !corpus.includes(name.toLowerCase())) {
      reasons.push(`UNGROUNDED_EXPERT:${name}`);
    }
  }

  if (/as everyone knows|clearly the|without a doubt/i.test(facts)) {
    reasons.push("OVERCONFIDENT_UNSUPPORTED");
  }

  if (!plausibility.pass) {
    // Plausibility failure alone does not invent a verified state; it contributes
    // to unsupported when evidence exists.
    reasons.push(...plausibility.reasons.map((r) => `PLAUSIBILITY:${r}`));
  }

  const unsupported = reasons.length > 0;
  return {
    evidenceStatus: unsupported ? "unsupported" : "verified",
    accuracyGate: unsupported ? "fail" : "pass",
    reasons,
    plausibility: plausibility.pass ? "pass" : "fail",
    plausibilityReasons: plausibility.reasons,
  };
}

/**
 * @deprecated Use evaluateLabStoryEvidence. Kept as a thin wrapper name for
 * older call sites that expected a pass/fail gate.
 */
export function structuralAccuracyGate(
  story: Pick<LabStory, "facts" | "headline" | "sourcesUsed" | "factualClaims">,
  evidence: {
    snippet?: string;
    packet?: EvidencePacket | null;
    title?: string;
    publishers?: string[];
  },
): { pass: boolean; reasons: string[] } {
  const ev = evaluateLabStoryEvidence(story, evidence);
  return { pass: ev.accuracyGate === "pass", reasons: ev.reasons };
}

/** Apply evidence evaluation; only `verified` stories are publication-eligible. */
export function applyAccuracyGates(
  stories: LabStory[],
  cards: Map<string, LabCandidateCard>,
  packets: Map<string, EvidencePacket>,
): LabStory[] {
  return stories.map((s) => {
    const card = cards.get(s.id);
    const ev = evaluateLabStoryEvidence(s, {
      title: card?.title,
      snippet: card?.snippet,
      packet: packets.get(s.id),
      publishers: card?.publishers,
    });
    return {
      ...s,
      evidenceStatus: ev.evidenceStatus,
      accuracyGate: ev.accuracyGate,
      accuracyGateReasons: ev.reasons,
      plausibility: ev.plausibility,
      plausibilityReasons: ev.plausibilityReasons,
    };
  });
}

/** Derive corpus provenance for Lab experiment metadata. */
export function describeCorpusProvenance(
  dump: BriefingLabDump,
): LabCorpusProvenance {
  const synthetic = Boolean(dump._meta?.synthetic || dump.edition?.isFixture);
  const hasFull = exportHasFullCorpus(dump);
  const corpusKind = synthetic
    ? ("synthetic" as const)
    : hasFull
      ? ("live_db_at_export" as const)
      : ("edition_scoped_legacy" as const);
  const mayIncludePostEditionMaterial =
    dump._meta?.mayIncludePostEditionMaterial ??
    (corpusKind === "live_db_at_export" || corpusKind === "synthetic");
  const faithfulSameDayReplay =
    dump._meta?.faithfulSameDayReplay ?? false;
  return LabCorpusProvenanceSchema.parse({
    editionSnapshot: {
      editionId: dump.edition?.id,
      editionDate: dump.edition?.editionDate,
      version: dump.edition?.version,
      publishedClusterCount:
        dump._meta?.publishedClusterCount ?? dump.briefingIds?.length ?? 0,
    },
    corpusKind,
    corpusScope: dump._meta?.corpusScope ?? (hasFull ? "full_preselection" : "edition_only"),
    corpusClusterCount:
      dump._meta?.corpusClusterCount ??
      dump.corpus?.clusterCount ??
      dump.stories?.length ??
      0,
    exportCutoffAt: dump._meta?.exportedAt,
    mayIncludePostEditionMaterial,
    faithfulSameDayReplay,
    note:
      dump._meta?.note ??
      (corpusKind === "live_db_at_export"
        ? "Corpus is the live DB at export time — may include material after the edition snapshot. Not a faithful same-day replay."
        : corpusKind === "synthetic"
          ? "Synthetic labeled corpus for unpaid Lab tests."
          : "Legacy edition-scoped export without full pre-selection corpus."),
  });
}

/**
 * Heuristic edition-wide review (used in unpaid dry runs and as structural assist).
 * May remove weak / redundant / accuracy-failed stories.
 */
export function heuristicEditionReview(
  stories: LabStory[],
  prefs: Preferences,
): LabEditionReview {
  const removed: LabEditionReview["removed"] = [];
  const redundancyNotes: string[] = [];
  const balanceNotes: string[] = [];
  const coherenceNotes: string[] = [];
  const significanceNotes: string[] = [];

  const byTheme = new Map<string, LabStory[]>();
  for (const s of stories) {
    const key = (s.theme || s.groupId || "ungrouped").toLowerCase();
    const list = byTheme.get(key) ?? [];
    list.push(s);
    byTheme.set(key, list);
  }

  const drop = new Set<string>();
  for (const s of stories) {
    if (s.evidenceStatus !== "verified" || s.accuracyGate === "fail") {
      drop.add(s.id);
      removed.push({
        id: s.id,
        reason: `evidence_status:${s.evidenceStatus}:${s.accuracyGateReasons.join(",") || "fail"}`,
      });
      continue;
    }
    if (s.facts.length < 40 || /TODO|lorem ipsum/i.test(s.facts)) {
      drop.add(s.id);
      removed.push({ id: s.id, reason: "too_thin_for_briefing" });
      significanceNotes.push(`${s.id}: thin facts`);
    }
  }

  // Redundancy: same theme with near-duplicate headlines — keep highest rank.
  for (const [, group] of byTheme) {
    if (group.length < 2) continue;
    const sorted = [...group].sort((a, b) => a.rank - b.rank);
    for (let i = 1; i < sorted.length; i++) {
      const a = sorted[0]!;
      const b = sorted[i]!;
      const overlap = jaccardTokens(a.headline, b.headline);
      if (overlap >= 0.5 && !drop.has(b.id)) {
        drop.add(b.id);
        removed.push({
          id: b.id,
          reason: `redundant_with:${a.id}`,
        });
        redundancyNotes.push(
          `Dropped ${b.id} as redundant with ${a.id} (headline overlap ${overlap.toFixed(2)}).`,
        );
      }
    }
  }

  let kept = stories.filter((s) => !drop.has(s.id));

  // Prefer not to go below min unless corpus forces it; if above max, drop lowest significance.
  if (kept.length > LAB_BRIEFING_STORIES.max) {
    const trimmed = [...kept]
      .sort((a, b) => a.rank - b.rank)
      .slice(0, LAB_BRIEFING_STORIES.max);
    const keepSet = new Set(trimmed.map((s) => s.id));
    for (const s of kept) {
      if (!keepSet.has(s.id)) {
        drop.add(s.id);
        removed.push({ id: s.id, reason: "over_max_briefing_length" });
      }
    }
    kept = trimmed;
  }

  const topics = new Set(kept.flatMap((s) => [s.theme ?? ""].filter(Boolean)));
  if (kept.length >= 4 && topics.size < 2) {
    balanceNotes.push(
      "Slate concentrates on few themes — personalization/diversity may be weak.",
    );
  }
  const topCat = prefs.categories.sort((a, b) => b.weight - a.weight)[0]
    ?.category;
  if (topCat) {
    coherenceNotes.push(`Reader top interest: ${topCat}.`);
  }

  return LabEditionReviewSchema.parse({
    keptIds: kept.map((s) => s.id),
    removed,
    redundancyNotes,
    balanceNotes,
    coherenceNotes,
    significanceNotes,
    overallNote:
      removed.length === 0
        ? "All accuracy-passing stories retained."
        : `Removed ${removed.length} stor(ies) via edition review / accuracy gate.`,
  });
}

function jaccardTokens(a: string, b: string): number {
  const ta = new Set(
    a
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length > 2),
  );
  const tb = new Set(
    b
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length > 2),
  );
  if (ta.size === 0 || tb.size === 0) return 0;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter += 1;
  return inter / (ta.size + tb.size - inter);
}

/**
 * Heuristic Lab slate — unpaid stand-in that still exercises editorial authority
 * over selection/grouping/research objectives (not a copy of production selectBriefing).
 */
export function heuristicLabSlate(
  cards: LabCandidateCard[],
  prefs: Preferences,
): LabSlate {
  const n = Math.min(
    Math.max(prefs.briefingLength, LAB_BRIEFING_STORIES.min),
    LAB_BRIEFING_STORIES.max,
    cards.length,
  );
  const ranked = [...cards].sort((a, b) => {
    // Editorial blend: importance primary; material updates boost; production anchor is NOT auto-keep.
    const aScore =
      a.globalImportance * 0.7 +
      (a.materialUpdate ? 0.15 : 0) +
      Math.min(a.sourceCount, 5) * 0.03 +
      a.discoveryScore * 0.05;
    const bScore =
      b.globalImportance * 0.7 +
      (b.materialUpdate ? 0.15 : 0) +
      Math.min(b.sourceCount, 5) * 0.03 +
      b.discoveryScore * 0.05;
    return bScore - aScore;
  });

  const selected: LabSlateItem[] = [];
  const usedPubs = new Map<string, number>();
  const usedTopics = new Set<string>();

  for (const card of ranked) {
    if (selected.length >= n) break;
    const pubOk = card.publishers.every(
      (p) => (usedPubs.get(p) ?? 0) < Math.max(2, Math.ceil(n / 2)),
    );
    if (!pubOk && selected.length >= Math.ceil(n / 2)) continue;
    const topic = card.topics[0] ?? "general";
    const groupId = `theme_${topic}`;
    selected.push({
      id: card.id,
      rank: selected.length + 1,
      groupId,
      theme: topic,
      whySelected: card.materialUpdate
        ? "Material development with multi-source weight."
        : `High editorial significance (${card.globalImportance.toFixed(2)}) with ${card.sourceCount} source(s).`,
      personalVsGlobal: card.topics.some((t) =>
        prefs.categories.some((c) => c.category === t && c.weight >= 0.6),
      )
        ? "both"
        : "global",
      researchObjectives: [
        "development",
        "historical_context",
        "competing_perspectives",
        ...(card.globalImportance >= 0.8
          ? (["primary_source", "evidence_gaps"] as LabResearchObjective[])
          : (["evidence_gaps"] as LabResearchObjective[])),
      ],
    });
    for (const p of card.publishers) {
      usedPubs.set(p, (usedPubs.get(p) ?? 0) + 1);
    }
    usedTopics.add(topic);
  }

  const selectedIds = new Set(selected.map((s) => s.id));
  const deferred = ranked
    .filter((c) => !selectedIds.has(c.id))
    .slice(0, LAB_DEFERRED_NEAR_MISS_MAX)
    .map((c) => ({
      id: c.id,
      reason: "Outranked on significance/diversity for this edition.",
    }));

  const groupMap = new Map<string, { id: string; label: string; memberIds: string[] }>();
  for (const s of selected) {
    const id = s.groupId ?? "general";
    const g = groupMap.get(id) ?? {
      id,
      label: s.theme ?? id,
      memberIds: [],
    };
    g.memberIds.push(s.id);
    groupMap.set(id, g);
  }

  return LabSlateSchema.parse({
    selected,
    deferred,
    groups: [...groupMap.values()],
    omissionsNote:
      "Heuristic Lab editor prioritized significance, material updates, and publisher diversity — not production briefing membership.",
  });
}

/**
 * Lab heuristic synthesis — coherent layered prose from card + packet.
 * Intentionally does NOT call synthesizeBriefingFromPacket / liftBriefingFromPacket.
 */
export function heuristicLabSynthesize(input: {
  card: LabCandidateCard;
  slateItem: LabSlateItem;
  packet?: EvidencePacket | null;
}): LabStory {
  const { card, slateItem, packet } = input;
  const support = packet?.supportingEvidence?.[0]
    ? sanitizeReaderProse(stripPublisherPrefix(packet.supportingEvidence[0]), 360)
    : "";
  const conflict = packet?.conflictingEvidence?.[0]
    ? sanitizeReaderProse(stripPublisherPrefix(packet.conflictingEvidence[0]), 280)
    : "";
  const history = packet?.historicalContext?.[0]
    ? sanitizeReaderProse(stripPublisherPrefix(packet.historicalContext[0]), 280)
    : "";
  const unresolved = packet?.unresolvedQuestions?.[0]
    ? sanitizeReaderProse(packet.unresolvedQuestions[0], 200)
    : "";

  const factsParts = [
    sanitizeReaderProse(card.snippet || card.title, 360),
    support,
  ].filter(Boolean);
  const facts = factsParts.join(" ") || sanitizeReaderProse(card.title, 200);

  const interpretation = [
    history
      ? `Context: ${history}`
      : `This matters because it affects ${card.topics[0] ?? "the broader beat"} at material scale (importance ${card.globalImportance.toFixed(2)}).`,
    slateItem.whySelected,
  ]
    .filter(Boolean)
    .join(" ");

  const uncertainty = [
    conflict ? `Competing view: ${conflict}` : "",
    unresolved ? `Open: ${unresolved}` : "",
    !packet || packet.sufficiency === "insufficient"
      ? "Evidence packet is thin or missing — treat details as provisional."
      : "",
  ]
    .filter(Boolean)
    .join(" ");

  const implications = conflict
    ? `Watch how the disagreement resolves; inference: near-term coverage will hinge on corroboration beyond ${card.publishers[0] ?? "the lead outlet"}.`
    : `Watch next reporting for confirmation, scope, and second-order effects in ${card.topics[0] ?? "this domain"}.`;

  const headline = sanitizeReaderProse(card.title, 120);

  const citations = citationsFromPacket(packet);
  const sourcesUsed = [
    ...citations.map((c) => c.label),
    ...card.publishers,
    ...(packet?.documents ?? []).map((d) => d.id).filter(Boolean),
  ]
    .filter(Boolean)
    .slice(0, 8) as string[];

  const primarySource =
    packet?.documents[0]?.id ||
    packet?.documents[0]?.publisher ||
    card.publishers[0] ||
    sourcesUsed[0] ||
    "";
  const factualClaims = facts
    ? [
        {
          text: facts.slice(0, 280),
          sourceIds: primarySource ? [primarySource] : [],
        },
      ]
    : [];

  // Prefer dated facts when the packet carries a retrieval timestamp.
  const datedFacts =
    packet?.documents[0]?.retrievedAt && !/\b20\d{2}\b/.test(facts)
      ? `${facts} (reporting current as of ${packet.documents[0].retrievedAt.slice(0, 10)}.)`
      : facts;

  return LabStorySchema.parse({
    id: card.id,
    rank: slateItem.rank,
    headline,
    facts: sanitizeReaderProse(datedFacts, 800),
    interpretation: sanitizeReaderProse(interpretation, 480),
    uncertainty: sanitizeReaderProse(uncertainty || "Uncertainty not fully resolved from available evidence.", 360),
    implications: sanitizeReaderProse(implications, 360),
    theme: slateItem.theme,
    groupId: slateItem.groupId,
    whyIncluded: slateItem.whySelected,
    sourcesUsed,
    factualClaims,
    citations,
    packetId: packet?.packetId,
  });
}

export function compareLabToProduction(
  productionBriefingIds: string[],
  labBriefingIds: string[],
): LabCompareReport {
  const prod = new Set(productionBriefingIds);
  const lab = new Set(labBriefingIds);
  const sharedIds = [...lab].filter((id) => prod.has(id));
  const labOnlyIds = [...lab].filter((id) => !prod.has(id));
  const productionOnlyIds = [...prod].filter((id) => !lab.has(id));
  return LabCompareReportSchema.parse({
    productionBriefingIds,
    labBriefingIds,
    sharedIds,
    labOnlyIds,
    productionOnlyIds,
    sharedCount: sharedIds.length,
    labCount: labBriefingIds.length,
    productionCount: productionBriefingIds.length,
  });
}

function looksLikeDocId(s: string): boolean {
  return /^doc[_-]/i.test(s) || /^pkt_/i.test(s) || /^[a-f0-9]{8,}$/i.test(s);
}

/** Normalize claim text for set comparison (ignore length/formatting churn). */
export function normalizeLabClaimText(text: string): string {
  return sanitizeReaderProse(text, 400)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Evidence-linked factual claims only — publisher-only lines do not count. */
export function groundedFactKeys(story: LabStory): Set<string> {
  const keys = new Set<string>();
  for (const claim of story.factualClaims ?? []) {
    if (!claim.sourceIds?.length) continue;
    const norm = normalizeLabClaimText(claim.text);
    if (norm.length < 24) continue;
    keys.add(norm);
  }
  return keys;
}

const OBJECTIVE_ANSWER_HINTS: Record<string, RegExp> = {
  development:
    /\b(?:announced|confirmed|signed|ruled|voted|filed|said|according to|on \d{1,2}|20\d{2})\b/i,
  historical_context:
    /\b(?:previously|earlier|prior|histor(?:y|ical)|precedent|in 20\d{2}|last (?:year|decade))\b/i,
  competing_perspectives:
    /\b(?:however|critics|dissent|alternative|competing|dispute|rebut|deny|whereas)\b/i,
  evidence_gaps:
    /\b(?:remains unclear|still unknown|unresolved|evidence gap|cannot (?:yet )?confirm|insufficient)\b/i,
  primary_source:
    /\b(?:official|filing|order|statute|press release|primary|agency|court|commission)\b/i,
};

/**
 * Count research objectives that treatment appears to answer with grounded claims
 * more clearly than baseline. Heuristic proxy only.
 */
export function countAnsweredResearchObjectives(
  baseline: LabStory,
  treatment: LabStory,
  objectives: string[],
): number {
  let answered = 0;
  const bGrounded = [...groundedFactKeys(treatment)];
  const aText = `${baseline.facts} ${baseline.interpretation} ${baseline.uncertainty}`;
  const bText = `${treatment.facts} ${treatment.interpretation} ${treatment.uncertainty}`;
  for (const obj of objectives) {
    const hint = OBJECTIVE_ANSWER_HINTS[obj];
    if (!hint) continue;
    const bHas = hint.test(bText) && bGrounded.length > 0;
    const aHas = hint.test(aText) && groundedFactKeys(baseline).size > 0;
    if (obj === "evidence_gaps") {
      const aGaps = (aText.match(/\b(?:unclear|unresolved|unknown|open)\b/gi) ?? [])
        .length;
      const bGaps = (bText.match(/\b(?:unclear|unresolved|unknown|open)\b/gi) ?? [])
        .length;
      if (bGrounded.length > groundedFactKeys(baseline).size && bGaps <= aGaps) {
        answered += 1;
      }
      continue;
    }
    if (bHas && !aHas) answered += 1;
  }
  return answered;
}

function scoreReadabilityProxy(story: LabStory): number {
  let score = 3;
  if (story.citations.some((c) => c.url.startsWith("http"))) score += 1;
  if (story.sourcesUsed.some(looksLikeDocId) && story.citations.length === 0) {
    score -= 2;
  }
  if (/importance \d\.\d{2}|stratum|packetId|evidenceStatus/i.test(
    `${story.facts} ${story.interpretation}`,
  )) {
    score -= 2;
  }
  return Math.min(5, Math.max(1, score));
}

function scoreSourceQualityProxy(story: LabStory): number {
  let score = 2;
  const grounded = [...(story.factualClaims ?? [])].filter(
    (c) => c.sourceIds.length > 0 && normalizeLabClaimText(c.text).length >= 24,
  );
  if (grounded.length >= 1) score += 1;
  if (grounded.length >= 3) score += 1;
  const labels = [
    ...story.citations.map((c) => c.label),
    ...story.sourcesUsed,
  ].join(" ");
  if (/reuters|ap\b|bloomberg|ft\b|wsj|bbc|official|gov\b|sec\.gov/i.test(labels)) {
    score += 1;
  }
  return Math.min(5, Math.max(1, score));
}

/**
 * Compare Experiment A (baseline) vs Experiment B (treatment) story-by-story.
 *
 * Heuristic proxy only: scores newly established evidence-linked facts and
 * answered research objectives. Longer prose, changed packetIds, and extra
 * citations alone do NOT improve scores. Substantive judgment is reserved for
 * LLM or human editorial review.
 */
export function compareLabExperiments(
  baseline: {
    publishedStories: Array<LabStory | Record<string, unknown>>;
    _meta: { experiment: LabExperiment; costs?: LabCostReport };
  },
  treatment: {
    publishedStories: Array<LabStory | Record<string, unknown>>;
    _meta: { experiment: LabExperiment; costs?: LabCostReport };
  },
  opts?: {
    researchObjectivesByStoryId?: Record<string, string[]>;
  },
): LabExperimentCompare {
  // Normalize so older Exp A artifacts missing citations/factualClaims/etc. work.
  const aMap = new Map(
    baseline.publishedStories.map((s) => {
      const n = normalizeLabStory(s);
      return [n.id, n] as const;
    }),
  );
  const bMap = new Map(
    treatment.publishedStories.map((s) => {
      const n = normalizeLabStory(s);
      return [n.id, n] as const;
    }),
  );
  const sharedStoryIds = [...aMap.keys()].filter((id) => bMap.has(id));
  const baselineOnlyIds = [...aMap.keys()].filter((id) => !bMap.has(id));
  const treatmentOnlyIds = [...bMap.keys()].filter((id) => !aMap.has(id));

  const stories: LabStoryCompare[] = sharedStoryIds.map((id) => {
    const a = aMap.get(id)!;
    const b = bMap.get(id)!;
    const aKeys = groundedFactKeys(a);
    const bKeys = groundedFactKeys(b);
    let newlyEstablishedFacts = 0;
    for (const key of bKeys) {
      if (!aKeys.has(key)) newlyEstablishedFacts += 1;
    }
    const objectives =
      opts?.researchObjectivesByStoryId?.[id] ??
      ([
        "development",
        "historical_context",
        "competing_perspectives",
        "evidence_gaps",
      ] as string[]);
    const answeredResearchQuestions = countAnsweredResearchObjectives(
      a,
      b,
      objectives,
    );
    const answeredQuestionsDelta = answeredResearchQuestions;

    const infoGain = Math.min(
      5,
      Math.max(
        1,
        1 +
          Math.min(2, newlyEstablishedFacts) +
          Math.min(2, answeredResearchQuestions),
      ),
    );
    const researchDepth = Math.min(
      5,
      Math.max(
        1,
        1 +
          Math.min(2, answeredResearchQuestions) +
          (newlyEstablishedFacts > 0 ? 1 : 0) +
          (b.evidenceStatus === "verified" && a.evidenceStatus !== "verified"
            ? 1
            : 0),
      ),
    );
    const bHasDating = /\b(?:20\d{2}|yesterday|today|this week)\b/i.test(b.facts);
    const aHasDating = /\b(?:20\d{2}|yesterday|today|this week)\b/i.test(a.facts);
    const freshness =
      newlyEstablishedFacts > 0 && bHasDating && !aHasDating
        ? 4
        : newlyEstablishedFacts > 0
          ? 3
          : 2;

    const notes: string[] = [
      "scoringMethod=heuristic_proxy",
      "substantiveJudgment=reserved_for_llm_or_human",
    ];
    if (newlyEstablishedFacts > 0) {
      notes.push(`newly_established_grounded_facts=${newlyEstablishedFacts}`);
    }
    if (answeredResearchQuestions > 0) {
      notes.push(`answered_research_objectives=${answeredResearchQuestions}`);
    }
    if (b.facts.length > a.facts.length * 1.25 && newlyEstablishedFacts === 0) {
      notes.push("longer_prose_ignored_without_new_grounded_facts");
    }
    if (b.packetId && b.packetId !== a.packetId && newlyEstablishedFacts === 0) {
      notes.push("packet_id_change_ignored_without_new_grounded_facts");
    }
    const aCitations = a.citations ?? [];
    const bCitations = b.citations ?? [];
    if (bCitations.length > aCitations.length && newlyEstablishedFacts === 0) {
      notes.push("additional_citations_ignored_without_new_grounded_facts");
    }
    if (infoGain <= 2) notes.push("little substantive information gain (proxy)");

    return LabStoryCompareSchema.parse({
      id,
      headlineA: a.headline,
      headlineB: b.headline,
      scoringMethod: "heuristic_proxy",
      newlyEstablishedFacts,
      answeredResearchQuestions,
      informationGain: infoGain,
      researchDepth,
      sourceQuality: scoreSourceQualityProxy(b),
      freshness,
      readability: scoreReadabilityProxy(b),
      answeredQuestionsDelta,
      notes,
    });
  });

  const avg = (key: keyof LabStoryCompare) =>
    stories.length === 0
      ? 0
      : Number(
          (
            stories.reduce((s, row) => s + Number(row[key] ?? 0), 0) /
            stories.length
          ).toFixed(2),
        );

  return LabExperimentCompareSchema.parse({
    baselineExperiment: baseline._meta.experiment,
    treatmentExperiment: treatment._meta.experiment,
    sharedStoryIds,
    baselineOnlyIds,
    treatmentOnlyIds,
    stories,
    averages: {
      informationGain: avg("informationGain"),
      researchDepth: avg("researchDepth"),
      sourceQuality: avg("sourceQuality"),
      freshness: avg("freshness"),
      readability: avg("readability"),
    },
    costs: {
      baseline: baseline._meta.costs
        ? LabCostReportSchema.parse(baseline._meta.costs)
        : emptyLabCostReport(),
      treatment: treatment._meta.costs
        ? LabCostReportSchema.parse(treatment._meta.costs)
        : emptyLabCostReport(),
    },
    scoringMethod: "heuristic_proxy",
    substantiveJudgment: "reserved_for_llm_or_human",
    overallNote:
      stories.length === 0
        ? "No shared published stories to compare."
        : `Compared ${stories.length} shared stories using a heuristic proxy over newly established evidence-linked facts and answered research objectives. Longer prose, packet-id changes, and citation counts alone do not raise scores. Substantive research-quality judgment is reserved for LLM or human editorial review.`,
  });
}

/** Build reader-facing citations from an evidence packet. */
export function citationsFromPacket(
  packet?: EvidencePacket | null,
): LabCitation[] {
  if (!packet) return [];
  const out: LabCitation[] = [];
  const seen = new Set<string>();
  for (const d of packet.documents) {
    const label = (d.publisher || d.title || "Source").trim();
    const url = (d.url ?? "").trim();
    const key = `${label}|${url}`;
    if (!label || seen.has(key)) continue;
    seen.add(key);
    out.push({ label, url });
  }
  return out.slice(0, 8);
}

export function structuralRubricForStory(
  story: LabStory,
  opts: { inProduction?: boolean } = {},
): LabRubricScores {
  const accuracy =
    story.evidenceStatus === "verified"
      ? 4
      : story.evidenceStatus === "grounded"
        ? 3
        : story.evidenceStatus === "insufficient_evidence" ||
            story.evidenceStatus === "held"
          ? 2
          : 1;
  const bodyLen = story.body?.length ?? 0;
  const depth =
    (story.interpretation.length > 80 || bodyLen > 200 ? 1 : 0) +
    (story.uncertainty.length > 40 || (story.uncertaintyNotes?.length ?? 0) > 0
      ? 1
      : 0) +
    (story.implications.length > 40 || bodyLen > 400 ? 1 : 0) +
    (story.facts.length > 120 || bodyLen > 120 ? 1 : 0);
  const infoGain =
    story.packetId ||
    story.uncertainty.length > 20 ||
    story.interpretation.length > 100 ||
    bodyLen > 160
      ? 4
      : 2;
  const proseForRead = story.body?.trim() || story.facts;
  return LabRubricScoresSchema.parse({
    significance: Math.min(5, Math.max(2, 6 - story.rank)),
    accuracy,
    depth: Math.min(5, Math.max(1, depth + 1)),
    informationGain: infoGain,
    readability: /[<>|]{2}|&\w+;/.test(proseForRead) ? 2 : 4,
    personalization: opts.inProduction ? 3 : 3,
    notes: story.accuracyGateReasons.join("; "),
    judge: "structural",
  });
}

/** Human-readable Markdown briefing for founder reading-experience review. */
export function renderLabBriefingMarkdown(input: {
  editionDate?: string;
  experiment: LabExperiment;
  stories: LabStory[];
  editionReview: LabEditionReview;
  compare: LabCompareReport;
  omissionsNote?: string;
  experimentCompare?: LabExperimentCompare;
}): string {
  const date = input.editionDate ?? "unknown date";
  const lines: string[] = [
    `# Briefing Lab — ${date}`,
    "",
    `Experiment: **${input.experiment}** · Stories: **${input.stories.length}** · Shared with production: **${input.compare.sharedCount}/${input.compare.productionCount}**`,
    "",
  ];

  if (input.editionReview.overallNote) {
    lines.push(`_Editorial review: ${input.editionReview.overallNote}_`, "");
  }

  let i = 1;
  for (const s of input.stories) {
    lines.push(`## ${i}. ${s.headline}`);
    if (s.theme) lines.push(`*Theme: ${s.theme}*`);
    lines.push("");
    // Lab V2: natural journalistic body — no forced four-section headings.
    if (s.body && s.body.trim().length > 0) {
      lines.push(s.body.trim());
      lines.push("");
      if (s.uncertaintyNotes?.length) {
        lines.push(`_Open questions: ${s.uncertaintyNotes.join("; ")}_`);
        lines.push("");
      }
    } else {
      lines.push("**Facts**");
      lines.push(s.facts);
      lines.push("");
      lines.push("**Interpretation**");
      lines.push(s.interpretation);
      lines.push("");
      if (s.uncertainty) {
        lines.push("**Uncertainty**");
        lines.push(s.uncertainty);
        lines.push("");
      }
      lines.push("**Implications**");
      lines.push(s.implications);
      lines.push("");
    }
    const citationLines =
      s.citations.length > 0
        ? s.citations.map((c) =>
            c.url ? `- [${c.label}](${c.url})` : `- ${c.label}`,
          )
        : s.sourcesUsed
            .filter((src) => !looksLikeDocId(src))
            .map((src) => `- ${src}`);
    if (citationLines.length) {
      lines.push("**Sources**");
      lines.push(...citationLines);
      lines.push("");
    }
    i += 1;
  }

  if (input.compare.labOnlyIds.length || input.compare.productionOnlyIds.length) {
    lines.push("---", "", "## Comparison vs production Briefing", "");
    if (input.compare.labOnlyIds.length) {
      lines.push(`- Lab-only: ${input.compare.labOnlyIds.join(", ")}`);
    }
    if (input.compare.productionOnlyIds.length) {
      lines.push(
        `- Production-only: ${input.compare.productionOnlyIds.join(", ")}`,
      );
    }
    lines.push("");
  }

  if (input.editionReview.removed.length) {
    lines.push("## Removed in edition review", "");
    for (const r of input.editionReview.removed) {
      lines.push(`- ${r.id}: ${r.reason}`);
    }
    lines.push("");
  }

  if (input.omissionsNote) {
    lines.push(`_Slate note: ${input.omissionsNote}_`, "");
  }

  if (input.experimentCompare) {
    const cmp = input.experimentCompare;
    lines.push("---", "", "## Experiment A vs B (research quality)", "");
    lines.push(
      `_Scoring: **${cmp.scoringMethod}** — substantive judgment **${cmp.substantiveJudgment}.**_`,
      "",
    );
    lines.push(cmp.overallNote, "");
    lines.push(
      `| Metric (proxy) | Avg |`,
      `| --- | ---: |`,
      `| Information gain | ${cmp.averages.informationGain} |`,
      `| Research depth | ${cmp.averages.researchDepth} |`,
      `| Source quality | ${cmp.averages.sourceQuality} |`,
      `| Freshness | ${cmp.averages.freshness} |`,
      `| Readability | ${cmp.averages.readability} |`,
      "",
    );
    if (cmp.costs.baseline || cmp.costs.treatment) {
      lines.push(
        `Costs — A inference $${cmp.costs.baseline?.inference.actualUsd ?? "?"} / search $${cmp.costs.baseline?.search.actualUsd ?? "?"} · B inference $${cmp.costs.treatment?.inference.actualUsd ?? "?"} / search $${cmp.costs.treatment?.search.actualUsd ?? "?"}`,
        "",
      );
    }
  }

  return lines.join("\n");
}

export function parseLabPrefs(dump: BriefingLabDump): Preferences {
  return PreferencesSchema.parse(dump.prefs ?? {});
}

/** Build a synthetic large corpus dump for offline Lab tests (labeled). */
export function buildSyntheticLabCorpusDump(opts: {
  clusterCount?: number;
  briefingCount?: number;
}): BriefingLabDump {
  const n = opts.clusterCount ?? 120;
  const briefingCount = opts.briefingCount ?? 8;
  const topics = [
    "world",
    "politics",
    "business",
    "technology",
    "science",
    "climate",
    "health",
    "security",
  ];
  const pubs = [
    "Reuters",
    "AP",
    "BBC",
    "FT",
    "WSJ",
    "Guardian",
    "Al Jazeera",
    "NPR",
  ];
  const clusters = Array.from({ length: n }, (_, i) => {
    const topic = topics[i % topics.length]!;
    const publisher = pubs[i % pubs.length]!;
    const id = `syn_cluster_${String(i + 1).padStart(3, "0")}`;
    const importance = 0.95 - (i / n) * 0.7;
    return {
      id,
      title: `${topic} development ${i + 1}: institutions weigh response`,
      topics: [topic],
      globalImportance: Number(importance.toFixed(3)),
      discoveryScore: 0.2 + (i % 5) * 0.1,
      summary: `Authorities and markets tracked a ${topic} development numbered ${i + 1}, with ${publisher} reporting early details and open questions on scope.`,
      sourceCount: 1 + (i % 4),
      publishers: [publisher, pubs[(i + 3) % pubs.length]!].slice(
        0,
        1 + (i % 2),
      ),
      previouslyReported: i % 11 === 0,
      materialUpdate: i % 7 === 0,
      inPublishedEdition: i < briefingCount,
      representative: {
        title: `${topic} development ${i + 1}`,
        snippet: `Early reporting describes a ${topic} shift involving policy and market actors; corroboration remains incomplete.`,
        url: `https://example.test/${id}`,
        publisher,
      },
    };
  });

  const briefingIds = clusters.slice(0, briefingCount).map((c) => c.id);
  return {
    _meta: {
      synthetic: true,
      corpusScope: "full_preselection",
      corpusKind: "synthetic",
      mayIncludePostEditionMaterial: false,
      faithfulSameDayReplay: false,
      exportedAt: "2026-12-04T12:00:00.000Z",
      editionCutoffAt: "2026-12-04",
      corpusClusterCount: n,
      publishedClusterCount: briefingCount,
      note: "Synthetic labeled corpus for unpaid Lab tests — not a live edition replay.",
    },
    edition: {
      id: "syn_edition",
      editionDate: "2026-12-04",
      version: 1,
      isFixture: true,
    },
    prefs: {
      briefingLength: 8,
      depth: "standard",
      categories: [
        { category: "technology", weight: 0.8 },
        { category: "business", weight: 0.7 },
        { category: "world", weight: 0.6 },
      ],
    },
    briefingIds,
    stories: clusters.filter((c) => briefingIds.includes(c.id)),
    corpus: {
      clusterCount: n,
      articleCount: n,
      clusters,
    },
    evidencePackets: clusters.slice(0, 20).map((c) => ({
      packetId: `pkt_${c.id}`,
      clusterId: c.id,
      eventId: `evt_${c.id}`,
      sufficiency: "partial",
      coverageLabel: "partial_research",
      packetJson: EvidencePacketSchema.parse({
        packetId: `pkt_${c.id}`,
        eventId: `evt_${c.id}`,
        createdAt: "2026-12-04T12:00:00.000Z",
        sufficiency: "partial",
        coverageLabel: "partial_research",
        supportingEvidence: [
          `${c.title} — officials confirmed the core timeline while declining to quantify second-order effects.`,
        ],
        conflictingEvidence: [
          `Critics argue the ${c.topics[0]} framing overstates near-term impact.`,
        ],
        historicalContext: [
          `Similar ${c.topics[0]} episodes in prior cycles produced uneven follow-through.`,
        ],
        unresolvedQuestions: [
          "What measurable indicator will confirm the reported shift?",
        ],
        documents: [
          {
            id: `doc_${c.id}`,
            url: c.representative?.url ?? `https://example.test/${c.id}`,
            title: c.title,
            publisher: c.publishers[0] ?? "Reuters",
            retrievedAt: "2026-12-04T12:00:00.000Z",
            sourceClass: "secondary",
            independenceGroup: c.publishers[0] ?? "reuters",
          },
        ],
        excerpts: [
          {
            id: `ex_${c.id}`,
            text: c.summary,
            sourceDocumentId: `doc_${c.id}`,
            retrievedAt: "2026-12-04T12:00:00.000Z",
          },
        ],
      }),
    })),
  };
}

/** Re-export StoryAnalysis type touchpoint for Lab adapters. */
export type { StoryAnalysis };
