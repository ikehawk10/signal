# Phase 3 — Shared contracts (compact)

> Full detail: [phase-3/architecture-contracts.md](./phase-3/architecture-contracts.md). Store copy: Project `internal/phase-3/contracts.md`.

**Baseline PR:** [#12](https://github.com/ikehawk10/signal/pull/12) · branch `cursor/phase-3-agent5-trust-integration`

## Ownership

| Agent | Owns | Must not rewrite |
| --- | --- | --- |
| **1** News | `packages/news/**`, Briefing ranking/selection | LLM prompts; eval harness; banner policy |
| **2** AI | `packages/llm/**` | Registry URLs; domain trust ownership |
| **3** Horizon | Horizon UX + `horizon.ts` additives | Briefing core; prefs schema |
| **4** Personalization | personalization / narrative / chat-memory | StoryAnalysis breaking changes; ingest |
| **5** Trust & integration | evals, evidence/security/trust, EditionBanner/DevPanel, contracts, merges | — |

**Shared change-control:** Zod/DB additive only; Agent 5 reviews cross-cutting migrations. `docs/EVAL_RESULTS.md` = Agent 5.

## Core interfaces (do not fork)

- Articles: `NormalizedArticle` + registry ingest (no fabricated fill on feed failure)
- Evidence: grounded citations + `evidence-verify` support classes; citation ≠ correctness
- Identities: `durableEventId` / `durableNarrativeId` / `durableTrendId` / `durableForecastId` / `durableSourceId`
- Analysis: `StoryAnalysis` single-pass + checklist; epistemic labels
- Scoring: `scoreSignificance` / `selectBriefing` / `selectDiscovery`
- Personalization: `PreferencesSchema` + Agent 4 memory modules
- Providers: `ollama|openai|heuristic`; no silent heuristic fallback; paid needs explicit auth
- Degraded UX: `partitionWarnings` — calm consumer vs DevPanel tech
- Evals: fixture CI 100%; live Ollama founder-only (**never claimed by agents**)

## Dependency / stack

```
#12 Agent5 contracts/trust
  → #9 Agent2 llm
  → #11 Agent3 horizon (renumber ADR off D13)
  → #10 Agent4 personalization (renumber ADR)
  → Agent1 news/Reuters
  → Agent5 integration reconcile
```

## Reuters

Current agency feed **404 verified**. Agent 1 replaces/disables. Empty RSS ⇒ `SourceHealth.ok=false`.
