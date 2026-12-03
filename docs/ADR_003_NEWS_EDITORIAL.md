# ADR 003 — News ingest, clustering & editorial selection

**Status:** Accepted for Phase 3 Agent 1 (expanded)  
**Date:** 2026-12-02 (America/Chicago)  
**Owners:** Agent 1 (news/editorial/clustering/ranking); schema additives coordinated with Agent 5

## Context

Signal must ingest diverse legitimate sources, cluster same-event reporting, and select stories by editorial significance — not virality — while surviving individual feed outages.

## Decisions

1. **Reuters:** Disable `reuters-world` with explicit `disabledReason`. Do not silently rename another feed as Reuters. Verified 404/gated.
2. **Registry:** Maintain a categorized HTTPS allowlist covering global, US, economics, AI/tech, science/medicine, culture, constructive, regional, and primary (Fed, WHO, NASA, MIT, company blogs). RSS excerpt/headline only; no paywall bypass.
3. **Quality gates:** `assessArticleQuality` rejects malformed/insufficient items; marks truncation/stale; never upgrades truncated excerpt to full. Completeness metadata travels in article provenance/raw payload.
4. **Clustering:** Title + entity + time + light snippet overlap. Relation kinds: duplicate / syndicate / corroboration / new_development / related. Related-but-distinct guard. **Embeddings deferred** (no measured need / no vector infra).
5. **Stable identity:** `stableKey` from title+entity fingerprint for cross-run continuity (Agent 4 narratives).
6. **Ranking:** Expanded ordinal dimensions (see `docs/EDITORIAL_RANKING.md`). Popularity ignored. Inspectable `whyIncluded`.
7. **Experiences:** Distinct Briefing / Horizon / Discovery / Following policies (`selection.ts`). Limited multi-experience overlap.
8. **Resilience:** One failed source never blocks edition generation from healthy feeds.
9. **Schema additives (Agent 5):** New ranking dimension keys; `ArticleCompleteness` on `NormalizedArticle`; funnel counters on `PipelineMetrics`.

## Consequences

- Fresh seed installs expanded registry; old DBs may need re-seed for new feeds.
- Live RSS / founder Ollama remain unverified in agent VMs.
- Eval cases live in `packages/evals/cases/clustering-editorial.json` (coordinate with Agent 5 harness ownership).

## Non-goals

- Paid news APIs, public deploy, claiming live Ollama metrics, vector DB.
