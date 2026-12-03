import type { PGlite } from "@electric-sql/pglite";
import { pathToFileURL } from "node:url";
import { getPGlite, closeDb } from "./client.js";

/**
 * Phase 2 migration steps, ordered so additive columns exist before any
 * indexes/constraints that reference them. Safe for:
 * - fresh databases (CREATE TABLE includes full Phase 2 shape)
 * - existing Phase 1 databases (CREATE TABLE is a no-op; ADD COLUMN fills gaps)
 *
 * Each step is idempotent (IF NOT EXISTS / IF EXISTS) so a failed mid-run
 * can be retried without a reset.
 */

/** Create all tables at the current (Phase 2) shape. Skipped when already present. */
const CREATE_TABLES_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  settings_json jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS source_feeds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL,
  name text NOT NULL,
  config_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  enabled boolean NOT NULL DEFAULT true,
  license_notes text NOT NULL DEFAULT '',
  topics_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  coverage_mode text NOT NULL DEFAULT 'excerpt',
  schedule_minutes integer NOT NULL DEFAULT 60,
  health_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  last_success_at timestamptz,
  last_error text,
  consecutive_failures integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS raw_articles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_feed_id uuid REFERENCES source_feeds(id),
  external_id text NOT NULL,
  url text NOT NULL,
  canonical_url text NOT NULL DEFAULT '',
  title text NOT NULL,
  snippet text NOT NULL DEFAULT '',
  publisher text NOT NULL,
  author text,
  published_at timestamptz,
  language text NOT NULL DEFAULT 'en',
  raw_payload_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  content_hash text NOT NULL,
  topics jsonb NOT NULL DEFAULT '[]'::jsonb,
  coverage_mode text NOT NULL DEFAULT 'excerpt',
  freshness_hours double precision,
  provenance_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_fixture boolean NOT NULL DEFAULT false,
  ingested_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS story_clusters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  canonical_title text NOT NULL,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_updated_at timestamptz NOT NULL DEFAULT now(),
  fingerprint text NOT NULL,
  stable_key text NOT NULL DEFAULT '',
  primary_topics jsonb NOT NULL DEFAULT '[]'::jsonb,
  entities_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  significance_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'active',
  global_importance double precision NOT NULL DEFAULT 0.5,
  discovery_score double precision NOT NULL DEFAULT 0.3,
  narrative_id uuid
);

CREATE TABLE IF NOT EXISTS cluster_articles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cluster_id uuid NOT NULL REFERENCES story_clusters(id),
  article_id uuid NOT NULL REFERENCES raw_articles(id),
  similarity_score double precision NOT NULL DEFAULT 1,
  relation_kind text NOT NULL DEFAULT 'corroboration',
  is_representative boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS narratives (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  topics jsonb NOT NULL DEFAULT '[]'::jsonb,
  durable_key text NOT NULL DEFAULT '',
  identity_kind text NOT NULL DEFAULT 'developing_narrative',
  current_state text NOT NULL DEFAULT '',
  why_it_matters_now text NOT NULL DEFAULT '',
  uncertainties_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  last_change_kind text,
  last_change_summary text,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_material_update_at timestamptz
);

CREATE TABLE IF NOT EXISTS narrative_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  narrative_id uuid NOT NULL REFERENCES narratives(id),
  cluster_id uuid REFERENCES story_clusters(id),
  kind text NOT NULL,
  change_kind text,
  summary text NOT NULL,
  why_it_matters text NOT NULL DEFAULT '',
  dedupe_key text NOT NULL DEFAULT '',
  evidence_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_ai_speculation boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS story_analyses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cluster_id uuid NOT NULL REFERENCES story_clusters(id),
  analysis_json jsonb NOT NULL,
  model_info text NOT NULL DEFAULT 'heuristic',
  stages_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS editions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  edition_date text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  is_current boolean NOT NULL DEFAULT true,
  status text NOT NULL DEFAULT 'ready',
  generated_at timestamptz NOT NULL DEFAULT now(),
  model_info text NOT NULL DEFAULT 'heuristic',
  warnings_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_fixture boolean NOT NULL DEFAULT false,
  metrics_json jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS edition_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  edition_id uuid NOT NULL REFERENCES editions(id),
  cluster_id uuid REFERENCES story_clusters(id),
  experience text NOT NULL,
  rank integer NOT NULL,
  relevance_score double precision NOT NULL DEFAULT 0,
  ranking_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  analysis_json jsonb NOT NULL
);

CREATE TABLE IF NOT EXISTS notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  kind text NOT NULL DEFAULT 'meaningful_update',
  title text NOT NULL,
  body text NOT NULL,
  read boolean NOT NULL DEFAULT false,
  narrative_id uuid REFERENCES narratives(id),
  dedupe_key text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  meta_json jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS preference_feedback (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  cluster_id uuid REFERENCES story_clusters(id),
  narrative_id uuid REFERENCES narratives(id),
  kind text NOT NULL,
  note text NOT NULL DEFAULT '',
  explanation text NOT NULL DEFAULT '',
  applied_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS eval_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  suite text NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  summary_json jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS pipeline_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_key text NOT NULL,
  status text NOT NULL DEFAULT 'running',
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  metrics_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  error_text text
);

CREATE TABLE IF NOT EXISTS jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_key text NOT NULL,
  kind text NOT NULL,
  status text NOT NULL DEFAULT 'queued',
  attempts integer NOT NULL DEFAULT 0,
  payload_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS llm_usage (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL,
  model text NOT NULL,
  operation text NOT NULL,
  input_tokens_est integer NOT NULL DEFAULT 0,
  output_tokens_est integer NOT NULL DEFAULT 0,
  latency_ms integer NOT NULL DEFAULT 0,
  estimated_cost_usd double precision NOT NULL DEFAULT 0,
  cache_hit boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  meta_json jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS story_chats (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  cluster_id uuid REFERENCES story_clusters(id),
  narrative_id uuid REFERENCES narratives(id),
  stable_story_key text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chat_id uuid NOT NULL REFERENCES story_chats(id),
  role text NOT NULL,
  text text NOT NULL,
  citations_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  modality text NOT NULL DEFAULT 'text',
  audio_url text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS forecasts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cluster_id uuid REFERENCES story_clusters(id),
  narrative_id uuid REFERENCES narratives(id),
  user_id uuid REFERENCES users(id),
  text text NOT NULL,
  horizon text NOT NULL DEFAULT 'near-term',
  status text NOT NULL DEFAULT 'open',
  source text NOT NULL DEFAULT 'signal_analysis',
  created_at timestamptz NOT NULL DEFAULT now(),
  revisited_at timestamptz,
  revisit_note text,
  trend_key text NOT NULL DEFAULT '',
  meta_json jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS horizon_trends (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  stable_key text NOT NULL,
  title text NOT NULL,
  topics_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'emerging',
  entry_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  narrative_id uuid REFERENCES narratives(id),
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS horizon_trend_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trend_id uuid NOT NULL REFERENCES horizon_trends(id),
  edition_id uuid REFERENCES editions(id),
  kind text NOT NULL,
  summary text NOT NULL,
  evidence_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
`;

/**
 * Additive columns for databases that already ran Phase 1 SQL.
 * CREATE TABLE IF NOT EXISTS does not add missing columns on existing tables,
 * so these must run before any index that references them.
 */
const ADD_COLUMNS_SQL = `
ALTER TABLE source_feeds ADD COLUMN IF NOT EXISTS topics_json jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE source_feeds ADD COLUMN IF NOT EXISTS coverage_mode text NOT NULL DEFAULT 'excerpt';
ALTER TABLE source_feeds ADD COLUMN IF NOT EXISTS schedule_minutes integer NOT NULL DEFAULT 60;
ALTER TABLE source_feeds ADD COLUMN IF NOT EXISTS health_json jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE source_feeds ADD COLUMN IF NOT EXISTS last_success_at timestamptz;
ALTER TABLE source_feeds ADD COLUMN IF NOT EXISTS last_error text;
ALTER TABLE source_feeds ADD COLUMN IF NOT EXISTS consecutive_failures integer NOT NULL DEFAULT 0;

ALTER TABLE raw_articles ADD COLUMN IF NOT EXISTS canonical_url text NOT NULL DEFAULT '';
ALTER TABLE raw_articles ADD COLUMN IF NOT EXISTS coverage_mode text NOT NULL DEFAULT 'excerpt';
ALTER TABLE raw_articles ADD COLUMN IF NOT EXISTS freshness_hours double precision;
ALTER TABLE raw_articles ADD COLUMN IF NOT EXISTS provenance_json jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE story_clusters ADD COLUMN IF NOT EXISTS stable_key text NOT NULL DEFAULT '';
ALTER TABLE story_clusters ADD COLUMN IF NOT EXISTS entities_json jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE story_clusters ADD COLUMN IF NOT EXISTS significance_json jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE cluster_articles ADD COLUMN IF NOT EXISTS relation_kind text NOT NULL DEFAULT 'corroboration';

ALTER TABLE story_analyses ADD COLUMN IF NOT EXISTS stages_json jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE editions ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;
ALTER TABLE editions ADD COLUMN IF NOT EXISTS is_current boolean NOT NULL DEFAULT true;
ALTER TABLE editions ADD COLUMN IF NOT EXISTS metrics_json jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE edition_items ADD COLUMN IF NOT EXISTS ranking_json jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE forecasts ADD COLUMN IF NOT EXISTS trend_key text NOT NULL DEFAULT '';
ALTER TABLE forecasts ADD COLUMN IF NOT EXISTS meta_json jsonb NOT NULL DEFAULT '{}'::jsonb;
`;

/**
 * Phase 3 Agent 4 — personalization / durable narrative / chat continuity.
 * Additive + idempotent; safe on Phase 1→2 databases without reset.
 */
const PHASE3_PERSONALIZATION_SQL = `
ALTER TABLE narratives ADD COLUMN IF NOT EXISTS durable_key text NOT NULL DEFAULT '';
ALTER TABLE narratives ADD COLUMN IF NOT EXISTS identity_kind text NOT NULL DEFAULT 'developing_narrative';
ALTER TABLE narratives ADD COLUMN IF NOT EXISTS current_state text NOT NULL DEFAULT '';
ALTER TABLE narratives ADD COLUMN IF NOT EXISTS why_it_matters_now text NOT NULL DEFAULT '';
ALTER TABLE narratives ADD COLUMN IF NOT EXISTS uncertainties_json jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE narratives ADD COLUMN IF NOT EXISTS last_change_kind text;
ALTER TABLE narratives ADD COLUMN IF NOT EXISTS last_change_summary text;

ALTER TABLE narrative_events ADD COLUMN IF NOT EXISTS change_kind text;
ALTER TABLE narrative_events ADD COLUMN IF NOT EXISTS why_it_matters text NOT NULL DEFAULT '';
ALTER TABLE narrative_events ADD COLUMN IF NOT EXISTS dedupe_key text NOT NULL DEFAULT '';
ALTER TABLE narrative_events ADD COLUMN IF NOT EXISTS evidence_json jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE narrative_events ADD COLUMN IF NOT EXISTS is_ai_speculation boolean NOT NULL DEFAULT false;

ALTER TABLE notifications ADD COLUMN IF NOT EXISTS narrative_id uuid;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS dedupe_key text NOT NULL DEFAULT '';

ALTER TABLE story_chats ADD COLUMN IF NOT EXISTS narrative_id uuid;
ALTER TABLE story_chats ADD COLUMN IF NOT EXISTS stable_story_key text NOT NULL DEFAULT '';

ALTER TABLE forecasts ADD COLUMN IF NOT EXISTS narrative_id uuid;

CREATE TABLE IF NOT EXISTS preference_feedback (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  cluster_id uuid REFERENCES story_clusters(id),
  narrative_id uuid REFERENCES narratives(id),
  kind text NOT NULL,
  note text NOT NULL DEFAULT '',
  explanation text NOT NULL DEFAULT '',
  applied_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS narratives_durable_key_idx ON narratives(durable_key);
CREATE INDEX IF NOT EXISTS narrative_events_dedupe_idx ON narrative_events(narrative_id, dedupe_key);
CREATE INDEX IF NOT EXISTS notifications_dedupe_idx ON notifications(user_id, dedupe_key);
CREATE INDEX IF NOT EXISTS story_chats_stable_key_idx ON story_chats(user_id, stable_story_key);
CREATE INDEX IF NOT EXISTS story_chats_narrative_idx ON story_chats(user_id, narrative_id);
`;

/** Constraint relaxations that depend on the table already existing. */
const ALTER_CONSTRAINTS_SQL = `
-- Allow archived edition_items to detach from rebuilt cluster graph while keeping analysis snapshots
ALTER TABLE edition_items ALTER COLUMN cluster_id DROP NOT NULL;
-- Allow story chats to survive cluster rebuilds via narrative_id / stable_story_key
ALTER TABLE story_chats ALTER COLUMN cluster_id DROP NOT NULL;
`;

/**
 * Indexes created only after additive columns exist.
 * Previously `story_clusters_stable_key_idx` and `editions_user_date_version_uidx`
 * ran immediately after CREATE TABLE IF NOT EXISTS, which is a no-op on Phase 1
 * DBs — PostgreSQL 42703 (column does not exist) aborted the migration before
 * ADD COLUMN ran.
 */
const CREATE_INDEXES_SQL = `
CREATE UNIQUE INDEX IF NOT EXISTS raw_articles_url_uidx ON raw_articles(url);
CREATE INDEX IF NOT EXISTS story_clusters_stable_key_idx ON story_clusters(stable_key);
CREATE UNIQUE INDEX IF NOT EXISTS cluster_articles_uidx ON cluster_articles(cluster_id, article_id);
CREATE UNIQUE INDEX IF NOT EXISTS editions_user_date_version_uidx ON editions(user_id, edition_date, version);
CREATE UNIQUE INDEX IF NOT EXISTS jobs_job_key_uidx ON jobs(job_key);
CREATE UNIQUE INDEX IF NOT EXISTS horizon_trends_user_stable_uidx ON horizon_trends(user_id, stable_key);
`;

/** Drop Phase 1 unique(user, date) if present so versioned editions can coexist. */
const DROP_LEGACY_INDEXES_SQL = `
DROP INDEX IF EXISTS editions_user_date_uidx;
`;

/**
 * Phase 4 Agent 5 — research/evidence/cost scaffolding.
 * Additive only: preserves editions, analyses, prefs, follows, chats, llm_usage.
 * Does NOT delete or truncate usage history.
 */
const PHASE4_RESEARCH_SQL = `
CREATE TABLE IF NOT EXISTS evidence_packets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  packet_id text NOT NULL,
  event_id text NOT NULL,
  durable_event_key text NOT NULL DEFAULT '',
  cluster_id uuid REFERENCES story_clusters(id),
  edition_id uuid REFERENCES editions(id),
  packet_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  sufficiency text NOT NULL DEFAULT 'insufficient',
  coverage_label text NOT NULL DEFAULT 'discovery_only',
  research_cost_usd double precision NOT NULL DEFAULT 0,
  research_latency_ms double precision NOT NULL DEFAULT 0,
  cache_hit boolean NOT NULL DEFAULT false,
  workflow_version text NOT NULL DEFAULT 'phase4-v1',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS research_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_key text NOT NULL,
  event_id text NOT NULL,
  idempotency_key text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  plan_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  iteration integer NOT NULL DEFAULT 0,
  cache_hit boolean NOT NULL DEFAULT false,
  cost_usd double precision NOT NULL DEFAULT 0,
  latency_ms double precision NOT NULL DEFAULT 0,
  error text,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS cost_stage_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_id text NOT NULL,
  stage text NOT NULL,
  provider text NOT NULL DEFAULT 'unknown',
  model_or_sku text,
  units double precision NOT NULL DEFAULT 0,
  unit_kind text NOT NULL DEFAULT 'usd_direct',
  estimated_usd double precision NOT NULL DEFAULT 0,
  actual_usd double precision,
  billing_status text NOT NULL DEFAULT 'estimated',
  edition_id uuid REFERENCES editions(id),
  event_id text,
  job_key text,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS research_cache (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cache_key text NOT NULL,
  event_id text NOT NULL DEFAULT '',
  workflow_version text NOT NULL DEFAULT 'phase4-v1',
  provider_config_hash text NOT NULL DEFAULT '',
  packet_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  content_fingerprints_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  invalidated_at timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS evidence_packets_packet_id_uidx ON evidence_packets(packet_id);
CREATE UNIQUE INDEX IF NOT EXISTS research_jobs_job_key_uidx ON research_jobs(job_key);
CREATE UNIQUE INDEX IF NOT EXISTS research_jobs_idempotency_uidx ON research_jobs(idempotency_key);
CREATE INDEX IF NOT EXISTS cost_stage_ledger_stage_idx ON cost_stage_ledger(stage, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS cost_stage_ledger_entry_uidx ON cost_stage_ledger(entry_id);
CREATE UNIQUE INDEX IF NOT EXISTS research_cache_key_uidx ON research_cache(cache_key);

-- Additive source permission columns (Agent 1 fills; unknown until verified)
ALTER TABLE source_feeds ADD COLUMN IF NOT EXISTS source_id text NOT NULL DEFAULT '';
ALTER TABLE source_feeds ADD COLUMN IF NOT EXISTS retrieval_permission text NOT NULL DEFAULT 'unknown';
ALTER TABLE source_feeds ADD COLUMN IF NOT EXISTS ai_processing_permission text NOT NULL DEFAULT 'unknown';
ALTER TABLE source_feeds ADD COLUMN IF NOT EXISTS retention_policy text NOT NULL DEFAULT 'unknown';
`;

export const MIGRATION_STEPS = [
  { name: "create_tables", sql: CREATE_TABLES_SQL },
  { name: "add_columns", sql: ADD_COLUMNS_SQL },
  { name: "alter_constraints", sql: ALTER_CONSTRAINTS_SQL },
  { name: "create_indexes", sql: CREATE_INDEXES_SQL },
  { name: "drop_legacy_indexes", sql: DROP_LEGACY_INDEXES_SQL },
  { name: "phase3_personalization", sql: PHASE3_PERSONALIZATION_SQL },
  { name: "phase4_research", sql: PHASE4_RESEARCH_SQL },
] as const;

type ExecClient = Pick<PGlite, "exec">;

/** Apply Phase 2 schema migrations in dependency-safe order. */
export async function applyMigrations(client: ExecClient): Promise<void> {
  for (const step of MIGRATION_STEPS) {
    await client.exec(step.sql);
  }
}

async function main() {
  const client = await getPGlite();
  await applyMigrations(client);
  console.log(
    "Migrations applied (PGlite, Phase 2 + Phase 3 personalization + Phase 4 research scaffolding).",
  );
  await closeDb();
}

// Only auto-run when executed as the migrate script (tsx src/migrate.ts).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
