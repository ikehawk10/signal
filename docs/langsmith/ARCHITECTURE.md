# LangSmith observability architecture (Signal)

Signal uses the **official `langsmith` TypeScript SDK only** (no LangChain / LangGraph). Tracing is an **opt-in, fail-open** observability layer around Briefing Lab and the V2 investigative agent.

## Goals

- Diagnose agent failures (e.g. director schema rejection) from a trace without another paid run
- Compare V1 vs V2 experiments and editorial quality
- Keep Signal’s **cost ledger authoritative** — LangSmith never enforces budgets or double-counts spend

## Hierarchy

```
edition                          (LANGSMITH_SPAN.edition)
├── story_selection_prioritization
├── story                        (per slate item)
│   └── investigative_agent_run  (V2)
│       ├── director_decision    (llm)
│       ├── structured_output_validation  (on Zod failure)
│       ├── recovery_attempt
│       ├── research_question_generation / tavily_search / tavily_extract /
│       │   primary_source_discovery / evidence_evaluation / …
│       ├── narrative_generation
│       ├── semantic_claim_verification
│       └── publish_hold_decision
└── editorial_review
```

Parent/child linkage is preserved via `trace_id` + `parent_run_id` on every posted run.

## Module map

| Path | Role |
| --- | --- |
| `packages/llm/src/langsmith/config.ts` | Env config; tracing **off by default** |
| `packages/llm/src/langsmith/redact.ts` | Secret scrubbing, source/model I/O gates, payload caps |
| `packages/llm/src/langsmith/transport.ts` | SDK / mock / noop transports; bounded timeouts |
| `packages/llm/src/langsmith/tracer.ts` | Hierarchical `SignalTracer` / `SignalSpan` |
| `packages/llm/src/langsmith/instrumentation.ts` | Stage helpers + validation/recovery/budget events |
| `packages/llm/src/langsmith/metadata.ts` | Cost/perf metadata (observational only) |
| `packages/evals/src/langsmith/` | Deterministic / human / optional judge evaluators |

## Fail-open contract

1. LangSmith outages, timeouts, or SDK errors are **swallowed**
2. Tracing **cannot** bypass spending, execution, or publication guardrails
3. Disabled tracing (`LANGSMITH_TRACING` unset/false) sends **nothing** externally
4. Tests use `MockLangSmithTransport` / injected recording SDK clients only — no live export in CI
5. Delivery is **async and bounded**: `startSpan` / `end` enqueue sends and return immediately; `flush(timeoutMs)` waits at most a hard deadline so telemetry outages cannot burn agent execution budget. Queue overflow drops events rather than blocking.
6. `dotted_order` is produced via the official SDK `convertToDottedOrderFormat` (RunTree semantics) — never a hand-rolled `uuid.NNNNNN` format.

## Redaction contract

Every exported field is redacted before send — including `inputs`, `outputs`, `error`, and `extra.metadata`. Source-content keys (`body`, `excerpt`, `content`, …) are omitted even when `LANGSMITH_ALLOW_MODEL_IO=true`; model I/O never bypasses source restrictions. When model I/O export is **disabled**, omitted prompt fields carry **no raw preview**. Zod rejected-value summaries never include string previews. Error strings scrub secrets and long quoted/fenced blocks that commonly embed source.

## Cost authority

Trace metadata may include observational `inferenceCostUsd`, `tavilySearchCostUsd`, and `tavilyExtractCostUsd`, always tagged `costAuthority: "signal_ledger"`. Enforcement remains in Signal’s usage store + research ledgers.

## Coordination note (director contract worker)

This branch is **stacked on** [#34](https://github.com/ikehawk10/signal/pull/34) (`cursor/fix-lab-v2-director-contract-cloud-f594`), which adds correlated tool/args contracts, bounded schema repair, and host diagnostics.

LangSmith attaches via:

- `onValidationEvent` (including `recovered: true`, optional `tool`, `attemptedTool`, `repairDeniedReason`)
- Host toolTrace diagnostics already recorded by #34
- Agent recovery / HOLD spans

No competing rewrite of the director contract registry. Combined-budget reservation for director initial + repair calls remains owned by #34.
