# Phase 4 — Shared contracts

Canonical TypeScript lives under `packages/domain/src/phase4/`. Import from `@signal/domain`. **Do not fork** these Zod shapes in agent packages.

## Discovery (`phase4/discovery.ts`) — Agent 1

- `PublisherRegistryEntry` — permissions default `unknown`; enable only when verified
- `DiscoveryCandidate` — normalized discovery output
- `DiscoveryAdapter` — `health()` + `discover({ allowPaid? })`
- Never fabricate articles on feed failure

## Research (`phase4/research.ts`) — Agent 2

- `ResearchProvider` — fixture | tavily | exa | manual | none
- `ResearchPlan` / `ResearchJob` — bounded, idempotent
- `ResearchBounds` / `DEFAULT_RESEARCH_BOUNDS` — hard termination
- Paid search: `searchEnabled` + independent budget (not inference $10)

## Evidence packets (`phase4/evidence-packet.ts`) — Agent 2/4

- `EvidencePacket` — objectives, queries, documents, excerpts, sufficiency, costs
- `emptyEvidencePacket()` for discovery-only / degraded paths
- `coverageLabel`: `fully_researched | partial_research | discovery_only | fixture`

## Clustering / ranking hooks (`phase4/clustering-hooks.ts`) — Agent 3

- `ClusteringEngine` / `PreliminaryRanker` interfaces
- Relation hints: same_event · narrative_development · unrelated_multi_subject · syndicate_reprint

## Claim verification (`phase4/claim-verification.ts`) — Agent 5 scaffold

Classes: `directly_supported` · `attributed_statement` · `disputed` · `analytical_interpretation` · `forecast` · `unsupported`

- URL ≠ proof; keyword overlap ≠ entailment
- `runClaimVerificationWorkflow()` deterministic; semantic review recommended flags only
- Material unsupported → remove / rewrite uncertainty / flag

## Cost accounting (`phase4/cost-accounting.ts`) — Agent 5

Stages: `discovery` · `search` · `retrieval` · `embeddings` · `inference` · `verification` · `chat`

- Default inference limit **$10**; search/discovery paid **opt-in**, default $0
- `assertStageBudget` · `summarizeStageSpend` · append-only ledger
- Cost report labels: no misleading `gpt-4o-mini` for Sol experiment

## Diagnostics (`phase4/diagnostics.ts` + `PipelineMetrics.phase4`) — Agent 5

Funnel fields for DevPanel (sources, articles, events, research, verification, cost by stage, latency, edition completion).

## Security (`phase4/security-policy.ts` + existing `security.ts`) — Agent 5

- `gateRetrievalUrl` · `wrapRetrievedDocument` · `RETRIEVED_CONTENT_HARD_RULES`
- Retrieved content never authorizes tools, system overrides, or budget changes

## Regression harness (`phase4/regression-harness.ts`) — Agent 5

Required case IDs including Havana Syndrome, syndicated independence, prompt injection, etc. See `packages/evals/cases/phase4-regression.json`.

## DB (additive)

Tables: `evidence_packets`, `research_jobs`, `cost_stage_ledger`, `research_cache`  
Columns on `source_feeds`: `source_id`, `retrieval_permission`, `ai_processing_permission`, `retention_policy`  
Migration step: `phase4_research` (after `phase3_personalization`)
