# Signal

**Less noise. More understanding.**

Personalized AI news intelligence — a calm modern newspaper that maximizes informedness while minimizing time, sensationalism, anxiety, and media manipulation.

> **Phase 2.1 status:** Local AI via **Ollama + Qwen3 4B** is first-class (`SIGNAL_LLM_PROVIDER=ollama`). Fixture/heuristic path still works. Live Ollama briefing must be validated on the founder machine — the remote agent cannot reach localhost Ollama and does **not** fabricate inference metrics.
>
> **Phase 3:** Shared agent contracts in [`docs/PHASE_3_CONTRACTS.md`](docs/PHASE_3_CONTRACTS.md). Trust notes (citation≠correctness), consumer/DevPanel warning split, expanded `phase3` eval suite. See [`docs/PHASE_3.md`](docs/PHASE_3.md).
>
> **Phase 3.1:** Commercial intelligence via **OpenAI GPT-6.2 Sol** (Responses API, structured outputs, reasoning effort, $10 experiment budget). Explicit opt-in only — agents never initiate paid calls. See [`docs/PHASE_3_1.md`](docs/PHASE_3_1.md).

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

### Local AI (Ollama — recommended)

Requires [Ollama](https://ollama.com) running locally with `qwen3:4b` already pulled (Signal will not auto-download models).

```bash
# .env (from .env.example)
SIGNAL_LLM_PROVIDER=ollama
OLLAMA_BASE_URL=http://localhost:11434
OLLAMA_MODEL=qwen3:4b
OLLAMA_CONCURRENCY=1

pnpm llm:doctor          # connectivity + model check
pnpm llm:smoke           # one structured analyze call
pnpm pipeline:live       # live RSS + Ollama briefing
pnpm llm:benchmark       # wall-clock / tok metrics (local only)
pnpm eval:ollama         # live-model eval suite (optional)
pnpm dev                 # Dev panel shows provider, progress, cache, failures
```

Do **not** expose Ollama publicly. Details + human-review rubric: [docs/PHASE_2_1.md](docs/PHASE_2_1.md).

### Optional paid OpenAI (Phase 3.1 — founder machine)

```bash
# .env — never commit the key
SIGNAL_LLM_PROVIDER=openai
OPENAI_API_KEY=...
OPENAI_MODEL=gpt-6.2-sol
OPENAI_REASONING_EFFORT=medium
SIGNAL_ALLOW_HEURISTIC_FALLBACK=false
SIGNAL_LLM_SPENDING_LIMIT_USD=10

pnpm llm:doctor -- --openai    # auth + budget only (no paid call)
pnpm llm:smoke:openai          # one commercial structured analyze
pnpm llm:compare:commercial    # vs Qwen3 4B + Havana regression
pnpm pipeline:live:openai      # full live edition
```

Details: [docs/PHASE_3_1.md](docs/PHASE_3_1.md). Agents/CI must **not** run paid smoke/compare/live.

With `SIGNAL_LLM_PROVIDER=heuristic` (or unset and no OpenAI key), analysis uses a **clearly labeled DEGRADED heuristic** path. When Ollama/OpenAI is selected, failures are **not** silently replaced by heuristics unless `SIGNAL_ALLOW_HEURISTIC_FALLBACK=true`.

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
pnpm eval:ollama   # optional live Ollama suite (founder machine)
pnpm typecheck
pnpm llm:doctor && pnpm llm:smoke
```

## Documentation

| Doc | Purpose |
| --- | --- |
| [docs/PRODUCT_VISION.md](docs/PRODUCT_VISION.md) | Vision & principles |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Stack & system design |
| [docs/DATA_FLOW.md](docs/DATA_FLOW.md) | Phase 2 data-flow |
| [docs/AI_PIPELINE.md](docs/AI_PIPELINE.md) | Staged analysis / prompts / models |
| [docs/PHASE_2.md](docs/PHASE_2.md) | What shipped, live vs fixture, blockers |
| [docs/PHASE_2_1.md](docs/PHASE_2_1.md) | Ollama local AI setup, rubric, verified vs unverified |
| [docs/PHASE_3_1.md](docs/PHASE_3_1.md) | GPT-6.2 Sol commercial engine, budget, compare harness |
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
