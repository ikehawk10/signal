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
  staged analyze (heuristic | openai) → story_analyses + forecasts
        │
        ▼
  rank + explainInclusion → edition_items.ranking_json
        │
        ▼
  editions (versioned, is_current) → Briefing / Horizon / Discovery / Following
        │
        ├── narrative_events + in-app notifications (+ push intent abstraction)
        ├── pipeline_runs / jobs / llm_usage → DevPanel
        └── story_chats / chat_messages ← grounded Q&A API
```

Fixtures are isolated (`is_fixture`, UI badges) and never presented as live without labels.
