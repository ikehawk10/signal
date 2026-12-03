import {
  boolean,
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  settingsJson: jsonb("settings_json").notNull().default({}),
});

export const sourceFeeds = pgTable("source_feeds", {
  id: uuid("id").primaryKey().defaultRandom(),
  kind: text("kind").notNull(), // rss | fixture | api
  name: text("name").notNull(),
  configJson: jsonb("config_json").notNull().default({}),
  enabled: boolean("enabled").notNull().default(true),
  licenseNotes: text("license_notes").notNull().default(""),
  topicsJson: jsonb("topics_json").notNull().default([]),
  coverageMode: text("coverage_mode").notNull().default("excerpt"),
  scheduleMinutes: integer("schedule_minutes").notNull().default(60),
  healthJson: jsonb("health_json").notNull().default({}),
  lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
  lastError: text("last_error"),
  consecutiveFailures: integer("consecutive_failures").notNull().default(0),
  /** Phase 4 additive permission fields — unknown until Agent 1 verifies. */
  sourceId: text("source_id").notNull().default(""),
  retrievalPermission: text("retrieval_permission").notNull().default("unknown"),
  aiProcessingPermission: text("ai_processing_permission")
    .notNull()
    .default("unknown"),
  retentionPolicy: text("retention_policy").notNull().default("unknown"),
});

export const rawArticles = pgTable(
  "raw_articles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sourceFeedId: uuid("source_feed_id").references(() => sourceFeeds.id),
    externalId: text("external_id").notNull(),
    url: text("url").notNull(),
    canonicalUrl: text("canonical_url").notNull().default(""),
    title: text("title").notNull(),
    snippet: text("snippet").notNull().default(""),
    publisher: text("publisher").notNull(),
    author: text("author"),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    language: text("language").notNull().default("en"),
    rawPayloadJson: jsonb("raw_payload_json").notNull().default({}),
    contentHash: text("content_hash").notNull(),
    topics: jsonb("topics").notNull().default([]),
    coverageMode: text("coverage_mode").notNull().default("excerpt"),
    freshnessHours: doublePrecision("freshness_hours"),
    provenanceJson: jsonb("provenance_json").notNull().default({}),
    isFixture: boolean("is_fixture").notNull().default(false),
    ingestedAt: timestamp("ingested_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("raw_articles_url_uidx").on(t.url)],
);

export const storyClusters = pgTable(
  "story_clusters",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    canonicalTitle: text("canonical_title").notNull(),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
    lastUpdatedAt: timestamp("last_updated_at", { withTimezone: true }).notNull().defaultNow(),
    fingerprint: text("fingerprint").notNull(),
    stableKey: text("stable_key").notNull().default(""),
    primaryTopics: jsonb("primary_topics").notNull().default([]),
    entitiesJson: jsonb("entities_json").notNull().default([]),
    significanceJson: jsonb("significance_json").notNull().default({}),
    status: text("status").notNull().default("active"),
    globalImportance: doublePrecision("global_importance").notNull().default(0.5),
    discoveryScore: doublePrecision("discovery_score").notNull().default(0.3),
    narrativeId: uuid("narrative_id"),
  },
);

export const clusterArticles = pgTable(
  "cluster_articles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clusterId: uuid("cluster_id")
      .notNull()
      .references(() => storyClusters.id),
    articleId: uuid("article_id")
      .notNull()
      .references(() => rawArticles.id),
    similarityScore: doublePrecision("similarity_score").notNull().default(1),
    relationKind: text("relation_kind").notNull().default("corroboration"),
    isRepresentative: boolean("is_representative").notNull().default(false),
  },
  (t) => [uniqueIndex("cluster_articles_uidx").on(t.clusterId, t.articleId)],
);

export const narratives = pgTable("narratives", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  topics: jsonb("topics").notNull().default([]),
  /** Survives cluster rebuilds — Agent 4 durable narrative identity. */
  durableKey: text("durable_key").notNull().default(""),
  /** developing_narrative | long_term_trend (trends coordinate with Agent 3). */
  identityKind: text("identity_kind").notNull().default("developing_narrative"),
  currentState: text("current_state").notNull().default(""),
  whyItMattersNow: text("why_it_matters_now").notNull().default(""),
  uncertaintiesJson: jsonb("uncertainties_json").notNull().default([]),
  lastChangeKind: text("last_change_kind"),
  lastChangeSummary: text("last_change_summary"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  lastMaterialUpdateAt: timestamp("last_material_update_at", {
    withTimezone: true,
  }),
});

export const narrativeEvents = pgTable("narrative_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  narrativeId: uuid("narrative_id")
    .notNull()
    .references(() => narratives.id),
  clusterId: uuid("cluster_id").references(() => storyClusters.id),
  kind: text("kind").notNull(), // material_update | previously_reported | note
  /** MaterialChangeKind taxonomy. */
  changeKind: text("change_kind"),
  summary: text("summary").notNull(),
  whyItMatters: text("why_it_matters").notNull().default(""),
  dedupeKey: text("dedupe_key").notNull().default(""),
  evidenceJson: jsonb("evidence_json").notNull().default([]),
  /** Prior AI speculation must not harden into factual memory. */
  isAiSpeculation: boolean("is_ai_speculation").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const storyAnalyses = pgTable("story_analyses", {
  id: uuid("id").primaryKey().defaultRandom(),
  clusterId: uuid("cluster_id")
    .notNull()
    .references(() => storyClusters.id),
  analysisJson: jsonb("analysis_json").notNull(),
  modelInfo: text("model_info").notNull().default("heuristic"),
  stagesJson: jsonb("stages_json").notNull().default([]),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const editions = pgTable(
  "editions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    editionDate: text("edition_date").notNull(), // YYYY-MM-DD
    version: integer("version").notNull().default(1),
    isCurrent: boolean("is_current").notNull().default(true),
    status: text("status").notNull().default("ready"),
    generatedAt: timestamp("generated_at", { withTimezone: true }).notNull().defaultNow(),
    modelInfo: text("model_info").notNull().default("heuristic"),
    warningsJson: jsonb("warnings_json").notNull().default([]),
    isFixture: boolean("is_fixture").notNull().default(false),
    metricsJson: jsonb("metrics_json").notNull().default({}),
  },
  (t) => [
    uniqueIndex("editions_user_date_version_uidx").on(
      t.userId,
      t.editionDate,
      t.version,
    ),
  ],
);

export const editionItems = pgTable("edition_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  editionId: uuid("edition_id")
    .notNull()
    .references(() => editions.id),
  /** Nullable so archived editions keep analysis snapshots after cluster graph rebuild. */
  clusterId: uuid("cluster_id").references(() => storyClusters.id),
  experience: text("experience").notNull(), // briefing | horizon | discovery | following
  rank: integer("rank").notNull(),
  relevanceScore: doublePrecision("relevance_score").notNull().default(0),
  rankingJson: jsonb("ranking_json").notNull().default({}),
  analysisJson: jsonb("analysis_json").notNull(),
});

export const notifications = pgTable("notifications", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id),
  kind: text("kind").notNull().default("meaningful_update"),
  title: text("title").notNull(),
  body: text("body").notNull(),
  read: boolean("read").notNull().default(false),
  narrativeId: uuid("narrative_id").references(() => narratives.id),
  dedupeKey: text("dedupe_key").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  metaJson: jsonb("meta_json").notNull().default({}),
});

/** Lightweight preference feedback ledger (inspectable preference updates). */
export const preferenceFeedback = pgTable("preference_feedback", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id),
  clusterId: uuid("cluster_id").references(() => storyClusters.id),
  narrativeId: uuid("narrative_id").references(() => narratives.id),
  kind: text("kind").notNull(),
  note: text("note").notNull().default(""),
  explanation: text("explanation").notNull().default(""),
  appliedJson: jsonb("applied_json").notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const evalRuns = pgTable("eval_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  suite: text("suite").notNull(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  summaryJson: jsonb("summary_json").notNull().default({}),
});

export const pipelineRuns = pgTable("pipeline_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  jobKey: text("job_key").notNull(),
  status: text("status").notNull().default("running"),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  metricsJson: jsonb("metrics_json").notNull().default({}),
  errorText: text("error_text"),
});

export const jobs = pgTable(
  "jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    jobKey: text("job_key").notNull(),
    kind: text("kind").notNull(),
    status: text("status").notNull().default("queued"),
    attempts: integer("attempts").notNull().default(0),
    payloadJson: jsonb("payload_json").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("jobs_job_key_uidx").on(t.jobKey)],
);

export const llmUsage = pgTable("llm_usage", {
  id: uuid("id").primaryKey().defaultRandom(),
  provider: text("provider").notNull(),
  model: text("model").notNull(),
  operation: text("operation").notNull(),
  inputTokensEst: integer("input_tokens_est").notNull().default(0),
  outputTokensEst: integer("output_tokens_est").notNull().default(0),
  latencyMs: integer("latency_ms").notNull().default(0),
  estimatedCostUsd: doublePrecision("estimated_cost_usd").notNull().default(0),
  cacheHit: boolean("cache_hit").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  metaJson: jsonb("meta_json").notNull().default({}),
});

export const storyChats = pgTable("story_chats", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id),
  /** Nullable so chats can survive cluster rebuilds via narrative_id / stable_story_key. */
  clusterId: uuid("cluster_id").references(() => storyClusters.id),
  narrativeId: uuid("narrative_id").references(() => narratives.id),
  /** Stable story key (often cluster.stable_key) for continuity across rebuilds. */
  stableStoryKey: text("stable_story_key").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const chatMessages = pgTable("chat_messages", {
  id: uuid("id").primaryKey().defaultRandom(),
  chatId: uuid("chat_id")
    .notNull()
    .references(() => storyChats.id),
  role: text("role").notNull(),
  text: text("text").notNull(),
  citationsJson: jsonb("citations_json").notNull().default([]),
  modality: text("modality").notNull().default("text"),
  audioUrl: text("audio_url"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const forecasts = pgTable("forecasts", {
  id: uuid("id").primaryKey().defaultRandom(),
  clusterId: uuid("cluster_id").references(() => storyClusters.id),
  /** Durable narrative link — coordinates with Agent 3 trend/horizon revisit. */
  narrativeId: uuid("narrative_id").references(() => narratives.id),
  userId: uuid("user_id").references(() => users.id),
  text: text("text").notNull(),
  horizon: text("horizon").notNull().default("near-term"),
  status: text("status").notNull().default("open"),
  source: text("source").notNull().default("signal_analysis"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  revisitedAt: timestamp("revisited_at", { withTimezone: true }),
  revisitNote: text("revisit_note"),
  /** Optional durable Horizon trend key (Phase 3). */
  trendKey: text("trend_key").notNull().default(""),
  metaJson: jsonb("meta_json").notNull().default({}),
});

/**
 * Durable Horizon trends — theme-level identities across editions.
 * Optional narrativeId coordinates with Agent 4 Following narratives.
 */
export const horizonTrends = pgTable(
  "horizon_trends",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    stableKey: text("stable_key").notNull(),
    title: text("title").notNull(),
    topicsJson: jsonb("topics_json").notNull().default([]),
    status: text("status").notNull().default("emerging"),
    entryJson: jsonb("entry_json").notNull().default({}),
    narrativeId: uuid("narrative_id").references(() => narratives.id),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [uniqueIndex("horizon_trends_user_stable_uidx").on(t.userId, t.stableKey)],
);

export const horizonTrendEvents = pgTable("horizon_trend_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  trendId: uuid("trend_id")
    .notNull()
    .references(() => horizonTrends.id),
  editionId: uuid("edition_id").references(() => editions.id),
  kind: text("kind").notNull(),
  summary: text("summary").notNull(),
  evidenceJson: jsonb("evidence_json").notNull().default([]),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Phase 4 — evidence packets (Agent 2 writes; Agent 4/5 read).
 * Additive; does not replace story_analyses.
 */
export const evidencePackets = pgTable(
  "evidence_packets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    packetId: text("packet_id").notNull(),
    eventId: text("event_id").notNull(),
    durableEventKey: text("durable_event_key").notNull().default(""),
    clusterId: uuid("cluster_id").references(() => storyClusters.id),
    editionId: uuid("edition_id").references(() => editions.id),
    packetJson: jsonb("packet_json").notNull().default({}),
    sufficiency: text("sufficiency").notNull().default("insufficient"),
    coverageLabel: text("coverage_label").notNull().default("discovery_only"),
    researchCostUsd: doublePrecision("research_cost_usd").notNull().default(0),
    researchLatencyMs: doublePrecision("research_latency_ms").notNull().default(0),
    cacheHit: boolean("cache_hit").notNull().default(false),
    workflowVersion: text("workflow_version").notNull().default("phase4-v1"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("evidence_packets_packet_id_uidx").on(t.packetId)],
);

export const researchJobs = pgTable(
  "research_jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    jobKey: text("job_key").notNull(),
    eventId: text("event_id").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    status: text("status").notNull().default("pending"),
    planJson: jsonb("plan_json").notNull().default({}),
    iteration: integer("iteration").notNull().default(0),
    cacheHit: boolean("cache_hit").notNull().default(false),
    costUsd: doublePrecision("cost_usd").notNull().default(0),
    latencyMs: doublePrecision("latency_ms").notNull().default(0),
    error: text("error"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("research_jobs_job_key_uidx").on(t.jobKey),
    uniqueIndex("research_jobs_idempotency_uidx").on(t.idempotencyKey),
  ],
);

/** Append-only stage ledger — never truncate existing llm_usage history. */
export const costStageLedger = pgTable(
  "cost_stage_ledger",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    entryId: text("entry_id").notNull(),
    stage: text("stage").notNull(),
    provider: text("provider").notNull().default("unknown"),
    modelOrSku: text("model_or_sku"),
    units: doublePrecision("units").notNull().default(0),
    unitKind: text("unit_kind").notNull().default("usd_direct"),
    estimatedUsd: doublePrecision("estimated_usd").notNull().default(0),
    actualUsd: doublePrecision("actual_usd"),
    billingStatus: text("billing_status").notNull().default("estimated"),
    editionId: uuid("edition_id").references(() => editions.id),
    eventId: text("event_id"),
    jobKey: text("job_key"),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("cost_stage_ledger_entry_uidx").on(t.entryId)],
);

export const researchCache = pgTable(
  "research_cache",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    cacheKey: text("cache_key").notNull(),
    eventId: text("event_id").notNull().default(""),
    workflowVersion: text("workflow_version").notNull().default("phase4-v1"),
    providerConfigHash: text("provider_config_hash").notNull().default(""),
    packetJson: jsonb("packet_json").notNull().default({}),
    contentFingerprintsJson: jsonb("content_fingerprints_json").notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    invalidatedAt: timestamp("invalidated_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("research_cache_key_uidx").on(t.cacheKey)],
);

export type User = typeof users.$inferSelect;
export type RawArticle = typeof rawArticles.$inferSelect;
export type StoryCluster = typeof storyClusters.$inferSelect;
export type Edition = typeof editions.$inferSelect;
export type EditionItem = typeof editionItems.$inferSelect;
export type EvidencePacketRow = typeof evidencePackets.$inferSelect;
export type ResearchJobRow = typeof researchJobs.$inferSelect;
