# Phase 4 — The Autonomous Research Engine

Transform Signal from RSS+summaries into discovery → research → evidence packets → GPT analysis → verification → editorial selection.

**Future brand Lucent:** do not rename repo/config in this phase.

## Baseline (Agent 5)

Shared contracts, ownership matrix, ADRs, additive migrations, verification scaffolding, staged cost accounting, diagnostics hooks, regression harness stubs, security docs.

Full docs: [phase-4/README.md](./phase-4/README.md) · Contracts: [PHASE_4_CONTRACTS.md](./PHASE_4_CONTRACTS.md)

## Pipeline

GLOBAL DISCOVERY → NORMALIZE/DEDUP → CLUSTER → PRELIM RANK → RESEARCH → EVIDENCE PACKET → GPT-6.2 → CLAIM VERIFY → FINAL SELECTION → Briefing|Horizon|Following|Discovery

## Budgets

- Inference experiment: **$10** soft ceiling (unchanged)
- Search/research: separate, explicit opt-in, default disabled
- Agents: no paid API calls

## Status

| Area | Status |
| --- | --- |
| Domain contracts | Implemented |
| DB scaffolding | Implemented (additive) |
| DevPanel funnel hooks | Implemented (siblings + tip populate) |
| Agent 1–4 features | Folded into tip integration branch |
| Agent 2 research | Implemented (fixture + Tavily/Exa adapters; mocked tests) |
| Pipeline research stage | Tip-wired (fixture default; paid opt-in) |
| Live paid validation | Blocked for agents — founder only |
