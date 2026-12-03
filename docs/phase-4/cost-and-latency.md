# Phase 4 — Cost and latency

## Inference experiment (preserved)

- Soft ceiling: `SIGNAL_LLM_SPENDING_LIMIT_USD=10` (default)
- Model: GPT-6.2 Sol list rates ($2 / $0.10 cached / $10 per MTok)
- Ollama local ≈ $0 API
- **Do not increase** inference budget without founder authorization
- **Do not delete** usage history (`llm_usage`, persistent JSON ledger)

## Staged accounting (new)

| Stage | Default enabled | Default limit | Notes |
| --- | --- | --- | --- |
| inference | yes | $10 | Existing commercial experiment |
| search | **no** | $0 | Explicit opt-in |
| discovery (paid) | **no** | $0 | RSS/GDELT free paths OK |
| retrieval | tied to search | — | |
| embeddings | only if limit > 0 | $0 | |
| verification | only if limit > 0 | $0 | Deterministic verify is free |
| chat | only if limit > 0 | $0 | |

Ledger: `cost_stage_ledger` (append-only) + domain helpers in `phase4/cost-accounting.ts`.

Distinguish `credits_exhausted` vs `rate_limited` via `billingStatus`.

## Misleading label fix

Pipeline cost band logs previously said `gpt-4o-mini estimate` while estimates used Sol rates. Logs now say **gpt-6.2-sol experiment list rates**.

## Latency targets (engineering, not claimed)

- Daily edition preferably under 5 minutes — report tradeoffs; do not sacrifice accuracy solely for latency
- Initial model inference cost target under ~$0.30/edition (measure separately from search)
- Stage latency fields: `DiagnosticsFunnel.stageLatencyMs` / `PipelineMetrics.phase4.stageLatencyMs`
