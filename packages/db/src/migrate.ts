import { getPGlite, closeDb } from "./client.js";

const SQL = `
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
  license_notes text NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS raw_articles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_feed_id uuid REFERENCES source_feeds(id),
  external_id text NOT NULL,
  url text NOT NULL,
  title text NOT NULL,
  snippet text NOT NULL DEFAULT '',
  publisher text NOT NULL,
  author text,
  published_at timestamptz,
  language text NOT NULL DEFAULT 'en',
  raw_payload_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  content_hash text NOT NULL,
  topics jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_fixture boolean NOT NULL DEFAULT false,
  ingested_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS raw_articles_url_uidx ON raw_articles(url);

CREATE TABLE IF NOT EXISTS story_clusters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  canonical_title text NOT NULL,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_updated_at timestamptz NOT NULL DEFAULT now(),
  fingerprint text NOT NULL,
  primary_topics jsonb NOT NULL DEFAULT '[]'::jsonb,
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
  is_representative boolean NOT NULL DEFAULT false
);
CREATE UNIQUE INDEX IF NOT EXISTS cluster_articles_uidx ON cluster_articles(cluster_id, article_id);

CREATE TABLE IF NOT EXISTS narratives (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  topics jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_material_update_at timestamptz
);

CREATE TABLE IF NOT EXISTS narrative_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  narrative_id uuid NOT NULL REFERENCES narratives(id),
  cluster_id uuid REFERENCES story_clusters(id),
  kind text NOT NULL,
  summary text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS story_analyses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cluster_id uuid NOT NULL REFERENCES story_clusters(id),
  analysis_json jsonb NOT NULL,
  model_info text NOT NULL DEFAULT 'heuristic',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS editions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  edition_date text NOT NULL,
  status text NOT NULL DEFAULT 'ready',
  generated_at timestamptz NOT NULL DEFAULT now(),
  model_info text NOT NULL DEFAULT 'heuristic',
  warnings_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_fixture boolean NOT NULL DEFAULT false
);
CREATE UNIQUE INDEX IF NOT EXISTS editions_user_date_uidx ON editions(user_id, edition_date);

CREATE TABLE IF NOT EXISTS edition_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  edition_id uuid NOT NULL REFERENCES editions(id),
  cluster_id uuid NOT NULL REFERENCES story_clusters(id),
  experience text NOT NULL,
  rank integer NOT NULL,
  relevance_score double precision NOT NULL DEFAULT 0,
  analysis_json jsonb NOT NULL
);

CREATE TABLE IF NOT EXISTS notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  kind text NOT NULL DEFAULT 'meaningful_update',
  title text NOT NULL,
  body text NOT NULL,
  read boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  meta_json jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS eval_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  suite text NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  summary_json jsonb NOT NULL DEFAULT '{}'::jsonb
);
`;

async function main() {
  const client = await getPGlite();
  await client.exec(SQL);
  console.log("Migrations applied (PGlite).");
  await closeDb();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
