# Phase 2.1 — Local AI with Ollama

## Goal

Make **Ollama + Qwen3 4B** Signal’s default local development AI provider so a real daily briefing can be generated from live news without paid API access.

## What shipped

| Area | Status |
| --- | --- |
| `SIGNAL_LLM_PROVIDER=ollama\|openai\|heuristic` | Implemented |
| Native Ollama `/api/chat` + explicit JSON Schema `format` + `think: false` | Implemented |
| Zod validation + no silent heuristic substitute | Implemented |
| Compact prompts, shortlist, sequential concurrency, persistent cache | Implemented |
| Pipeline progress file + DevPanel live status | Implemented |
| Doctor / smoke / benchmark CLIs | Implemented |
| Mocked Ollama unit tests | Implemented (CI) |
| Live Ollama inference on founder machine | **Founder-side only** — agent cannot reach localhost:11434 |
| Live performance numbers (TTFT, tok/s, full briefing time) | **Not fabricated** — run `pnpm llm:benchmark` locally |

## Verified in agent environment

- Provider selection, OpenAI auth gate, Ollama health/chat client (mocked fetch).
- Analyze/chat paths refuse silent heuristic fallback when `SIGNAL_LLM_PROVIDER=ollama`.
- Cache fingerprints include provider, model, prompt version, and source content.
- Shortlist before analysis; progress write/read; schema coerce for partial 4B JSON.
- Existing heuristic fixture evals + unit tests + typecheck (see CI / local run).

## Unverified here (founder must run)

- Connectivity to founder’s Ollama / `qwen3:4b`.
- Real JSON success rate, retries, tok/s, wall-clock briefing time.
- Subjective insight quality of live briefings (use rubric below).

## Setup (founder MacBook)

```bash
# 1. Ollama already installed; ensure model present
ollama serve   # if not already running
ollama list    # confirm qwen3:4b
# ollama pull qwen3:4b   # only if missing — do not auto-download from Signal

# 2. Configure Signal (no code edits required)
cp .env.example .env
# ensure:
# SIGNAL_LLM_PROVIDER=ollama
# OLLAMA_BASE_URL=http://localhost:11434
# OLLAMA_MODEL=qwen3:4b
# OLLAMA_CONCURRENCY=1

# 3. Doctor + smoke
pnpm install
pnpm llm:doctor
pnpm llm:smoke

# 4. Live briefing (preserves prior edition until new one is current)
pnpm pipeline:live
# or: SIGNAL_LLM_PROVIDER=ollama SIGNAL_ALLOW_LIVE_RSS=true pnpm pipeline

# 5. UI
pnpm dev   # open Briefing; expand Developer panel for provider/progress

# 6. Optional measurements & evals
pnpm llm:benchmark 3
pnpm eval:ollama
```

**Do not** expose Ollama publicly for remote agent testing.

## Human-review rubric (insight, not just structure)

Score each briefing story 0–2 and note examples:

1. **Grounding** — Claims match titles/snippets; no invented experts or affiliations.
2. **Epistemic hygiene** — Facts vs claims vs interpretation vs forecasts separated.
3. **Why it matters** — Concrete stakes, not generic filler.
4. **Implications** — Specific watchpoints; admits insufficient evidence when true.
5. **Media intelligence** — Observable framing differences only; no lean-from-sentiment.
6. **Horizon** — Attributed forecasts only; uncertainty explicit.
7. **Discovery** — Curious/constructive without clickbait.
8. **Chat** — Answers stay inside provided analysis/sources.
9. **Honesty under failure** — If model fails, UI shows AI failure — not fake success.

Acceptance: majority of stories ≥1 on grounding + why-it-matters + epistemic hygiene; zero invented expert quotes.

## Design notes

- **Single-pass analysis** kept; checklist stages are retrospective labels, not extra model calls.
- **Shortlist** analyzes briefing+horizon+discovery budget, not every cluster.
- **Structured output**: Ollama `format` receives an explicit JSON Schema (not generic JSON mode). Prompts require `implications`/`whatHappened`/`whyItMatters` as strings; coerce joins equivalent array forms before strict Zod.
- **Cache** under `.data/signal/llm-cache` (override with `SIGNAL_LLM_CACHE_DIR`). Only Zod-validated responses are written; `LLM_CACHE_SCHEMA_VERSION` invalidates legacy/poisoned entries.
- **Bounded repair**: one corrective Ollama call on Zod failure; no silent heuristic substitute.
- **CLI env**: doctor/smoke/benchmark/pipeline/eval load root `.env` / `.env.local` (shell env wins).
- **Paid OpenAI** only when `SIGNAL_LLM_PROVIDER=openai` and `OPENAI_API_KEY` set.
- Explicit heuristic after AI failure only if `SIGNAL_ALLOW_HEURISTIC_FALLBACK=true`.

## Remaining blockers

1. Founder-side live run on Intel MacBook (CPU latency may be high — concurrency=1 by design).
2. Optional: stream TTFT metrics once streaming UX is desired (benchmark notes wall/eval + Zod `jsonOk` today).
3. Quality tuning of compact prompts after first real briefing review.
