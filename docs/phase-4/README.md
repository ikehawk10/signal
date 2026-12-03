# Phase 4 — Autonomous Research Engine (docs index)

> Status legend: **Verified** · **Implemented (not live-validated)** · **Partial** · **Deferred** · **Blocked**

**Baseline PR:** Agent 5 trust/architecture/integration (this docs tree + domain contracts).  
**Brand note:** Lucent is a future brand only — do **not** rename the repo or config identifiers in Phase 4.

| Doc | Purpose | Owner fills |
| --- | --- | --- |
| [architecture.md](./architecture.md) | Pipeline overview + trust boundaries | Agent 5 |
| [ownership-matrix.md](./ownership-matrix.md) | File ownership + stacking order | Agent 5 |
| [shared-contracts.md](./shared-contracts.md) | Zod/TS interfaces siblings must not fork | Agent 5 |
| [source-registry-permissions.md](./source-registry-permissions.md) | Registry + permission fields | Agent 1 (+5 schema) |
| [research-orchestration.md](./research-orchestration.md) | Bounded research workflow | Agent 2 (+5 contracts) |
| [evidence-packet-spec.md](./evidence-packet-spec.md) | Evidence packet schema | Agent 5 / Agent 2 |
| [editorial-ranking.md](./editorial-ranking.md) | Clustering + ranking design | Agent 3 |
| [primary-source-integration.md](./primary-source-integration.md) | Primary sources + story UX | Agent 4 |
| [security-threat-model.md](./security-threat-model.md) | Untrusted content, SSRF, budgets | Agent 5 |
| [cost-and-latency.md](./cost-and-latency.md) | Staged cost accounting | Agent 5 |
| [evaluation-methodology.md](./evaluation-methodology.md) | Eval layers + acceptance targets | Agent 5 |
| [phase-3-1-vs-phase-4.md](./phase-3-1-vs-phase-4.md) | Controlled comparison plan | Agent 5 |
| [founder-validation.md](./founder-validation.md) | Exact founder commands | Agent 5 |
| [founder-controlled-paid-research.md](./founder-controlled-paid-research.md) | Controlled Tavily+$1 search / OpenAI+$10 inference live edition | Founder |
| [stacking.md](./stacking.md) | How Agents 1–4 stack onto baseline | Agent 5 |
| [orchestration-retrospective.md](./orchestration-retrospective.md) | Multi-agent tip fold learnings | Agent 5 |
| [../PHASE_4.md](../PHASE_4.md) | Compact phase overview | Agent 5 |
| [../PHASE_4_CONTRACTS.md](../PHASE_4_CONTRACTS.md) | Compact contracts mirror | Agent 5 |

ADRs: [P4-01](../adr/P4-01-research-pipeline-contracts.md) · [P4-02](../adr/P4-02-staged-cost-accounting.md) · [P4-03](../adr/P4-03-claim-verification-levels.md)
