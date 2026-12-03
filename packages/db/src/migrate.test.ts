import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { applyMigrations, MIGRATION_STEPS } from "./migrate.js";
import { PHASE1_SCHEMA_SQL } from "./phase1-schema.js";
import * as schema from "./schema.js";

const PHASE2_ADDITIVE_COLUMNS: Record<string, string[]> = {
  source_feeds: [
    "topics_json",
    "coverage_mode",
    "schedule_minutes",
    "health_json",
    "last_success_at",
    "last_error",
    "consecutive_failures",
  ],
  raw_articles: [
    "canonical_url",
    "coverage_mode",
    "freshness_hours",
    "provenance_json",
  ],
  story_clusters: ["stable_key", "entities_json", "significance_json"],
  cluster_articles: ["relation_kind"],
  story_analyses: ["stages_json"],
  editions: ["version", "is_current", "metrics_json"],
  edition_items: ["ranking_json"],
};

const PHASE2_NEW_TABLES = [
  "pipeline_runs",
  "jobs",
  "llm_usage",
  "story_chats",
  "chat_messages",
  "forecasts",
  "horizon_trends",
  "horizon_trend_events",
];

const PHASE3_ADDITIVE_COLUMNS: Record<string, string[]> = {
  narratives: [
    "durable_key",
    "identity_kind",
    "current_state",
    "why_it_matters_now",
    "uncertainties_json",
    "last_change_kind",
    "last_change_summary",
  ],
  narrative_events: [
    "change_kind",
    "why_it_matters",
    "dedupe_key",
    "evidence_json",
    "is_ai_speculation",
  ],
  notifications: ["narrative_id", "dedupe_key"],
  story_chats: ["narrative_id", "stable_story_key"],
  forecasts: ["narrative_id"],
};

const PHASE3_NEW_TABLES = ["preference_feedback"];

const PHASE4_NEW_TABLES = [
  "evidence_packets",
  "research_jobs",
  "cost_stage_ledger",
  "research_cache",
];

const PHASE4_SOURCE_COLUMNS = [
  "source_id",
  "retrieval_permission",
  "ai_processing_permission",
  "retention_policy",
];

const PHASE2_INDEXES = [
  "raw_articles_url_uidx",
  "story_clusters_stable_key_idx",
  "cluster_articles_uidx",
  "editions_user_date_version_uidx",
  "jobs_job_key_uidx",
  "horizon_trends_user_stable_uidx",
];

let client: PGlite | null = null;

afterEach(async () => {
  if (client) {
    await client.close();
    client = null;
  }
});

async function openMemoryDb(): Promise<PGlite> {
  client = new PGlite();
  await client.waitReady;
  return client;
}

async function columnExists(
  db: PGlite,
  table: string,
  column: string,
): Promise<boolean> {
  const result = await db.query<{ exists: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_name = $1 AND column_name = $2
     ) AS exists`,
    [table, column],
  );
  return Boolean(result.rows[0]?.exists);
}

async function tableExists(db: PGlite, table: string): Promise<boolean> {
  const result = await db.query<{ exists: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = $1
     ) AS exists`,
    [table],
  );
  return Boolean(result.rows[0]?.exists);
}

async function indexExists(db: PGlite, index: string): Promise<boolean> {
  const result = await db.query<{ exists: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM pg_indexes
       WHERE schemaname = 'public' AND indexname = $1
     ) AS exists`,
    [index],
  );
  return Boolean(result.rows[0]?.exists);
}

async function seedPhase1Data(db: PGlite): Promise<{
  userId: string;
  feedId: string;
  articleId: string;
  clusterId: string;
  editionId: string;
  itemId: string;
}> {
  const user = await db.query<{ id: string }>(
    `INSERT INTO users (email, name, settings_json)
     VALUES ('owner@localhost', 'Isaac', '{"timezone":"America/Chicago"}'::jsonb)
     RETURNING id`,
  );
  const userId = user.rows[0]!.id;

  const feed = await db.query<{ id: string }>(
    `INSERT INTO source_feeds (kind, name, config_json, enabled, license_notes)
     VALUES ('fixture', 'Fixture Feed', '{}'::jsonb, true, 'test')
     RETURNING id`,
  );
  const feedId = feed.rows[0]!.id;

  const article = await db.query<{ id: string }>(
    `INSERT INTO raw_articles (
       source_feed_id, external_id, url, title, snippet, publisher,
       content_hash, topics, is_fixture
     ) VALUES (
       $1, 'ext-1', 'https://example.com/a', 'Phase 1 headline',
       'snippet', 'Example', 'hash-1', '["world"]'::jsonb, true
     ) RETURNING id`,
    [feedId],
  );
  const articleId = article.rows[0]!.id;

  const cluster = await db.query<{ id: string }>(
    `INSERT INTO story_clusters (
       canonical_title, fingerprint, primary_topics, status
     ) VALUES (
       'Phase 1 cluster', 'fp-1', '["world"]'::jsonb, 'active'
     ) RETURNING id`,
  );
  const clusterId = cluster.rows[0]!.id;

  await db.query(
    `INSERT INTO cluster_articles (cluster_id, article_id, similarity_score, is_representative)
     VALUES ($1, $2, 1, true)`,
    [clusterId, articleId],
  );

  const edition = await db.query<{ id: string }>(
    `INSERT INTO editions (user_id, edition_date, status, is_fixture)
     VALUES ($1, '2026-12-01', 'ready', true)
     RETURNING id`,
    [userId],
  );
  const editionId = edition.rows[0]!.id;

  const item = await db.query<{ id: string }>(
    `INSERT INTO edition_items (
       edition_id, cluster_id, experience, rank, relevance_score, analysis_json
     ) VALUES (
       $1, $2, 'briefing', 1, 0.9, '{"headline":"Phase 1 headline"}'::jsonb
     ) RETURNING id`,
    [editionId, clusterId],
  );

  return {
    userId,
    feedId,
    articleId,
    clusterId,
    editionId,
    itemId: item.rows[0]!.id,
  };
}

async function assertPhase2Schema(db: PGlite): Promise<void> {
  for (const [table, columns] of Object.entries(PHASE2_ADDITIVE_COLUMNS)) {
    for (const column of columns) {
      expect(await columnExists(db, table, column), `${table}.${column}`).toBe(
        true,
      );
    }
  }
  for (const table of PHASE2_NEW_TABLES) {
    expect(await tableExists(db, table), table).toBe(true);
  }
  for (const index of PHASE2_INDEXES) {
    expect(await indexExists(db, index), index).toBe(true);
  }
  expect(await indexExists(db, "editions_user_date_uidx")).toBe(false);

  const nullability = await db.query<{ is_nullable: string }>(
    `SELECT is_nullable FROM information_schema.columns
     WHERE table_name = 'edition_items' AND column_name = 'cluster_id'`,
  );
  expect(nullability.rows[0]?.is_nullable).toBe("YES");
}

async function assertPhase3PersonalizationSchema(db: PGlite): Promise<void> {
  for (const [table, columns] of Object.entries(PHASE3_ADDITIVE_COLUMNS)) {
    for (const column of columns) {
      expect(await columnExists(db, table, column), `${table}.${column}`).toBe(
        true,
      );
    }
  }
  for (const table of PHASE3_NEW_TABLES) {
    expect(await tableExists(db, table), table).toBe(true);
  }
  const chatNull = await db.query<{ is_nullable: string }>(
    `SELECT is_nullable FROM information_schema.columns
     WHERE table_name = 'story_chats' AND column_name = 'cluster_id'`,
  );
  expect(chatNull.rows[0]?.is_nullable).toBe("YES");
}

async function assertPhase4ResearchSchema(db: PGlite): Promise<void> {
  for (const table of PHASE4_NEW_TABLES) {
    expect(await tableExists(db, table), table).toBe(true);
  }
  for (const column of PHASE4_SOURCE_COLUMNS) {
    expect(await columnExists(db, "source_feeds", column), column).toBe(true);
  }
  expect(await indexExists(db, "evidence_packets_packet_id_uidx")).toBe(true);
  expect(await indexExists(db, "research_jobs_idempotency_uidx")).toBe(true);
  expect(await indexExists(db, "cost_stage_ledger_entry_uidx")).toBe(true);
}

describe("Phase 2 DB migration order", () => {
  it("documents dependency-safe step order", () => {
    expect(MIGRATION_STEPS.map((s) => s.name)).toEqual([
      "create_tables",
      "add_columns",
      "alter_constraints",
      "create_indexes",
      "drop_legacy_indexes",
      "phase3_personalization",
      "phase4_research",
    ]);
  });

  it("migrates a populated Phase 1 DB without losing data", async () => {
    const db = await openMemoryDb();
    await db.exec(PHASE1_SCHEMA_SQL);
    const seeded = await seedPhase1Data(db);

    await applyMigrations(db);
    await assertPhase2Schema(db);
    await assertPhase3PersonalizationSchema(db);
    await assertPhase4ResearchSchema(db);

    const users = await db.query<{ email: string; name: string }>(
      `SELECT email, name FROM users WHERE id = $1`,
      [seeded.userId],
    );
    expect(users.rows[0]).toEqual({
      email: "owner@localhost",
      name: "Isaac",
    });

    const articles = await db.query<{ title: string; url: string }>(
      `SELECT title, url FROM raw_articles WHERE id = $1`,
      [seeded.articleId],
    );
    expect(articles.rows[0]).toEqual({
      title: "Phase 1 headline",
      url: "https://example.com/a",
    });

    const clusters = await db.query<{
      canonical_title: string;
      stable_key: string;
    }>(
      `SELECT canonical_title, stable_key FROM story_clusters WHERE id = $1`,
      [seeded.clusterId],
    );
    expect(clusters.rows[0]?.canonical_title).toBe("Phase 1 cluster");
    expect(clusters.rows[0]?.stable_key).toBe("");

    const items = await db.query<{
      experience: string;
      analysis_json: { headline: string };
    }>(`SELECT experience, analysis_json FROM edition_items WHERE id = $1`, [
      seeded.itemId,
    ]);
    expect(items.rows[0]?.experience).toBe("briefing");
    expect(items.rows[0]?.analysis_json).toEqual({
      headline: "Phase 1 headline",
    });

    const editions = await db.query<{ version: number; is_current: boolean }>(
      `SELECT version, is_current FROM editions WHERE id = $1`,
      [seeded.editionId],
    );
    expect(editions.rows[0]).toEqual({ version: 1, is_current: true });
  });

  it("is idempotent: migrate twice succeeds", async () => {
    const db = await openMemoryDb();
    await db.exec(PHASE1_SCHEMA_SQL);
    await seedPhase1Data(db);

    await applyMigrations(db);
    await applyMigrations(db);
    await assertPhase2Schema(db);
    await assertPhase4ResearchSchema(db);
    await assertPhase3PersonalizationSchema(db);
  });

  it("works on a fresh database", async () => {
    const db = await openMemoryDb();
    await applyMigrations(db);
    await assertPhase2Schema(db);
    await assertPhase3PersonalizationSchema(db);
  });

  it("recovers after failing at the old index-before-column order", async () => {
    const db = await openMemoryDb();
    await db.exec(PHASE1_SCHEMA_SQL);
    await seedPhase1Data(db);

    // Reproduce the historical bug: index on stable_key before ADD COLUMN.
    await expect(
      db.exec(
        `CREATE INDEX IF NOT EXISTS story_clusters_stable_key_idx ON story_clusters(stable_key)`,
      ),
    ).rejects.toThrow(/stable_key|42703/i);

    // Correct ordered migration recovers without reset.
    await applyMigrations(db);
    await assertPhase2Schema(db);
    const preserved = await db.query<{ title: string }>(
      `SELECT title FROM raw_articles`,
    );
    expect(preserved.rows[0]?.title).toBe("Phase 1 headline");
  });

  it("lets the live pipeline access the jobs table after migration", async () => {
    const db = await openMemoryDb();
    await db.exec(PHASE1_SCHEMA_SQL);
    const seeded = await seedPhase1Data(db);
    await applyMigrations(db);

    // Same access pattern as apps/worker/src/pipeline.ts (select/insert/update jobs).
    const orm = drizzle(db, { schema });
    const jobKey = `edition:${seeded.userId}:2026-12-01:fixture`;

    const existing = await orm
      .select()
      .from(schema.jobs)
      .where(eq(schema.jobs.jobKey, jobKey));
    expect(existing).toHaveLength(0);

    await orm.insert(schema.jobs).values({
      jobKey,
      kind: "edition_pipeline",
      status: "running",
      attempts: 1,
      payloadJson: { mode: "fixture", editionDate: "2026-12-01" },
    });

    const afterInsert = await orm
      .select()
      .from(schema.jobs)
      .where(eq(schema.jobs.jobKey, jobKey));
    expect(afterInsert).toHaveLength(1);
    expect(afterInsert[0]?.status).toBe("running");

    await orm
      .update(schema.jobs)
      .set({ status: "completed", attempts: 2, updatedAt: new Date() })
      .where(eq(schema.jobs.jobKey, jobKey));

    const afterUpdate = await orm
      .select()
      .from(schema.jobs)
      .where(eq(schema.jobs.jobKey, jobKey));
    expect(afterUpdate[0]?.status).toBe("completed");
    expect(afterUpdate[0]?.attempts).toBe(2);

    await orm.insert(schema.pipelineRuns).values({
      jobKey,
      status: "completed",
      metricsJson: { migrated: true },
    });
    const runs = await orm.select().from(schema.pipelineRuns);
    expect(runs).toHaveLength(1);
  });
});
