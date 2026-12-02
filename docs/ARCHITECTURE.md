# Architecture — Signal

> Phase 2 intelligence engine implemented on the Phase 1 modular monolith. Distinguishes **CONFIRMED** preferences, **ASSUMPTIONS**, and **RECOMMENDATIONS**. Costs and provider terms change; re-verify before purchasing.

**Runtime note:** `apps/*` + `packages/*`. Local DB is embedded **PGlite** (Postgres-compatible Drizzle schema) for zero-config demos; optional `docker-compose.yml` Postgres for cutover experiments. See [DATA_FLOW.md](DATA_FLOW.md), [AI_PIPELINE.md](AI_PIPELINE.md), [PHASE_2.md](PHASE_2.md).

---

## 1. Goals and constraints

**CONFIRMED** engineering objectives: real daily-use product + portfolio; simplicity; maintainability; reliability; testability; security; cost efficiency; no premature scaling.

**RECOMMENDATION** — Start as a **modular monolith**: one Next.js app + one worker process + one PostgreSQL database. Split services only when a measured bottleneck or trust boundary demands it.

### Design principles

1. **Provenance over cleverness** — every factual claim in a briefing should be traceable to stored source material.
2. **Batch-first** — daily (and on-demand) pipelines beat always-on streaming for MVP cost and anxiety profile.
3. **Adapters over lock-in** — news providers behind a narrow interface; LLM providers behind a narrow interface.
4. **Eval as a first-class subsystem** — not a post-launch afterthought.
5. **Boring infrastructure** — prefer managed Postgres and simple cron/queue over bespoke platforms.

---

## 2. Recommended tech stack

| Layer | Recommendation | Rationale | Plausible alternative |
| --- | --- | --- | --- |
| Language | **TypeScript** (end-to-end) | Matches confirmed preference; shared types across UI, API, worker, evals | Python worker only if NLP libs become dominant (not needed for MVP) |
| UI | **React + Next.js (App Router)** | Fast path to authenticated web UI + server actions/route handlers | Remix / plain Vite+Express (more glue) |
| API / server | **Next.js route handlers** + small domain modules | One deployable for portfolio simplicity | Separate Fastify/Express API when worker/API lifecycle diverges hard |
| Worker | **Node.js worker** (same repo, `packages/` or `apps/worker`) | Runs ingest → cluster → summarize jobs | Inngest / Trigger.dev if ops pain appears |
| DB | **PostgreSQL** | Relational fit for users, sources, clusters, citations, eval runs | SQLite only for throwaway prototypes |
| ORM / SQL | **Drizzle ORM** | Thin, SQL-friendly, good migrations story | Prisma (heavier client) / raw `pg` |
| Auth | **Auth.js (NextAuth)** or Clerk | Solo → email magic link; demo → OAuth | Roll-your-own session (avoid) |
| Queue | **Start: DB-backed jobs** (`pg-boss` or `FOR UPDATE SKIP LOCKED`) | No Redis tax until needed | Redis + BullMQ when concurrency/throughput demands |
| LLM | **Provider SDK behind interface** (OpenAI / Anthropic) | Swap models without rewriting pipeline | Local models later for cost experiments |
| Hosting | **Vercel (web) + Railway/Fly (worker + Postgres)** or single Fly/Railway | Cheap enough for solo; clear deploy story | Single VPS (more ops) |
| Testing | **Vitest** + Playwright smoke | Unit for clustering/citation logic; e2e for briefing page | Jest (fine if preferred) |

**ASSUMPTION** — One developer maintains this for months; cognitive load matters more than theoretical throughput.

---

## 3. System overview

```
┌─────────────────────────────────────────────────────────────┐
│                        Next.js App                          │
│  Briefing UI · Interest settings · History · Admin/debug    │
└────────────────────────────┬────────────────────────────────┘
                             │ reads
                             ▼
                      ┌──────────────┐
                      │ PostgreSQL   │
                      │ users, prefs │
                      │ sources,     │
                      │ articles,    │
                      │ clusters,    │
                      │ briefings,   │
                      │ eval_runs    │
                      └──────▲───────┘
                             │ writes
┌────────────────────────────┴────────────────────────────────┐
│                     Pipeline Worker                         │
│  ingest → normalize → cluster → select → summarize → store  │
│  (+ scheduled eval jobs)                                    │
└────────┬───────────────────────────────┬────────────────────┘
         │                               │
         ▼                               ▼
  News adapters                    LLM adapter
  (RSS, GDELT, paid API)           (summarize, label, compare)
```

### Trust boundaries

- **Secrets** (API keys) only in server/worker env — never to the browser.
- **User content** (interests, feedback) treated as private by default.
- **Publisher content** stored as metadata + allowed snippets; link out for full article. Do not redistribute copyrighted full text.

---

## 4. News data providers, licensing, cost bands

**RECOMMENDATION** — MVP ingest = **curated RSS allowlist** + **optional GDELT DOC discovery** + **one paid aggregator only if RSS coverage gaps hurt**. Do not start on NewsAPI Business ($449/mo) unless coverage forces it.

### Provider comparison (approximate; verify before buy)

| Provider | What you get | Licensing / constraints (high level) | Cost band (solo MVP) | Fit |
| --- | --- | --- | --- | --- |
| **Curated RSS** | Titles, links, often summaries from publishers you choose | **Per-feed terms**; many allow personal/non-substitutive use with attribution & link-back; some major publishers restrict commercial aggregation | **$0** + engineering time | **Best MVP backbone** |
| **GDELT** (DOC 2.0 / datasets) | Broad discovery metadata, URLs, tone/themes; not a clean full-text CMS | Open for academic/commercial use with **citation to GDELT**; metadata ≠ license to republish article body | **$0** API; BigQuery query fees if used | Discovery / clustering signals; noisy for polished UX |
| **mediastack** | Headlines API, multi-source | Free tier non-commercial; paid tiers advertise commercial use | **~$25–$100/mo** common small tiers | Cheap paid bootstrap if RSS insufficient |
| **NewsData.io** | Headlines + descriptions; commercial plans | Publish title/description/metadata; **not** full article body / full-size images; attribution required | **~$0 (dev) → ~$200+/mo** | Viable paid option; watch credit math |
| **NewsAPI.org** | Headlines/search aggregator | Free = **dev only** (not staging/prod); ToS restrict republishing copyrighted material / competing DB | **$449/mo** Business floor for production | Convenient but **expensive** for solo MVP |
| **Direct publisher APIs** (e.g. NYT, Guardian) | Higher-quality licensed content | Contractual; often non-trivial cost / application | **$0–$$$$** | Later, for premium depth |

**Critical legal ASSUMPTION to validate with counsel if commercializing:** aggregating headlines + generating transformative summaries with outbound links is a common pattern, but **full-text scraping/republication** and **substituting for the publisher** are the usual failure modes. Signal should summarize from licensed/allowed fields and always send readers to the source.

### Operating cost sketch (solo daily-driver MVP)

Assumptions: ~200–500 articles/day ingested metadata, ~15 clusters summarized, small LLM for labeling, one user, modest hosting.

| Line item | Monthly band | Notes |
| --- | --- | --- |
| Hosting (web + worker + Postgres) | **$5–$40** | Hobby/low tiers; bump if always-on worker |
| News APIs | **$0–$50** (RSS+GDELT) or **$25–$200** (small paid) | Avoid $449 until necessary |
| LLM inference | **~$2–$30** | Cheap model for extract/label; mid model for briefing prose; batch where possible |
| Domains / email / misc | **~$0–$15** | |
| **Total (thrifty)** | **~$10–$80** | Portfolio + personal use |
| **Total (comfortable paid news)** | **~$80–$300** | Still far below NewsAPI Advanced |

**RECOMMENDATION** — Budget psychologically for **<$100/mo** until multi-user demand appears. Instrument token and request usage from day one.

---

## 5. Initial data model (sketch)

**RECOMMENDATION** — Relational schema; UUID PKs; `timestamptz` everywhere; soft-delete sparingly.

### Core entities

```text
users
  id, email, name, created_at, settings_json

interest_profiles
  id, user_id, name, depth ('short'|'standard'), timezone, schedule_cron

interests
  id, profile_id, type ('topic'|'entity'|'exclude'), label, keywords[], weight

source_feeds
  id, kind ('rss'|'gdelt'|'api'), name, config_json, enabled, license_notes

raw_articles
  id, source_feed_id, external_id, url UNIQUE, title, snippet,
  publisher, author, published_at, language, raw_payload_json, content_hash,
  ingested_at

story_clusters
  id, canonical_title, first_seen_at, last_updated_at, fingerprint,
  primary_topics[], status

cluster_articles
  cluster_id, article_id, similarity_score, is_representative

briefings
  id, user_id, profile_id, briefing_date, status, generated_at, model_info

briefing_items
  id, briefing_id, cluster_id, rank, relevance_score,
  summary_md, why_it_matters_md, affect_me_md, framing_md,
  epistemic_blocks_json, citations_json

user_feedback
  id, user_id, briefing_item_id, signal ('more'|'less'|'important'|'dismiss'), created_at

eval_cases / eval_runs / eval_results
  (see EVALUATION_STRATEGY.md)
```

### Citation shape (stored JSON + normalized table optional)

```json
{
  "claim_id": "c1",
  "text": "The committee advanced the bill on Tuesday.",
  "label": "fact",
  "sources": [
    { "article_id": "...", "url": "https://...", "publisher": "Reuters", "quote_span": "..." }
  ]
}
```

**ASSUMPTION** — JSON for epistemic blocks is fine until query patterns demand normalization. Challenge: if evals need SQL analytics early, normalize `citations` sooner.

---

## 6. News processing pipeline

**RECOMMENDATION** — Synchronous stages in one worker, idempotent per `briefing_date` + `content_hash`.

| Stage | Input | Output | Notes |
| --- | --- | --- | --- |
| 1. **Schedule** | Cron / manual | Job row | Per user timezone |
| 2. **Ingest** | Feed configs | `raw_articles` | Dedup by URL + content hash |
| 3. **Normalize** | Raw payloads | Clean title/snippet/publisher/time | Language detect; drop empties |
| 4. **Filter** | Interests + excludes | Candidate set | Keyword/entity match first; embeddings optional later |
| 5. **Cluster** | Candidates | `story_clusters` | Start with URL canonicalization + title similarity (MinHash/Jaccard or cheap embeddings) |
| 6. **Select** | Clusters + interests | Ranked shortlist | Diversity constraint: avoid 10 variants of same outrage |
| 7. **Summarize** | Representative articles’ allowed text | `briefing_items` | Prompt requires citations from provided sources only |
| 8. **Compare** | Multi-source clusters | `framing_md` | Skip if single source |
| 9. **Label** | Summary paragraphs | epistemic labels | Can be same LLM call with structured output |
| 10. **Persist & notify** | Briefing | Ready UI | Optional email later |
| 11. **Eval sample** | Random/stratified items | `eval_runs` | Nightly subset |

### Failure handling

- Partial ingest success still produces a briefing with a **coverage warning**.
- Summarization failures quarantine the cluster; do not invent filler stories.
- Idempotent retries: regenerating a briefing replaces items transactionally.

### Prompting constraint (product-critical)

The summarizer must receive **only** stored article fields (title, snippet, allowed description) and must **refuse** claims not supported by that context. “I don’t have source support for X” is a feature.

---

## 7. Application structure (repo sketch)

```text
apps/web          # Next.js UI + route handlers
apps/worker       # pipeline + eval runner
packages/domain   # types, zod schemas, pure clustering helpers
packages/db       # drizzle schema + migrations
packages/llm      # provider adapters
packages/news     # RSS / GDELT / API adapters
packages/evals    # cases, scorers, reports
```

Monorepo tooling: **pnpm workspaces** + **Turborepo** (optional). Skip Turborepo until build times hurt.

---

## 8. Security baseline (MVP)

- Secrets in env / platform secret store
- Auth on all non-public routes
- Strict outbound link `rel="noopener noreferrer"`
- Rate-limit generate endpoints
- Sanitize Markdown rendering
- No user-uploaded HTML
- Dependency pinning + basic CI (`typecheck`, `test`, `lint`)

---

## 9. What this architecture deliberately does *not* do yet

- Event-driven microservice mesh
- Realtime websocket alert fabric
- Custom vector DB (pgvector can wait until keyword relevance fails)
- Multi-region active-active
- Customer billing

See [DECISIONS.md](DECISIONS.md) for deferred decisions and [ROADMAP.md](ROADMAP.md) for phased delivery.

---

*Proposal — revisit provider pricing and ToS before any paid integration.*
