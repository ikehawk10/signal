# Editorial ranking and clustering (Agent 3)

Hooks: `packages/domain/src/phase4/clustering-hooks.ts` + `clustering.ts` / `ranking.ts` / `selection.ts`.

Implementations:

| Module | Role |
| --- | --- |
| `local-embeddings.ts` | Free hashed TF embeddings (no paid APIs) |
| `clustering-engine.ts` | `ClusteringEngine` — same_event / narrative_development / unrelated_multi_subject / syndicate_reprint |
| `preliminary-ranker.ts` | Pre-research shortlist; quality floor; **no padding** below min target |
| `source-independence.ts` | Same-publisher + syndicate collapse; uncertain independence conservative |
| `editorial-funnel.ts` | Operating targets (not quotas); never pad weak stories |
| `relevance-placement.ts` | globally_important · personally_relevant · both · worth_discovering |

## Clustering improvements (§13)

Signals: title Jaccard, named entities, **local embeddings**, temporal proximity, location hints, topics/snippets, syndicate/content fingerprints.

**Merge scan:** each article considers eligible cluster representatives in **descending similarity order**. Failing the merge guard on the top score does not reject lower-scoring eligible clusters (`try_all_eligible`). Legacy `clusterArticlesFirstBestOnly` retained for A/B corpus comparison only.

Distinguish:

- **same_event** — independent outlets on one factual development
- **narrative_development** — follow-up / new_development relation
- **syndicate_reprint** — shared syndicate fingerprint or wire copy
- **unrelated_multi_subject** — roundups excluded from event-level synthesis (`excludeFromEventSynthesis`); never invent unsupported split stories

### Durable identity (coordinate Agents 4 / 5)

| Key | Stability | Use |
| --- | --- | --- |
| `durableNarrativeKey` / `stableKey` | Day + paraphrase stable (entity/topic) | Following / cross-edition continuity |
| `durableEventKey` | Day-independent event signature | Event packet / development linkage |
| `legacyDayScopedKey` | Old day-scoped hash | Migration alias — preserve prior Following links |

Do **not** delete edition/Following rows. Tip integration (Agent 5) should dual-read `stableKey` + `legacyDayScopedKey` when remapping.

## Ranking (§14)

Explainable dimensions in `RankingDimensionSchema`, including Phase 4 additives: `geographic_importance`, `policy_implications`, `material_change`.

Personal relevance must not dominate global significance (prelim rank weight ~22% personal).

## Editorial funnel (§15)

`DEFAULT_EDITORIAL_FUNNEL_TARGETS`: research 10–15 · Briefing 5–10 · Horizon 3–5 · Discovery 1–3.

**Operating targets, never quotas.** Preliminary shortlist requires score ≥ quality floor; fewer than 10 research candidates is acceptable when evidence is weak — no automatic padding.

## Source independence (§16)

- Multiple articles from the **same publisher** → one group
- Shared syndicate/content fingerprints / near-identical wire copy → collapse
- Uncertain shared copy → `uncertain_collapsed` (conservative; not claimed as verified independence)
- `countVerifiedIndependentSources` for copy that asserts corroboration

## Experiences

Briefing 5–10 · Horizon 3–5 · Discovery 1–3 · Following continuity — preserve anti-filter-bubble floor.

## Status

**Implemented (Agent 3)** — review fixes for greedy merge, identity split, independence, roundups, shortlist padding, expanded regressions, fixture corpus comparison.

### Remaining for Agent 5 tip

- Dual-key Following remapping (`legacyDayScopedKey` → narrative `stableKey`)
- DevPanel `phase4.clustering` metrics wiring
- Optional Drizzle column for narrative key if persisted separately
