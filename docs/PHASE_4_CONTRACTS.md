# Phase 4 — Shared contracts (compact)

> Full detail: [phase-4/shared-contracts.md](./phase-4/shared-contracts.md) · Ownership: [phase-4/ownership-matrix.md](./phase-4/ownership-matrix.md)

## Ownership

| Agent | Owns | Must not rewrite |
| --- | --- | --- |
| **1** Discovery | `packages/news/**` | phase4 Zod forks; LLM prompts |
| **2** Research | orchestration, packet population, search budget | inference $10 envelope; registry URLs |
| **3** Editorial | clustering/ranking via hooks | evidence schema; cost stage enum |
| **4** Analytical | synthesis, primary sources, UX | ingest; regression IDs |
| **5** Trust | `domain/phase4/**`, evals registry, security, cost, merges | — |

## Import surface

```ts
import {
  // discovery
  PublisherRegistryEntrySchema,
  // research
  ResearchPlanSchema, DEFAULT_RESEARCH_BOUNDS,
  // evidence
  EvidencePacketSchema, emptyEvidencePacket,
  // verify
  runClaimVerificationWorkflow,
  // cost
  DEFAULT_BUDGET_ENVELOPE, assertStageBudget, summarizeStageSpend,
  // diagnostics
  emptyDiagnosticsFunnel,
  // clustering
  ClusteringResultSchema,
  // security
  gateRetrievalUrl, RETRIEVED_CONTENT_HARD_RULES,
  // regressions
  PHASE4_REGRESSION_CASES,
} from "@signal/domain";
```

## Stack

```
Agent5 baseline → Agents 1–4 parallel → Agent5 tip integration
```

## Non-negotiables

Additive migrations · preserve ledgers · no Lucent rename · no public deploy · no agent paid APIs · citation ≠ correctness
