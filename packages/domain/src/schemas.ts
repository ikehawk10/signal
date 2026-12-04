import { z } from "zod";

export const EpistemicLabelSchema = z.enum([
  "fact",
  "claim",
  "interpretation",
  "opinion",
  "speculation",
  "prediction",
  "forecast",
  "unknown",
]);
export type EpistemicLabel = z.infer<typeof EpistemicLabelSchema>;

export const EditorialLeanSchema = z.enum([
  "left",
  "center_left",
  "center",
  "center_right",
  "right",
  "unknown",
]);
export type EditorialLean = z.infer<typeof EditorialLeanSchema>;

export const FramingToneSchema = z.enum([
  "neutral",
  "alarmist",
  "optimistic",
  "adversarial",
  "sympathetic",
  "unknown",
]);
export type FramingTone = z.infer<typeof FramingToneSchema>;

export const CoverageModeSchema = z.enum(["headline", "excerpt", "full"]);
export type CoverageMode = z.infer<typeof CoverageModeSchema>;

export const RelationKindSchema = z.enum([
  "duplicate",
  "corroboration",
  "syndicate",
  "related",
  "new_development",
]);
export type RelationKind = z.infer<typeof RelationKindSchema>;

export const AnalysisStageNameSchema = z.enum([
  "evidence",
  "events",
  "comparison",
  "significance",
  "framing",
  "implications",
  "narrative_continuity",
  "summary",
  "verification",
  "editorial_review",
]);
export type AnalysisStageName = z.infer<typeof AnalysisStageNameSchema>;

export const CitationSchema = z.object({
  articleId: z.string().min(1),
  url: z.string().url(),
  publisher: z.string().min(1),
  quoteSpan: z.string().optional(),
  title: z.string().optional(),
});
export type Citation = z.infer<typeof CitationSchema>;

export const EpistemicClaimSchema = z.object({
  id: z.string().min(1),
  text: z.string().min(1),
  label: EpistemicLabelSchema,
  citations: z.array(CitationSchema).default([]),
  uncertaintyNote: z.string().optional(),
  supported: z.boolean().optional(),
  contradictedBy: z.array(z.string()).default([]),
});
export type EpistemicClaim = z.infer<typeof EpistemicClaimSchema>;

export const FramingAnalysisSchema = z.object({
  tone: FramingToneSchema.default("unknown"),
  emotionalLanguage: z.array(z.string()).default([]),
  selectiveEmphasis: z.array(z.string()).default([]),
  coverageDifferences: z
    .array(
      z.object({
        publisher: z.string(),
        emphasis: z.string(),
      }),
    )
    .default([]),
  summary: z.string().default(""),
  confidence: z.enum(["low", "medium", "high", "unknown"]).default("unknown"),
  evidence: z.array(z.string()).default([]),
});
export type FramingAnalysis = z.infer<typeof FramingAnalysisSchema>;

export const SourceLeanIndicatorSchema = z.object({
  publisher: z.string(),
  lean: EditorialLeanSchema.default("unknown"),
  reliabilityNote: z
    .string()
    .default("Political lean is not a proxy for factual reliability."),
  evidence: z.array(z.string()).default([]),
  documented: z.boolean().default(false),
});
export type SourceLeanIndicator = z.infer<typeof SourceLeanIndicatorSchema>;

export const RankingDimensionSchema = z.object({
  key: z.enum([
    "global_consequence",
    "human_impact",
    "economic_consequence",
    "long_term_relevance",
    "personal_relevance",
    "novelty",
    "corroboration",
    "evidence_quality",
    "information_completeness",
    "actionability",
    "worldview_expansion",
    "urgency",
    "prior_knowledge",
    /** Additive Phase 4 dimensions (Agent 3). */
    "geographic_importance",
    "policy_implications",
    "material_change",
  ]),
  score: z.number().min(0).max(1),
  note: z.string(),
});
export type RankingDimension = z.infer<typeof RankingDimensionSchema>;

/** Global vs personal placement — not every story is “Relevant to you”. */
export const RelevancePlacementSchema = z.enum([
  "globally_important",
  "personally_relevant",
  "both",
  "worth_discovering",
  "none",
]);
export type RelevancePlacement = z.infer<typeof RelevancePlacementSchema>;

export const RankingExplanationSchema = z.object({
  whyIncluded: z.string(),
  dimensions: z.array(RankingDimensionSchema).default([]),
  filterBubbleGuard: z.string().optional(),
  precisionNote: z
    .string()
    .default(
      "Scores are ordinal aids, not precise measurements of importance.",
    ),
  /** Additive Phase 4 — distinguishes global vs personal labels. */
  relevancePlacement: RelevancePlacementSchema.optional(),
  relevancePlacementNote: z.string().optional(),
});
export type RankingExplanation = z.infer<typeof RankingExplanationSchema>;

export const EvidenceIntegritySchema = z.object({
  groundedClaimCount: z.number().int().nonnegative(),
  unsupportedClaimCount: z.number().int().nonnegative(),
  contradictionNotes: z.array(z.string()).default([]),
  independenceNotes: z.array(z.string()).default([]),
  coverageMode: CoverageModeSchema.default("excerpt"),
  unverifiedPassages: z.array(z.string()).default([]),
  /** Additive Phase 3 trust copy — citation≠correctness, untrusted content, coverage honesty. */
  trustNotes: z.array(z.string()).default([]),
});
export type EvidenceIntegrity = z.infer<typeof EvidenceIntegritySchema>;

export const AnalysisStageResultSchema = z.object({
  stage: AnalysisStageNameSchema,
  status: z.enum(["ok", "skipped", "degraded", "failed"]).default("ok"),
  summary: z.string().default(""),
  latencyMs: z.number().nonnegative().optional(),
  /** How this stage was produced — checklist items are not separate model calls. */
  execution: z
    .enum(["single_pass_checklist", "separate_call"])
    .default("single_pass_checklist"),
});
export type AnalysisStageResult = z.infer<typeof AnalysisStageResultSchema>;

/** Credible reasons a development belongs on Horizon (not Briefing urgency). */
export const HorizonEligibilityKindSchema = z.enum([
  "structural_change",
  "technological_development",
  "economic_shift",
  "geopolitical_realignment",
  "scientific_breakthrough",
  "expert_forecast",
  "policy_change",
  "persistent_pattern",
  "ineligible_isolated_event",
]);
export type HorizonEligibilityKind = z.infer<typeof HorizonEligibilityKindSchema>;

/**
 * Forecast / scenario contract — expert lines require source attribution.
 * Avoid arbitrary numeric probabilities; use qualitative confidence only.
 */
export const AttributedForecastSchema = z.object({
  id: z.string(),
  text: z.string(),
  kind: z
    .enum(["expert", "signal_scenario", "observed_trend"])
    .default("signal_scenario"),
  attribution: z
    .enum(["expert", "signal_analysis", "unattributed"])
    .default("unattributed"),
  /** Expert/org name only when present in provided sources — never invented. */
  attributedTo: z.string().optional(),
  sourceUrl: z.string().url().optional(),
  publisher: z.string().optional(),
  timeHorizon: z.string().default("unspecified"),
  assumptions: z.array(z.string()).default([]),
  evidenceFor: z.array(z.string()).default([]),
  evidenceAgainst: z.array(z.string()).default([]),
  confidence: z.enum(["low", "medium", "high", "unknown"]).default("unknown"),
  monitoringIndicators: z.array(z.string()).default([]),
  invalidationConditions: z.array(z.string()).default([]),
  status: z
    .enum(["open", "revisited", "confirmed", "falsified", "expired"])
    .default("open"),
  horizon: z.string().default("near-term"),
});
export type AttributedForecast = z.infer<typeof AttributedForecastSchema>;

export const HorizonLifecycleSchema = z.enum([
  "emerging",
  "strengthening",
  "weakening",
  "revised",
  "stable",
]);
export type HorizonLifecycle = z.infer<typeof HorizonLifecycleSchema>;

/** Consumer-facing Horizon trend entry (3–5 per edition target). */
export const HorizonEntrySchema = z.object({
  trendKey: z.string().min(1),
  title: z.string().min(1),
  emergingDevelopment: z.string().min(1),
  whyItMattersOverTime: z.string().min(1),
  recentChange: z.string().default(""),
  supportingEvidence: z.array(z.string()).default([]),
  disagreements: z.array(z.string()).default([]),
  plausibleFutures: z.array(z.string()).default([]),
  watchNext: z.array(z.string()).default([]),
  eligibilityKinds: z.array(HorizonEligibilityKindSchema).default([]),
  personalRelevanceNote: z.string().optional(),
  lifecycle: HorizonLifecycleSchema.default("emerging"),
  clusterIds: z.array(z.string()).default([]),
  facts: z.array(z.string()).default([]),
  forecasts: z.array(AttributedForecastSchema).default([]),
  /** Optional link to Agent 4 narratives when topics/title align. */
  suggestedNarrativeId: z.string().optional(),
});
export type HorizonEntry = z.infer<typeof HorizonEntrySchema>;

export const StoryAnalysisSchema = z.object({
  whatHappened: z.string().min(1),
  whyItMatters: z.string().min(1),
  implications: z.string().min(1),
  /**
   * Signal editorial headline — names the central development.
   * Prefer over publisher/RSS canonicalTitle when present.
   */
  headline: z.string().min(1).optional(),
  claims: z.array(EpistemicClaimSchema).min(1),
  framing: FramingAnalysisSchema,
  sourceLeans: z.array(SourceLeanIndicatorSchema).default([]),
  events: z.array(z.string()).default([]),
  comparisonNotes: z.array(z.string()).default([]),
  narrativeContinuity: z.string().optional(),
  ranking: RankingExplanationSchema.optional(),
  evidenceIntegrity: EvidenceIntegritySchema.optional(),
  /** Actual analyzer execution mode — not a multi-call stage machine unless set. */
  analysisPass: z
    .enum(["single_pass_heuristic", "single_pass_llm", "multi_stage"])
    .default("single_pass_heuristic"),
  stages: z.array(AnalysisStageResultSchema).default([]),
  horizonNotes: z
    .object({
      facts: z.array(z.string()).default([]),
      expertPredictions: z.array(z.string()).default([]),
      aiAnalysis: z.array(z.string()).default([]),
      competingPerspectives: z.array(z.string()).default([]),
      uncertainty: z.array(z.string()).default([]),
      /** Additive Phase 3 Horizon layers — filled by analyzers or projected from existing notes. */
      emergingTrends: z.array(z.string()).default([]),
      structuralChanges: z.array(z.string()).default([]),
      competingScenarios: z.array(z.string()).default([]),
      monitoringSignals: z.array(z.string()).default([]),
      forecasts: z.array(AttributedForecastSchema).default([]),
    })
    .optional(),
  /** Optional projected Horizon entry snapshot (trend-level, not Briefing recycled). */
  horizonEntry: HorizonEntrySchema.optional(),
  /**
   * Phase 4 layered story intelligence (§18) — progressive disclosure beyond Briefing.
   * Prefer `projectStoryLayers` when analyzers have not yet filled this block.
   */
  layers: z
    .object({
      development: z.string().min(1),
      significance: z.string().min(1),
      context: z.array(z.string()).default([]),
      evidence: z.array(z.string()).default([]),
      disagreement: z.array(z.string()).default([]),
      implications: z.string().min(1),
      watch: z.array(z.string()).default([]),
      personalRelevance: z.string().optional(),
      packetId: z.string().optional(),
      evidenceSufficiency: z
        .enum(["sufficient", "partial", "insufficient", "degraded"])
        .optional(),
    })
    .optional(),
  discoveryAngle: z
    .object({
      whyOverlooked: z.string(),
      curiosityHook: z.string(),
      positiveOrConstructive: z.boolean().default(false),
      worldviewExpansion: z.string().optional(),
    })
    .optional(),
  analysisMode: z.enum(["llm", "heuristic", "fixture"]).default("heuristic"),
  warnings: z.array(z.string()).default([]),
});
export type StoryAnalysis = z.infer<typeof StoryAnalysisSchema>;
export type StoryLayers = NonNullable<StoryAnalysis["layers"]>;

export const InterestCategorySchema = z.enum([
  "world",
  "politics",
  "business",
  "technology",
  "science",
  "climate",
  "health",
  "culture",
  "security",
  "local",
]);
export type InterestCategory = z.infer<typeof InterestCategorySchema>;

/** Feedback kinds — translate into inspectable preference updates, never engagement hacks. */
export const FeedbackKindSchema = z.enum([
  "more_like_this",
  "less_like_this",
  "already_knew",
  "particularly_useful",
  "follow_development",
  "unfollow",
  "not_relevant",
]);
export type FeedbackKind = z.infer<typeof FeedbackKindSchema>;

/**
 * Inferred interest — always inspectable/removable.
 * Never stores sensitive personal characteristics (health diagnoses, sexuality,
 * religion, race, precise home address, etc.).
 */
export const InferredInterestSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  category: InterestCategorySchema.optional(),
  weight: z.number().min(0).max(1).default(0.4),
  reason: z.string().min(1),
  source: z.enum(["feedback"]).default("feedback"),
  createdAt: z.string(),
  updatedAt: z.string().optional(),
});
export type InferredInterest = z.infer<typeof InferredInterestSchema>;

export const PreferencesSchema = z.object({
  categories: z
    .array(
      z.object({
        category: InterestCategorySchema,
        weight: z.number().min(0).max(1).default(0.5),
      }),
    )
    .default([]),
  briefingLength: z.number().int().min(5).max(10).default(8),
  depth: z.enum(["short", "standard"]).default("standard"),
  followedNarrativeIds: z.array(z.string()).default([]),
  /** Free-text / region labels for geographic relevance (user-entered). */
  geographicRegions: z.array(z.string().min(1)).default([]),
  /** Professional lenses (e.g. “energy markets”, “public health ops”) — user-entered. */
  professionalInterests: z.array(z.string().min(1)).default([]),
  /** Topics/entities the user asked to mute (still overridable by consequential floor). */
  mutedTopics: z.array(z.string().min(1)).default([]),
  /**
   * Balance between global consequence and personal match for non-floor stories.
   * 0 = lean global; 1 = lean personal. Consequential floor still applies.
   */
  globalPersonalBalance: z.number().min(0).max(1).default(0.45),
  discovery: z
    .object({
      enabled: z.boolean().default(true),
      preferConstructive: z.boolean().default(true),
      maxItems: z.number().int().min(0).max(4).default(2),
    })
    .default({}),
  /** Soft inferences from feedback — user may inspect, edit weight, or remove. */
  inferredInterests: z.array(InferredInterestSchema).default([]),
  notifications: z
    .object({
      inAppMeaningfulUpdates: z.boolean().default(true),
      /** Abstraction only — no push infra in this phase. */
      preparePushLater: z.boolean().default(false),
      /** Quiet repetitive coverage even if weakly novel. */
      quietRepetitiveCoverage: z.boolean().default(true),
    })
    .default({}),
  privacy: z
    .object({
      /** When false (default), profile fields are not sent to external model providers. */
      sendProfileToExternalModels: z.boolean().default(false),
    })
    .default({}),
  timezone: z.string().default("America/Chicago"),
});
export type Preferences = z.infer<typeof PreferencesSchema>;

/** Material-change taxonomy for Following updates. */
export const MaterialChangeKindSchema = z.enum([
  "factual_development",
  "outcome_shift",
  "new_corroboration",
  "contradiction",
  "timeline_change",
  "escalation",
  "resolution",
  "repetitive_coverage",
]);
export type MaterialChangeKind = z.infer<typeof MaterialChangeKindSchema>;

export const NarrativeIdentityKindSchema = z.enum([
  "developing_narrative",
  "long_term_trend",
]);
export type NarrativeIdentityKind = z.infer<typeof NarrativeIdentityKindSchema>;

/** Completeness metadata — never treat truncated RSS as full AI-ready body. */
export const ArticleCompletenessSchema = z.object({
  level: z.enum(["headline", "excerpt", "full", "insufficient"]),
  titleChars: z.number().int().nonnegative(),
  bodyChars: z.number().int().nonnegative(),
  usefulForAnalysis: z.boolean(),
  stale: z.boolean().default(false),
  malformed: z.boolean().default(false),
  truncationSuspected: z.boolean().default(false),
  notes: z.array(z.string()).default([]),
});
export type ArticleCompleteness = z.infer<typeof ArticleCompletenessSchema>;

export const NormalizedArticleSchema = z.object({
  externalId: z.string(),
  url: z.string().url(),
  canonicalUrl: z.string().url().optional(),
  title: z.string().min(1),
  snippet: z.string().default(""),
  publisher: z.string().min(1),
  author: z.string().optional(),
  publishedAt: z.string().datetime().optional(),
  language: z.string().default("en"),
  topics: z.array(z.string()).default([]),
  contentHash: z.string(),
  coverageMode: CoverageModeSchema.default("excerpt"),
  freshnessHours: z.number().nonnegative().optional(),
  completeness: ArticleCompletenessSchema.optional(),
  qualityScore: z.number().min(0).max(1).optional(),
  rejected: z.boolean().default(false),
  rejectReason: z.string().optional(),
  provenance: z
    .object({
      feedId: z.string().optional(),
      feedName: z.string().optional(),
      fetchedAt: z.string().optional(),
      licenseNotes: z.string().optional(),
      sourceCategory: z.array(z.string()).optional(),
      region: z.string().optional(),
      coverageLimitations: z.string().optional(),
    })
    .default({}),
  rawPayload: z.record(z.unknown()).optional(),
  isFixture: z.boolean().default(false),
});
export type NormalizedArticle = z.infer<typeof NormalizedArticleSchema>;

export const ChatRoleSchema = z.enum(["user", "assistant", "system"]);
export type ChatRole = z.infer<typeof ChatRoleSchema>;

/** Voice-ready message envelope — text now; audio fields reserved. */
export const ChatMessageSchema = z.object({
  id: z.string(),
  role: ChatRoleSchema,
  text: z.string(),
  citations: z.array(CitationSchema).default([]),
  createdAt: z.string(),
  modality: z.enum(["text", "voice_transcript"]).default("text"),
  audioUrl: z.string().optional(),
});
export type ChatMessage = z.infer<typeof ChatMessageSchema>;

export const PipelineMetricsSchema = z.object({
  runId: z.string(),
  startedAt: z.string(),
  finishedAt: z.string().optional(),
  mode: z.enum(["fixture", "live", "auto"]),
  articlesSeen: z.number().int().nonnegative().default(0),
  articlesInserted: z.number().int().nonnegative().default(0),
  articlesRejected: z.number().int().nonnegative().default(0),
  articlesDeduped: z.number().int().nonnegative().default(0),
  clustersBuilt: z.number().int().nonnegative().default(0),
  shortlisted: z.number().int().nonnegative().default(0),
  analysesCompleted: z.number().int().nonnegative().default(0),
  editionVersion: z.number().int().nonnegative().optional(),
  sourceHealth: z
    .array(
      z.object({
        name: z.string(),
        ok: z.boolean(),
        latencyMs: z.number().optional(),
        error: z.string().optional(),
        coverageMode: CoverageModeSchema.optional(),
        articles: z.number().int().nonnegative().optional(),
        consecutiveFailures: z.number().int().nonnegative().optional(),
        lastSuccessAt: z.string().optional(),
        freshnessHoursP50: z.number().nonnegative().optional(),
        sourceCategory: z.array(z.string()).optional(),
      }),
    )
    .default([]),
  llm: z
    .object({
      /** Provider that generated this edition's analyses (from modelInfo), not live runtime. */
      provider: z.string(),
      calls: z.number().int().nonnegative(),
      cacheHits: z.number().int().nonnegative(),
      /** Edition-scoped inference spend for this pipeline run. */
      estimatedCostUsd: z.number().nonnegative(),
      totalLatencyMs: z.number().nonnegative(),
      degraded: z.boolean(),
      validationFailures: z.number().int().nonnegative().optional(),
      model: z.string().optional(),
      connectivity: z.string().optional(),
      reasoningEffort: z.string().optional(),
      inputTokens: z.number().int().nonnegative().optional(),
      cachedInputTokens: z.number().int().nonnegative().optional(),
      outputTokens: z.number().int().nonnegative().optional(),
      reasoningTokens: z.number().int().nonnegative().optional(),
      cacheSavingsUsd: z.number().nonnegative().optional(),
      spendingLimitUsd: z.number().nonnegative().optional(),
      remainingBudgetUsd: z.number().nonnegative().optional(),
      /** Cumulative experiment spend across runs (usage store) — not this edition alone. */
      cumulativeSpendUsd: z.number().nonnegative().optional(),
      /** Configured runtime provider at metrics write time (may differ from edition). */
      runtimeProvider: z.string().optional(),
      runtimeModel: z.string().optional(),
      costScope: z.enum(["edition", "cumulative_mixed"]).default("edition"),
    })
    .optional(),
  /**
   * Phase 4 research funnel — additive; siblings populate when research path is live.
   * Shape mirrors DiagnosticsFunnel but stays optional for Phase 3.1 editions.
   */
  phase4: z
    .object({
      researchEnabled: z.boolean().default(false),
      researchQueriesExecuted: z.number().int().nonnegative().default(0),
      documentsRetrieved: z.number().int().nonnegative().default(0),
      evidencePacketsBuilt: z.number().int().nonnegative().default(0),
      verificationFailures: z.number().int().nonnegative().default(0),
      primarySourceCoverageCount: z.number().int().nonnegative().default(0),
      independentSourcesPerEventAvg: z.number().nonnegative().optional(),
      /** Agent 1 discovery funnel (optional additive). */
      sourcesEnabled: z.number().int().nonnegative().optional(),
      sourcesHealthy: z.number().int().nonnegative().optional(),
      articlesDiscovered: z.number().int().nonnegative().optional(),
      articlesAccepted: z.number().int().nonnegative().optional(),
      articlesDeduped: z.number().int().nonnegative().optional(),
      gdeltEnabled: z.boolean().optional(),
      gdeltArticles: z.number().int().nonnegative().optional(),
      costByStage: z
        .array(
          z.object({
            stage: z.string(),
            spentUsd: z.number().nonnegative(),
            limitUsd: z.number().nonnegative().optional(),
            remainingUsd: z.number().nonnegative().optional(),
            calls: z.number().int().nonnegative().optional(),
          }),
        )
        .default([]),
      stageLatencyMs: z.record(z.number()).optional(),
      editionCompletion: z
        .enum(["pending", "running", "ok", "degraded", "failed"])
        .optional(),
      cacheHitRates: z
        .object({
          llm: z.number().optional(),
          research: z.number().optional(),
          embeddings: z.number().optional(),
        })
        .optional(),
    })
    .optional(),
  warnings: z.array(z.string()).default([]),
});
export type PipelineMetrics = z.infer<typeof PipelineMetricsSchema>;

export const ANALYSIS_STAGE_ORDER: AnalysisStageName[] = [
  "evidence",
  "events",
  "comparison",
  "significance",
  "framing",
  "implications",
  "narrative_continuity",
  "summary",
  "verification",
  "editorial_review",
];
