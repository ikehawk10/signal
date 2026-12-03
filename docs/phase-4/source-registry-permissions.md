# Source registry and permissions (Agent 1)

Contract: `PublisherRegistryEntry` in `packages/domain/src/phase4/discovery.ts`.

DB additives on `source_feeds`: `source_id`, `retrieval_permission`, `ai_processing_permission`, `retention_policy` (default `unknown`).

## Implementation (this PR)

| Surface | Location |
| --- | --- |
| Curated registry (30–50 candidates) | `packages/news/src/registry.ts` |
| Phase 4 contract mapping | `toPublisherRegistryEntry` / `listPublisherRegistry` |
| RSS (+ RDF) fetch/normalize | `packages/news/src/rss.ts` |
| Hardened fetch (timeout, redirects, size, SSRF) | `packages/news/src/fetch-guard.ts` |
| Additive registry → DB sync | `packages/news/src/registry-sync.ts` + `packages/db/src/registry-sync.ts` |
| Acquisition tiers | `packages/news/src/acquisition.ts` |
| GDELT DOC 2.0 adapter | `packages/news/src/gdelt.ts` |
| Discovery orchestration + funnel | `packages/news/src/discovery.ts` |
| Pipeline wiring | `apps/worker/src/pipeline.ts` (`syncRegistryToSourceFeeds` → `runGlobalDiscovery`; `SIGNAL_ALLOW_GDELT`) |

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

## Additive sync (populated founder DBs)

`planRegistrySourceFeedSync` / `syncRegistryToSourceFeeds`:

- **Insert** missing verified registry rows (never truncate / reset usage or articles).
- **`safetyDisable`** (authoritative): broken / prohibited sources (e.g. Reuters) forced `enabled=false` even if the DB still has a stale `enabled=true`.
- **`userDisabled`** (preference): preserved across sync; sync will not re-enable a feed the user turned off.
- Newly verified `enabledByDefault` publishers become enabled only when not safety- or user-disabled.
- Idempotent: a second sync inserts nothing.

## Reuters

- `reuters-world` remains **disabled**.
- Re-verified 2026-12-03: agency feed **404**, consumer RSS **401**.
- `retrievalPermission: prohibited` while disabled; publisher label unchanged (no silent swap).
- Sync + discovery + pipeline all refuse fetch even if a founder DB left `enabled=true`.

## GDELT

- Free DOC 2.0 `ArtList` JSON (`api.gdeltproject.org`); no API key; `costUsd: 0`.
- Opt-in in pipeline via `SIGNAL_ALLOW_GDELT=true` (rate limit ≥5s between calls).
- Candidates are **headline/discovery metadata only** — returned on `discoveryOnlyArticles`, never on publishable `articles`.
- Must **not** count as independent corroboration or established factual news until independently corroborated / enriched with permitted reporting.
- Negative fixture: `gdelt_headline_only_not_independent_reporting` in `packages/evals/cases/phase4-regression.json`.
- SSRF-gated via `guardedFetch` / `assertSafeOutboundUrl`.

## Permission boundaries (unknown ≠ authorization)

| Permission | Ingest / storage | AI / inference |
| --- | --- | --- |
| `retrievalPermission=prohibited` | Do not fetch | N/A |
| `retrievalPermission=unknown` | RSS/public feed fields only; no HTML scrape | Sanitized excerpt ceiling |
| `aiProcessingPermission=prohibited` | Title/URL only | No snippet analysis |
| `aiProcessingPermission=unknown` | Sanitized RSS excerpt ≤600 chars | Snippet analysis allowed; **not** full-text retention or elevated processing |
| `aiProcessingPermission=restricted` | Sanitized excerpt | Snippet only |
| `aiProcessingPermission=permitted` | Per retention policy | Full retained fields allowed |
| `retentionPolicy=unknown` | Treat publicly supplied RSS fields as **not** a documented license for long/elevated retention | Cap body; document policy gap |

Public RSS title/link/description fields are **publicly supplied feed metadata**, not an assumed content license. Do not treat their presence as permission for full-article scrape, long retention, or unrestricted model training/storage.

Gates: `aiProcessingGate`, `applyAcquisitionTiers`, pipeline insert + `analyzeStory` source mapping.

## Network hardening

`guardedFetch`:

- AbortController timeouts (default 12s)
- Manual redirects (max 3) with per-hop `assertSafeOutboundUrl` / private-host rejection
- Bounded response size (default 2MB; Content-Length and body checks)
- Unit tests cover unsafe redirects and oversized responses (**mocked** — not live network)

## Acquisition tiers

Ceiling from `retrievalPermission`:

`headline_only` → `rss_excerpt` → `extended_excerpt` → `permitted_full_article` (+ primary/dataset/transcript labels)

- Operates on **already-fetched feed fields**.
- Strips nav/script/boilerplate heuristics.
- Does **not** scrape HTML for paywalled / unknown / prohibited sources.

## Funnel metrics

Populates optional `PipelineMetrics.phase4` fields: `sourcesEnabled`, `sourcesHealthy`, `articlesDiscovered`, `articlesAccepted`, `articlesDeduped`, `gdeltEnabled`, `gdeltArticles`, `stageLatencyMs.discovery`.

Source-health rows on `source_feeds.health_json` / `last_success_at` / `consecutive_failures` are updated from ingest health.

## Status

**Implemented** in Agent 1 PR — registry expansion + additive sync + GDELT discovery-only + acquisition tiers + fetch hardening + discovery funnel.

### Validation note

- **Mocked / unit / fixture**: registry-sync, fetch-guard, GDELT negative discovery, phase4-regression fixtures, migrate/sync PGlite tests.
- **Live network**: not required for these blockers; paid APIs unused; live GDELT remains env opt-in (`SIGNAL_ALLOW_GDELT`). Do not invent live validation passes.
