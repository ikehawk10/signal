# Founder command — controlled Tavily + OpenAI live edition

**Agents must not run this.** Founder-only. Spends paid search + inference budget.

Preserves existing editions, preferences, follows, chats, and usage ledgers (additive pipeline run — does **not** reset the database).

## Envelope

| Stage | Cap | Env |
| --- | --- | --- |
| Paid search (Tavily) | **$1.00** | `SIGNAL_SEARCH_LIMIT_USD=1` |
| Inference (OpenAI) | **$10.00** (existing soft envelope) | `SIGNAL_LLM_SPENDING_LIMIT_USD=10` (default) |

## Prerequisites

- `TAVILY_API_KEY` and OpenAI credentials already configured in the environment (never commit keys).
- DB already migrated/populated from the Phase 4 live baseline — **do not** `rm` `.data` or re-seed unless you intend to wipe local state.
- Review Developer panel after the run for registry/ingestion + research cost stages (not the reader banner).

## Command

```bash
SIGNAL_DATA_MODE=live \
SIGNAL_ALLOW_LIVE_RSS=true \
SIGNAL_LLM_PROVIDER=openai \
SIGNAL_ALLOW_HEURISTIC_FALLBACK=false \
SIGNAL_LLM_SPENDING_LIMIT_USD=10 \
SIGNAL_RESEARCH_ENABLED=true \
SIGNAL_RESEARCH_PROVIDER=tavily \
SIGNAL_SEARCH_ENABLED=true \
SIGNAL_ALLOW_PAID_SEARCH=true \
SIGNAL_ALLOW_PAID_SEARCH_NETWORK=true \
SIGNAL_SEARCH_LIMIT_USD=1 \
SIGNAL_PRIMARY_LIVE=true \
pnpm pipeline:live
```

Equivalent one-liner via the live script (same flags; script already sets live RSS + data mode):

```bash
SIGNAL_LLM_PROVIDER=openai \
SIGNAL_ALLOW_HEURISTIC_FALLBACK=false \
SIGNAL_LLM_SPENDING_LIMIT_USD=10 \
SIGNAL_RESEARCH_ENABLED=true \
SIGNAL_RESEARCH_PROVIDER=tavily \
SIGNAL_SEARCH_ENABLED=true \
SIGNAL_ALLOW_PAID_SEARCH=true \
SIGNAL_ALLOW_PAID_SEARCH_NETWORK=true \
SIGNAL_SEARCH_LIMIT_USD=1 \
SIGNAL_PRIMARY_LIVE=true \
pnpm pipeline:live
```

## What this does / does not do

- **Does:** live RSS ingest, optional live primary connectors, Tavily research under a **$1** search envelope with Drizzle-backed atomic reserve/settle, OpenAI analysis under the **$10** inference envelope.
- **Does not:** attach fixture primary/research evidence to the live edition; reuse fixture research-cache entries; reset the database; raise budgets from content.

## After the run

```bash
pnpm dev
# Briefing → Developer panel · pipeline diagnostics
# Confirm: Corpus = live; Phase 4 funnel research=on; cost stages search ≤ $1
```

Offline/CI remains `pnpm pipeline:fixture` (see [founder-validation.md](./founder-validation.md)).
