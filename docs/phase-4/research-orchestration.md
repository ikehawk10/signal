# Research orchestration design (Agent 2)

Contracts: `packages/domain/src/phase4/research.ts`, evidence packets, cost stages `search`/`retrieval`.

## Bounded workflow

```text
Event selected → missing info → queries → permitted search → retrieve
  → dedupe → sufficiency → limited follow-up → evidence packet
```

Enforce `ResearchBounds` / `DEFAULT_RESEARCH_BOUNDS`. Terminate predictably. No unrestricted browsing agent.

## Providers

- Interface: `ResearchProvider` (fixture required in CI; Tavily/Exa optional)
- Paid search: explicit env opt-in + independent budget (not inference $10)
- Agents: no paid API calls without founder auth

## Jobs / cache

- `research_jobs` — idempotency_key, retries, resumption
- `research_cache` — event + fingerprints + workflow version + provider hash
- Failed provider must not destroy a valid edition; label degraded coverage

## Status

**Partial** — contracts + tables ready; orchestration implementation owned by Agent 2.
