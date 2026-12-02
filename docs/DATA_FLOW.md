# Data flow — Phase 2

```text
SOURCE_REGISTRY / DB source_feeds
        │
        ▼
  ingest (bounded concurrency, retry/backoff, SSRF check)
        │  normalize → canonical URL → coverage mode → provenance
        ▼
  raw_articles (dedupe by URL)
        │
        ▼
  cluster (title + entities + time + topics; relation kinds; stable_key)
        │
        ▼
  single-pass analyze (heuristic | openai) → story_analyses + forecasts
        │   checklist rows marked single_pass_checklist
        ▼
  rank + explainInclusion (incl. relationKinds) → edition_items.ranking_json
        │
        ▼
  editions (versioned, is_current) → Briefing / Horizon / Discovery / Following
        │
        ├── on regen: prior editions archived with item snapshots; cluster_ids detached
        ├── narrative_events + in-app notifications (+ push intent abstraction)
        ├── pipeline_runs / jobs / llm_usage → DevPanel
        └── story_chats / chat_messages ← grounded Q&A API
```

Fixtures and live corpora are not co-ingested in one run. Fixture/DEGRADED labels appear on consumer edition banners, not only DevPanel.
