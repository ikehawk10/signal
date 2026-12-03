# Source registry and permissions (Agent 1)

Contract: `PublisherRegistryEntry` in `packages/domain/src/phase4/discovery.ts`.

DB additives on `source_feeds`: `source_id`, `retrieval_permission`, `ai_processing_permission`, `retention_policy` (default `unknown`).

## Agent 1 must

- Target 30–50 curated candidates; enable only verified + permitted
- Fix or disable broken Reuters endpoint (no invented RSS URLs)
- Implement GDELT as discovery-only (not verified claims)
- Never bypass paywalls; never fabricate fills on empty feeds
- Document orientation with evidence date; orientation ≠ reliability

## Status

**Partial** — schema + contracts ready; registry expansion owned by Agent 1.
