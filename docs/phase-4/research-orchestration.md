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
- `researchEventWithFixture(event)` — CI helper (fixture provider, $0)

Limits enforced: queries/story, results/query, documents, iterations, duration, context chars, provider/edition spend.

## Providers

| Provider | Role | Network |
| --- | --- | --- |
| `fixture` | Required CI path; deterministic Fed/BLS/Reuters/FT corpus | Never |
| `tavily` | Primary paid adapter candidate | Opt-in only |
| `exa` | Optional neural/keyword complement | Opt-in only |
| `manual` / `none` | Fall through to fixture factory | Never |

### Tavily vs Exa (evaluation — no live agent calls)

| Dimension | Tavily | Exa |
| --- | --- | --- |
| News fit | Strong; search + extract oriented to current events | Strong semantic discovery; good for broader context |
| Domain filters | `include_domains` / `exclude_domains` | `includeDomains` / `excludeDomains` |
| Date filters | `days` approximation from `publishedAfter` | `startPublishedDate` / `endPublishedDate` |
| Cost model | Per-request → `search` stage budget | Per-request → `search` stage budget |
| Agent 2 choice | **Implemented as first paid adapter** | Implemented as optional second adapter |

Interface: `ResearchProvider` (`health`, `search` with `allowPaid` + timeout).

Paid search requires **all** of:

1. `SIGNAL_SEARCH_ENABLED` / `SIGNAL_ALLOW_PAID_SEARCH` (budget envelope `searchEnabled`)
2. `SIGNAL_SEARCH_LIMIT_USD` > 0 when spend expected
3. `SIGNAL_ALLOW_PAID_SEARCH_NETWORK=true` (founder network auth)
4. Provider API key (`TAVILY_API_KEY` / `EXA_API_KEY`)
5. Per-call `allowPaid: true` from orchestrator

API keys alone never enable paid network. Agents must not set network auth in CI.

## Jobs / cache / packets

- `research_jobs` contract via `ResearchJobStore` (memory impl + idempotency_key)
- `research_cache` via `MemoryResearchCacheStore` / `FileResearchCacheStore`
  - Key: event + objectives + workflow version + provider config hash
  - Soft invalidation preserves snapshots; material fingerprint change invalidates
- `evidence_packets` via `EvidencePacketStore` (memory impl; Drizzle tables already migrated)

Failed/disabled provider must not destroy a valid edition; orchestrator emits degraded / discovery_only packets.

## Diagnostics

Orchestrator returns funnel fields: `researchQueriesExecuted`, `documentsRetrieved`, `searchUsage`, `cacheHitRates.research`, `stageLatencyMs.research`, `evidenceSufficiency`.

## Status

**Implemented (Agent 2)** — providers (fixture + Tavily/Exa adapters with mocks), planner, bounded orchestrator, packet builder, cache/invalidation, search budget gates. Live paid validation: founder only.
