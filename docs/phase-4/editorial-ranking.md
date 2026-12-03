# Editorial ranking and clustering (Agent 3)

Hooks: `packages/domain/src/phase4/clustering-hooks.ts` + existing `clustering.ts` / `ranking.ts` / `selection.ts`.

## Clustering improvements

Distinguish same-event coverage, narrative developments, multi-subject articles, syndicated reprints. Preserve durable event IDs. Do not merge unrelated events to inflate ratios.

## Ranking

Explainable dimensions already in `RankingDimensionSchema`. Preliminary rank **before** research spend; final selection after verification.

## Experiences

Briefing 5–10 · Horizon 3–5 · Discovery 1–3 · Following continuity — preserve anti-filter-bubble floor.

## Status

**Partial** — hooks ready; clustering/ranking upgrades owned by Agent 3.
