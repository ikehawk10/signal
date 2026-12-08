# LangSmith pricing, retention, and operational cost notes

> Vendor pricing changes; verify on [langchain.com/pricing](https://www.langchain.com/pricing) before budgeting. Figures below reflect public list pricing reviewed **2026-12** (Developer / Plus cloud).

## Plans (list)

| Plan | Seat | Included base traces / mo | Overage (approx.) |
| --- | ---: | ---: | --- |
| Developer | $0 (1 seat) | 5,000 | ~$5 / 1,000 base traces (0.005 LSU) |
| Plus | $39 / seat | 10,000 / org | Same overage model |
| Enterprise | Custom | Custom | Custom |

LSU = LangChain Standard Unit ≈ $1 list.

## Retention

| Tier | Cloud retention | Notes |
| --- | --- | --- |
| Base | **14 days** | Default cheap debug window |
| Extended | **180 days** | Upgrade surcharge (~0.0025 LSU / trace on Developer/Plus) |

Auto-upgrades (feedback, some evals) can move traces to extended retention and **increase bill**. Disable extended retention in workspace settings if Lab traces should stay base-only.

## Signal operational guidance

1. **Keep tracing off by default** — Lab accidents should not flood Plus overage
2. Use **separate projects**: `signal-lab`, `signal-development`, `signal-production`
3. Prefer **base retention** for Lab debugging; extend only traces with human labels
4. Payload caps + redaction reduce both risk and stored bytes (does not change per-trace list price, but keeps exports safer)
5. **Signal ledgers remain spend truth** for OpenAI / Tavily — LangSmith fees are a separate observability line item
6. Do not enable LLM-as-judge until founder authorizes; judge runs create additional model spend **and** may extend trace retention

## Rough Lab estimate (illustrative)

A single 8-story V2 Lab edition might produce on the order of **1 root + 8 story trees × ~15 spans ≈ ~100+ runs**, but LangSmith bills **traces** (root executions), not every span. Still: high Lab iteration volume can exhaust the free 5k Developer allotment — monitor usage in the LangSmith billing UI.

## Related Signal docs

- `docs/COST_LATENCY.md` — product inference/search latency
- Lab combined ceilings — `SIGNAL_LAB_COMBINED_LIMIT_USD` (unchanged by LangSmith)
