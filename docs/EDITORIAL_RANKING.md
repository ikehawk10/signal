# Editorial ranking & selection — Phase 3 Agent 1

## Goal

Select stories worth limited attention using **editorial significance**, not popularity, sensationalism, or publication frequency.

## Score dimensions (ordinal)

| Key | Meaning |
| --- | --- |
| `global_consequence` | Estimated consequence independent of taste/virality |
| `human_impact` | Effects on people / public health / security |
| `economic_consequence` | Markets, trade, livelihoods |
| `long_term_relevance` | Matters beyond the news cycle |
| `personal_relevance` | Explicit preference weights |
| `novelty` | New vs already-followed narrative |
| `corroboration` | Outlet count tempered by relation kinds |
| `evidence_quality` | Independence vs syndicate/duplicate-heavy clusters |
| `information_completeness` | Headline/excerpt quality gates |
| `actionability` | Near-term decisions / watchpoints |
| `worldview_expansion` | Discovery constructive / overlooked angles |
| `urgency` | Freshness only (≠ importance) |
| `prior_knowledge` | User likely already knows the thread |

`whyIncluded` always lists top dimension signals (e.g. `global_consequence=0.95, …`).

## Experience policies

| Experience | Policy |
| --- | --- |
| **Briefing** | Importance floor + personal blend; publisher soft-caps; topic outsider guard |
| **Horizon** | Longer-horizon consequence (Agent 3 may require `horizonNotes`) |
| **Discovery** | Overlooked / constructive / worldview expansion outside briefing core |
| **Following** | Narrative token continuity (Agent 4 owns persistence) |

Multi-experience overlap is allowed only when each surface adds distinct value.

## Before / after examples (fixture-shaped)

### Popularity vs importance

| | Before (naive) | After (editorial) |
| --- | --- | --- |
| Viral culture blip (`popularity=0.99`, `importance=0.20`) | Often ranks first | Demoted — popularity ignored |
| Central-bank rates (`popularity=0.05`, `importance=0.90`) | Buried under prefs/virality | Lead via consequential floor |

### Source failure

| | Before | After |
| --- | --- | --- |
| Reuters agency 404 | Empty/noisy failures under Reuters name | Feed disabled with reason; other feeds still produce an edition |

### Incomplete content

| | Before | After |
| --- | --- | --- |
| Title “Update”, empty body | Could enter analysis | Rejected as insufficient; completeness notes passed downstream |

## Embeddings

Local embeddings were considered and **deferred**: title/entity/time/snippet heuristics suffice at current corpus size; no vector DB. Revisit only with measured clustering failures.

## Tradeoffs

- Broader registry increases live fetch fan-out — bounded concurrency + per-feed caps.
- Soft publisher caps can backfill if corpus is thin — diversity is best-effort.
- Lean labels stay documented-only; many primary sources remain `unknown`.
