# P4-01 — Research pipeline shared contracts

| | |
| --- | --- |
| **Status** | Accepted (Phase 4 Agent 5) |
| **Date** | 2026-12-03 |
| **Context** | Parallel agents need non-colliding interfaces for discovery → research → evidence → verify → select. |
| **Decision** | Centralize Zod/TS contracts in `packages/domain/src/phase4/**`. Agents 1–4 implement against these shapes; Agent 5 owns change-control. Additive DB tables for packets, jobs, stage ledger, research cache. |
| **Consequences** | Slower schema evolution; fewer merge collisions. Forking contracts in agent packages is forbidden. |
