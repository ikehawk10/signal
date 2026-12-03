# Research orchestration design (Agent 2)

Contracts: `packages/domain/src/phase4/research.ts`, evidence packets, cost stages `search`/`retrieval`.

Implementation: `packages/llm/src/research/**`.

## Bounded workflow

```text
Event selected → missing info → queries → permitted search → retrieve
  → dedupe → sufficiency → limited follow-up → evidence packet
```

Enforce `ResearchBounds` / `DEFAULT_RESEARCH_BOUNDS`. Terminate predictably. No unrestricted browsing agent.

Entry points:

- `createResearchPlan(event)` — event-adaptive objectives/queries (counterevidence by default)
- `ResearchOrchestrator.researchEvent(event)` — bounded execution + packet persistence
- `researchEventWithFixture(event)` — CI helper (explicit fixture provider only)

Limits enforced: queries/story, results/query, documents, iterations, duration, context chars, provider/edition spend.

## Providers

| Provider | Role | Network |
| --- | --- | --- |
| `fixture` | Explicit CI path only | Never |
| `tavily` | Primary paid adapter | Opt-in + key + network auth |
| `exa` | Optional complement | Opt-in + key + network auth |
| `DisabledResearchProvider` | Missing auth/keys/unknown id | Never |

**No silent fixture fallback.** Selecting `tavily`/`exa` without authorization yields `DisabledResearchProvider` and a degraded/discovery_only packet — never synthetic fixture evidence labeled as live research.

### Tavily vs Exa

| Dimension | Tavily | Exa |
| --- | --- | --- |
| News fit | Strong | Strong semantic discovery |
| Agent 2 choice | First paid adapter | Optional second |

Paid search requires **all** of: search stage opt-in, limit > 0 when spending, `SIGNAL_ALLOW_PAID_SEARCH_NETWORK`, API key, per-call `allowPaid`.

## Budgets (pre-dispatch reservation)

1. Provider-specific worst-case estimates (`cost-estimates.ts`), including retries.
2. **Atomic reserve** on shared `ResearchBudgetTracker` / `CostLedgerStore` **before** health or search network I/O.
3. Health checks are treated as potentially billable.
4. Settle with `confirmed` | `failed_unknown` | `failed_no_charge` | `ambiguous` | `rate_limited` | `credits_exhausted` — never assume failed calls cost $0.
5. Concurrent jobs **must share** one tracker/ledger so they cannot each spend the full envelope.
6. File-backed `FileCostLedgerStore` preserves history (append/status transition only; never truncate).

Inference $10 envelope remains separate.

## Evidence quality (conservative)

- Retrieval **never** sets `sufficiency: sufficient` or `coverageLabel: fully_researched`.
- Coverage completeness ≠ factual verification (unresolved question always notes claim-verification).
- Publisher/independence counts do not imply evidentiary support.
- `conflictingEvidence` requires **textual disagreement markers**, not merely a counterevidence-oriented query. Query objectives remain in `queriesExecuted`.

## Cache / idempotency freshness

- Live cache hit only when entry is non-invalidated and within freshness window.
- Material change / explicit invalidation / expiry **bypass** completed-job idempotent replay (`idempotency_bypass_stale_cache`).
- Soft invalidation preserves historical snapshots.

## HTTP hardening

Research `fetchJson`: `assertSafeOutboundUrl`, manual redirects with cap, max response bytes (security policy default 2MB), bounded retries (`hardMaxAttempts`).

**Coordinate with Agent 1:** shared `guardedFetch` extraction remains **Agent 5 tip-integration** once Agent 1’s feed helper lands; research currently mirrors the same SSRF/redirect/size controls.

## Status

**Implemented (Agent 2, PR #18 follow-up)** — budget reservation, durable shared ledger, conservative sufficiency, conflict markers, cache freshness, disabled provider, HTTP hardening, regression tests.

### Remaining for Agent 5 tip integration

- Wire `CostLedgerStore` → Drizzle `cost_stage_ledger` (and packet/job/cache tables) in worker
- `pipeline.ts` research stage hook + DevPanel metrics population
- Shared `guardedFetch` with Agent 1 discovery fetch
- Live Tavily/Exa founder validation (blocked for agents)
