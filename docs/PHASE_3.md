# Phase 3 — Trust, quality, and integration

## Goal

One coherent, trustworthy intelligence product — not four disconnected PRs. Agent 5 owns contracts, trust/media/evidence, evaluation platform, consumer hygiene, ops/security review, and deliberate integration.

## Docs index

Full set under **[phase-3/](./phase-3/)** (architecture, evaluation, operations, security, quality report, agent reviews, orchestration retrospective).

Compact mirror: [PHASE_3_CONTRACTS.md](./PHASE_3_CONTRACTS.md).

## What Agent 5 shipped

| Area | Change | Classification |
| --- | --- | --- |
| Contracts + dependency matrix | `docs/phase-3/architecture-contracts.md` | Verified |
| Trust / warning partition | `trust.ts`, EditionBanner / DevPanel | Verified |
| Media intelligence | Publisher normalize + documented orientation provenance | Verified |
| Evidence verification | `evidence-verify.ts` (URL / span / support / contradiction) | Implemented (not live-validated on Ollama) |
| Durable identities | `identities.ts` helpers | Partial (helpers ready; not fully wired to persist) |
| Evals v3 | golden + hard + phase3; 16/16 fixture | Verified |
| Reuters empty-feed handling | health fail + ops note | Verified (URL replacement → Agent 1) |
| Ops / security audits | `docs/phase-3/operations.md`, `security.md` | Verified review |
| Sibling PR reviews | #9/#10/#11 in `agent-reviews.md` | Verified notes |
| Founder validation script | `scripts/founder-phase3-validate.sh` | Implemented (founder runs) |
| Live Ollama quality | — | **Blocked** for agents |

## Integration stacking

See [phase-3/agent-reviews.md](./phase-3/agent-reviews.md): **#12 → #9 → #11 → #10 → Agent 1**, with ADR renumbers on sibling PRs.

## Founder checklist

```bash
bash scripts/founder-phase3-validate.sh
# or manually:
pnpm install && pnpm typecheck && pnpm test && pnpm eval
pnpm llm:doctor && pnpm eval:ollama   # local only
```
