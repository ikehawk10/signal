# Source registry and permissions (Agent 1)

Contract: `PublisherRegistryEntry` in `packages/domain/src/phase4/discovery.ts`.

DB additives on `source_feeds`: `source_id`, `retrieval_permission`, `ai_processing_permission`, `retention_policy` (default `unknown`).

## Implementation (this PR)

| Surface | Location |
| --- | --- |
| Curated registry (30–50 candidates) | `packages/news/src/registry.ts` |
| Phase 4 contract mapping | `toPublisherRegistryEntry` / `listPublisherRegistry` |
| RSS (+ RDF) fetch/normalize | `packages/news/src/rss.ts` |
| Acquisition tiers | `packages/news/src/acquisition.ts` |
| GDELT DOC 2.0 adapter | `packages/news/src/gdelt.ts` |
| Discovery orchestration + funnel | `packages/news/src/discovery.ts` |
| Pipeline wiring | `apps/worker/src/pipeline.ts` (`runGlobalDiscovery`; `SIGNAL_ALLOW_GDELT`) |

## Agent 1 must

- Target 30–50 curated candidates; enable only verified + permitted
- Fix or disable broken Reuters endpoint (no invented RSS URLs)
- Implement GDELT as discovery-only (not verified claims)
- Never bypass paywalls; never fabricate fills on empty feeds
- Document orientation with evidence date; orientation ≠ reliability

## Verification policy

- Feed URLs are live-checked before `enabledByDefault: true`.
- Failed checks leave the row as a **candidate** (`enabledByDefault: false`) with `disabledReason`.
- No third-party mirror URLs are invented for AP / gated publishers.
- `aiProcessingPermission`, `retentionPolicy`, and `documentedOrientation` stay **`unknown`** until founder-documented evidence exists.

## Reuters

- `reuters-world` remains **disabled**.
- Re-verified 2026-12-03: agency feed **404**, consumer RSS **401**.
- `retrievalPermission: prohibited` while disabled; publisher label unchanged (no silent swap).

## GDELT

- Free DOC 2.0 `ArtList` JSON (`api.gdeltproject.org`); no API key; `costUsd: 0`.
- Opt-in in pipeline via `SIGNAL_ALLOW_GDELT=true` (rate limit ≥5s between calls).
- Candidates are **headline/discovery metadata only** — provenance states they are not verified claims.
- SSRF-gated via `gateRetrievalUrl` / `assertSafeOutboundUrl`.

## Acquisition tiers

Ceiling from `retrievalPermission`:

`headline_only` → `rss_excerpt` → `extended_excerpt` → `permitted_full_article` (+ primary/dataset/transcript labels)

- Operates on **already-fetched feed fields**.
- Strips nav/script/boilerplate heuristics.
- Does **not** scrape HTML for paywalled / unknown / prohibited sources.

## Funnel metrics

Populates optional `PipelineMetrics.phase4` fields: `sourcesEnabled`, `sourcesHealthy`, `articlesDiscovered`, `articlesAccepted`, `articlesDeduped`, `gdeltEnabled`, `gdeltArticles`, `stageLatencyMs.discovery`.

## Status

**Implemented** in Agent 1 PR — registry expansion + GDELT adapter + acquisition tiers + discovery funnel. Live GDELT remains env opt-in; paid discovery APIs not used.
