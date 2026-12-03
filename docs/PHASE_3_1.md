# Phase 3.1 — Commercial Intelligence Engine

## Goal

Integrate **OpenAI GPT-6.2 Sol** (Responses API) as Signal’s primary commercial intelligence engine for a focused model-quality experiment, while preserving **Ollama + Qwen3 4B** as a first-class local alternative.

This is **not** a broad product phase — it is a controlled comparison of intelligence quality under identical editorial instructions and frozen source material.

## What shipped

| Area | Status |
| --- | --- |
| OpenAI Responses API (`/v1/responses`) | Implemented |
| Native structured outputs (`json_schema` + `strict: true`) | Implemented |
| `OPENAI_REASONING_EFFORT` (default `medium`) | Implemented |
| Ollama compatibility preserved | Implemented |
| Explicit paid authorization (`SIGNAL_LLM_PROVIDER=openai` + key) | Implemented |
| No silent heuristic / paid-model fallback | Implemented |
| Refusals, incomplete, 429/5xx retries, timeouts | Implemented (mocked CI) |
| Persistent usage accounting + $10 experiment budget | Implemented |
| Pre-dispatch cost reservation | Implemented |
| Edition metrics: tokens, cost, cache savings, latency, validation fails | Implemented |
| Compare harness + Havana Syndrome regression fixture | Implemented |
| Doctor / smoke / commercial commands | Implemented |
| Live paid inference from agent VM | **Forbidden** — founder only |

## Pricing (experiment list rates)

| Token class | USD / MTok |
| --- | ---: |
| Input | $2.00 |
| Cached input | $0.10 |
| Output (includes reported reasoning tokens billed as output) | $10.00 |

Cumulative soft ceiling: `SIGNAL_LLM_SPENDING_LIMIT_USD=10` (default). Before each paid dispatch Signal reserves estimated worst-case cost; if remaining budget is insufficient the call is refused (no silent substitute).

## Verified in agent environment

- Mocked Responses API unit tests (auth gate, structured body, refusal, 429 retry, budget block, analyze path).
- Typecheck + unit tests + fixture evals (no `OPENAI_API_KEY` used for live calls).
- Provider selection / Ollama path unchanged for local development.

## Unverified here (founder machine only)

- Live GPT-6.2 Sol quality vs Qwen3 4B on identical fixtures.
- Real latency, cache hit rates, and spend under the $10 cap.
- Subjective rubric scores (depth, framing, forecast attribution).

## Local setup (founder)

```bash
cp .env.example .env
# Set:
# SIGNAL_LLM_PROVIDER=openai
# OPENAI_API_KEY=...          # never commit
# OPENAI_MODEL=gpt-6.2-sol
# OPENAI_REASONING_EFFORT=medium
# SIGNAL_ALLOW_HEURISTIC_FALLBACK=false
# SIGNAL_LLM_SPENDING_LIMIT_USD=10

pnpm install
pnpm llm:doctor -- --openai     # auth + budget probe only (no paid call)
pnpm llm:smoke:openai           # one paid structured analyze
pnpm llm:compare:commercial     # Qwen3 4B vs GPT-6.2 Sol + Havana regression
pnpm pipeline:live:openai       # full live edition (preserves prior edition until swap)
```

### Commands cheat-sheet

| Intent | Command |
| --- | --- |
| Commercial smoke | `pnpm llm:smoke:openai` |
| Controlled comparison | `pnpm llm:compare:commercial` |
| Full live edition | `pnpm pipeline:live:openai` |
| Offline / CI | `pnpm typecheck && pnpm test && pnpm eval` |

## Intelligence quality experiment

Evaluate GPT-6.2 Sol vs Qwen3 4B on:

1. Factual accuracy / unsupported claims  
2. Depth and context  
3. Uncertainty handling  
4. Cross-source synthesis  
5. Media framing discipline  
6. Forecast attribution  
7. Structured output reliability  
8. Latency and cost  

**Havana Syndrome regression:** disputed etiology must not be labeled established fact; symptoms/investigation status may be reported as sourced claims.

**Hard rule:** a stronger model does **not** remove the need for source material and evidence verification. Citation validity ≠ truth.

## Safety invariants

- Paid inference requires explicit `SIGNAL_LLM_PROVIDER=openai` **and** `OPENAI_API_KEY`.
  An API key alone never selects the paid provider.
- Failures never silently fall back to heuristics or another paid model.
- `SIGNAL_ALLOW_HEURISTIC_FALLBACK` defaults off for AI providers (example sets `false`).
- Cumulative spend persists across compare rows, smoke tests, full editions, and process restarts.
  Production CLIs must **not** call test-only ledger resets (`resetCostLedgerForTests`).
  Compare reporting uses in-memory run-level ledger deltas only.
- If `.data/signal/llm-usage.json` is corrupt or unreadable, Signal **fails closed**:
  remaining budget is treated as `$0` and paid dispatch is refused (the corrupt file is not overwritten with zeros).
- Agents must not initiate paid requests; CI uses mocks only.
- Existing editions / narrative rows remain readable across provider swaps (edition versioning unchanged).

## Limitations

- The local JSON usage ledger is a **soft single-user cap**, not a multi-process hard lock.
  Concurrent workers sharing the same file can race; do not treat it as distributed accounting.
- Reasoning tokens are reported when the API returns them; billed via output pricing.
- Live commercial quality is founder-judged; agents do not fabricate scores.
