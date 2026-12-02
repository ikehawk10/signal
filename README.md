# Signal

**Less noise. More understanding.**

Personalized AI news intelligence — a calm modern newspaper that maximizes informedness while minimizing time, sensationalism, anxiety, and media manipulation.

> **Phase 2 status:** Intelligence engine — live-capable acquisition, relation-aware clustering, editorial ranking, single-pass analysis + checklist, evidence integrity, versioned edition snapshots, story chat, expanded evals. Fixture path **verified** with consumer DEGRADED labels. Live LLM **not live-validated** without an API key. No public deploy; no unapproved paid spend.

## Experiences

1. **The Briefing** — finite morning edition (5–10 stories) with what / why / implications, why-included ranking, citations, framing indicators, deliberate end.
2. **The Horizon** — longer-term view with facts vs expert predictions vs AI analysis + forecast register.
3. **Following** — persistent narratives; material updates vs previously reported; in-app notifications + push abstraction.
4. **The Discovery** — 1–2 worldview-expanding / constructive stories (curiosity, not clickbait).
5. **Story chat** — grounded Q&A on a cluster (voice-ready schema; no realtime voice).

## Quick start (local)

```bash
pnpm install
pnpm db:migrate
pnpm db:seed
pnpm pipeline:fixture   # labeled fixture corpus; no API keys required
pnpm dev                # http://localhost:3000
```

Or one shot: `pnpm setup && pnpm dev`.

**Pipeline API guard:** `POST /api/pipeline` is for local single-user use. In production it **requires** `SIGNAL_PIPELINE_TOKEN`.

### Optional live RSS

```bash
SIGNAL_ALLOW_LIVE_RSS=true pnpm pipeline
```

Curated registry feeds; snippets + outbound links only — no paywall bypass.

### Optional LLM

```bash
export OPENAI_API_KEY=...
export OPENAI_MODEL=gpt-4o-mini   # optional
pnpm pipeline:fixture
```

Without a key, analysis uses a **clearly labeled DEGRADED heuristic** single-pass path (checklist is retrospective, not multi-call stages).

### Optional Postgres

```bash
docker compose up -d
# Schema is Postgres-compatible; default runtime remains PGlite unless a driver cutover is wired.
```

## Environment variables

See [`.env.example`](.env.example).

## Monorepo layout

```text
apps/web          Next.js UI (four experiences + preferences + story chat)
apps/worker       ingest → cluster → staged analyze → ranked edition
packages/domain   Zod schemas, clustering, ranking, evidence, security
packages/db       Drizzle schema + PGlite + fixtures + migrations
packages/news     Source registry + concurrent RSS ingest
packages/llm      Provider-agnostic staged analyzer + chat + cost ledger
packages/evals    Golden + hard/adversarial cases + `pnpm eval`
```

## Tests & evals

```bash
pnpm test
pnpm eval          # golden + hard fixture suites → docs/EVAL_RESULTS.md
pnpm typecheck
```

## Documentation

| Doc | Purpose |
| --- | --- |
| [docs/PRODUCT_VISION.md](docs/PRODUCT_VISION.md) | Vision & principles |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Stack & system design |
| [docs/DATA_FLOW.md](docs/DATA_FLOW.md) | Phase 2 data-flow |
| [docs/AI_PIPELINE.md](docs/AI_PIPELINE.md) | Staged analysis / prompts / models |
| [docs/PHASE_2.md](docs/PHASE_2.md) | What shipped, live vs fixture, blockers |
| [docs/COST_LATENCY.md](docs/COST_LATENCY.md) | Cost bands & latency |
| [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md) | Security review |
| [docs/EVALUATION_STRATEGY.md](docs/EVALUATION_STRATEGY.md) | Eval design |
| [docs/EVAL_RESULTS.md](docs/EVAL_RESULTS.md) | Measured results |
| [docs/DECISIONS.md](docs/DECISIONS.md) | Decision log |
| [docs/ROADMAP.md](docs/ROADMAP.md) | Phased plan |
| [docs/screenshots/](docs/screenshots/) | UI screenshots |

## Security notes

- External article text treated as untrusted; injection patterns scrubbed
- SSRF guards on outbound feed URLs; registry allowlist
- Citations must be grounded to provided source URLs
- Secrets stay server-side; fixture/heuristic modes labeled in UI

## License / publishing posture

Personal / portfolio use. Review publisher ToS before commercialization. Do not scrape or republish full article bodies.
