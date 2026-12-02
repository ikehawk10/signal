# Signal

**Less noise. More understanding.**

Personalized AI news intelligence — a calm modern newspaper that maximizes informedness while minimizing time, sensationalism, anxiety, and media manipulation.

> **Phase 1 status:** Locally runnable modular monolith with all four experiences, RSS/fixture ingest pipeline, media-intelligence indicators, personalization, automated tests, and an eval harness. No public deploy; no paid services required for the demo path.

## Experiences

1. **The Briefing** — finite morning edition (5–10 stories) with what / why / implications, citations, framing indicators, and a deliberate end.
2. **The Horizon** — longer-term view with facts vs expert predictions vs AI analysis kept apart.
3. **Following** — persistent narratives; material updates vs previously reported; in-app meaningful-update notifications.
4. **The Discovery** — 1–2 overlooked / constructive stories outside usual interests (curiosity, not clickbait).

## Quick start (local)

```bash
pnpm install
pnpm db:migrate
pnpm db:seed
pnpm pipeline:fixture   # labeled fixture corpus; no API keys required
pnpm dev                # http://localhost:3000
```

Or one shot: `pnpm setup && pnpm dev`.

**Note:** Phase 1 uses embedded PGlite (Postgres-compatible). Prefer regenerating editions via **Preferences → Regenerate** (or `POST /api/pipeline`) while the web server is running. If you run `pnpm pipeline` in another process, the UI reopens the DB via a refresh stamp; if anything looks stale, restart `pnpm dev`.

**Pipeline API guard:** `POST /api/pipeline` is for local single-user use. In `NODE_ENV=development` it is open; in production it **requires** `SIGNAL_PIPELINE_TOKEN` and header `x-signal-pipeline-token`. Do not publicly deploy this endpoint ungated.

### Optional live RSS

```bash
SIGNAL_ALLOW_LIVE_RSS=true pnpm pipeline
```

Uses curated allowlisted feeds (Reuters/NPR/BBC/Guardian metadata). Snippets + outbound links only — no paywall bypass, no full-text republication.

### Optional LLM

```bash
export OPENAI_API_KEY=...
export OPENAI_MODEL=gpt-4o-mini   # optional
pnpm pipeline:fixture
```

Without a key, analysis uses a **clearly labeled heuristic** path. Never presents simulated news as real without fixture badges.

## Environment variables

See [`.env.example`](.env.example).

| Variable | Purpose |
| --- | --- |
| `SIGNAL_DATA_DIR` | PGlite data directory (default `.data/signal`) |
| `DATABASE_URL` | Reserved for future Postgres cutover (schema already Postgres-compatible) |
| `OPENAI_API_KEY` / `OPENAI_MODEL` | Optional summarization |
| `SIGNAL_USER_EMAIL` / `SIGNAL_USER_NAME` | Single-user identity |
| `SIGNAL_ALLOW_LIVE_RSS` | `true`/`false` |
| `SIGNAL_DATA_MODE` | `fixture` \| `live` \| `auto` |

## Monorepo layout

```text
apps/web          Next.js UI (four experiences + preferences)
apps/worker       ingest → cluster → analyze → edition pipeline
packages/domain   Zod schemas, clustering, personalization, security
packages/db       Drizzle schema + PGlite runtime + fixtures
packages/news     RSS adapter + normalize
packages/llm      LLM/heuristic analyzer with grounded citations
packages/evals    Golden cases + scorers + `pnpm eval`
```

## Tests & evals

```bash
pnpm test          # Vitest unit/integration
pnpm eval          # Layer A/B structural + grounding evals → docs/EVAL_RESULTS.md
pnpm typecheck
```

Latest recorded eval pass rate and methodology: [docs/EVAL_RESULTS.md](docs/EVAL_RESULTS.md).

## Documentation

| Doc | Purpose |
| --- | --- |
| [docs/PRODUCT_VISION.md](docs/PRODUCT_VISION.md) | Vision & principles |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Stack, pipeline, providers, costs |
| [docs/PHASE_1.md](docs/PHASE_1.md) | What shipped, limitations, costs, open questions |
| [docs/EVALUATION_STRATEGY.md](docs/EVALUATION_STRATEGY.md) | Eval design |
| [docs/EVAL_RESULTS.md](docs/EVAL_RESULTS.md) | Measured results |
| [docs/DECISIONS.md](docs/DECISIONS.md) | Decision log (D1–D3 superseded for Phase 1) |
| [docs/ROADMAP.md](docs/ROADMAP.md) | Phased plan |
| [docs/screenshots/](docs/screenshots/) | UI screenshots |

## Phase 1 product decisions (supersede open D1–D3)

- **Single-user first** with schema boundaries for multi-user later
- **RSS / permitted feeds first** (+ labeled fixtures)
- **Bias / framing indicators required** (documented lean or explicit `unknown`; lean ≠ reliability)

## Security notes

- External article text treated as untrusted; injection patterns scrubbed before analysis
- Citations must be grounded to provided source URLs
- Secrets stay server-side; fixture/heuristic modes are labeled in UI

## License / publishing posture

Personal / portfolio use. Review publisher ToS before commercialization. Do not scrape or republish full article bodies.
