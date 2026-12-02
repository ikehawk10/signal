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
});

export const rawArticles = pgTable(
  "raw_articles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sourceFeedId: uuid("source_feed_id").references(() => sourceFeeds.id),
    externalId: text("external_id").notNull(),
    url: text("url").notNull(),
    title: text("title").notNull(),
    snippet: text("snippet").notNull().default(""),
    publisher: text("publisher").notNull(),
    author: text("author"),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    language: text("language").notNull().default("en"),
    rawPayloadJson: jsonb("raw_payload_json").notNull().default({}),
    contentHash: text("content_hash").notNull(),
    topics: jsonb("topics").notNull().default([]),
    isFixture: boolean("is_fixture").notNull().default(false),
    ingestedAt: timestamp("ingested_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("raw_articles_url_uidx").on(t.url)],
);

export const storyClusters = pgTable("story_clusters", {
  id: uuid("id").primaryKey().defaultRandom(),
  canonicalTitle: text("canonical_title").notNull(),
  firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
  lastUpdatedAt: timestamp("last_updated_at", { withTimezone: true }).notNull().defaultNow(),
  fingerprint: text("fingerprint").notNull(),
  primaryTopics: jsonb("primary_topics").notNull().default([]),
  status: text("status").notNull().default("active"),
  globalImportance: doublePrecision("global_importance").notNull().default(0.5),
  discoveryScore: doublePrecision("discovery_score").notNull().default(0.3),
  narrativeId: uuid("narrative_id"),
});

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
  summary: text("summary").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const storyAnalyses = pgTable("story_analyses", {
  id: uuid("id").primaryKey().defaultRandom(),
  clusterId: uuid("cluster_id")
    .notNull()
    .references(() => storyClusters.id),
  analysisJson: jsonb("analysis_json").notNull(),
  modelInfo: text("model_info").notNull().default("heuristic"),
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
    status: text("status").notNull().default("ready"),
    generatedAt: timestamp("generated_at", { withTimezone: true }).notNull().defaultNow(),
    modelInfo: text("model_info").notNull().default("heuristic"),
    warningsJson: jsonb("warnings_json").notNull().default([]),
    isFixture: boolean("is_fixture").notNull().default(false),
  },
  (t) => [uniqueIndex("editions_user_date_uidx").on(t.userId, t.editionDate)],
);

export const editionItems = pgTable("edition_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  editionId: uuid("edition_id")
    .notNull()
    .references(() => editions.id),
  clusterId: uuid("cluster_id")
    .notNull()
    .references(() => storyClusters.id),
  experience: text("experience").notNull(), // briefing | horizon | discovery | following
  rank: integer("rank").notNull(),
  relevanceScore: doublePrecision("relevance_score").notNull().default(0),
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
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  metaJson: jsonb("meta_json").notNull().default({}),
});

export const evalRuns = pgTable("eval_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  suite: text("suite").notNull(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  summaryJson: jsonb("summary_json").notNull().default({}),
});

export type User = typeof users.$inferSelect;
export type RawArticle = typeof rawArticles.$inferSelect;
export type StoryCluster = typeof storyClusters.$inferSelect;
export type Edition = typeof editions.$inferSelect;
export type EditionItem = typeof editionItems.$inferSelect;
