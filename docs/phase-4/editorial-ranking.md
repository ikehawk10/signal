# Editorial ranking and clustering (Agent 3)

Hooks: `packages/domain/src/phase4/clustering-hooks.ts` + `clustering.ts` / `ranking.ts` / `selection.ts`.

Implementations:

| Module | Role |
| --- | --- |
| `local-embeddings.ts` | Free hashed TF embeddings (no paid APIs) |
| `clustering-engine.ts` | `ClusteringEngine` — same_event / narrative_development / unrelated_multi_subject / syndicate_reprint |
| `preliminary-ranker.ts` | Pre-research shortlist; global significance dominates personal |
| `source-independence.ts` | Syndicate fingerprint collapse; outlet count ≠ independence |
| `editorial-funnel.ts` | Operating targets (not quotas); never pad weak stories |
| `relevance-placement.ts` | globally_important · personally_relevant · both · worth_discovering |

## Clustering improvements (§13)

Signals: title Jaccard, named entities, **local embeddings**, temporal proximity, location hints, topics/snippets, syndicate/content fingerprints.

Distinguish:

- **same_event** — independent outlets on one factual development
- **narrative_development** — follow-up / new_development relation
- **syndicate_reprint** — shared syndicate fingerprint or wire copy
- **unrelated_multi_subject** — roundups (e.g. Nvidia + Buffett) stay unmerged

Durable event keys (`durableEventKey`) are entity + location + day hashed for cross-edition identity.

Do **not** merge unrelated events to inflate cluster ratios. Soften merge threshold only when entity + time + embedding (+ location when present) align.

## Ranking (§14)

Explainable dimensions in `RankingDimensionSchema`, including Phase 4 additives: `geographic_importance`, `policy_implications`, `material_change`.

`explainInclusion` sets `relevancePlacement` so UI can avoid a universal “Relevant to you” badge:

| Placement | Badge |
| --- | --- |
| personally_relevant / both | Relevant to you |
| globally_important | Globally important |
| worth_discovering | Worth discovering |
| none | (none) |

Personal relevance must not dominate global significance (prelim rank weight ~22% personal).

## Editorial funnel (§15)

`DEFAULT_EDITORIAL_FUNNEL_TARGETS`: research 10–15 · Briefing 5–10 · Horizon 3–5 · Discovery 1–3.

These are **operating targets**, never quotas — `selectWithinFunnelTarget` caps without inventing rows.

## Source independence (§16)

`countIndependentSources` / `assessSourceIndependence`: shared syndicate fingerprints collapse to one independent group. Target 3–5 independent sources for major stories **when available**. Diversity axes note geographic / framing / context differences without manufacturing disagreement.

## Experiences

Briefing 5–10 · Horizon 3–5 · Discovery 1–3 · Following continuity — preserve anti-filter-bubble floor.

## Status

**Implemented (Agent 3)** — hooks fulfilled with heuristic engines; pipeline continues to call `clusterArticles` (improved in place). Tip integration may wire `ClusteringEngine` / `PreliminaryRanker` metrics into `PipelineMetrics.phase4`.
