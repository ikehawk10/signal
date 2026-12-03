# How Agents 1–4 stack onto the Agent 5 baseline

## Baseline (this PR)

Delivers:

1. `packages/domain/src/phase4/**` contracts
2. Additive `phase4_research` migration + Drizzle tables
3. `PipelineMetrics.phase4` + DevPanel hooks
4. Claim verification workflow scaffolding
5. Regression case registry + fixture stub
6. `docs/phase-4/**` + ADRs P4-01..03
7. Cost label fix (no misleading gpt-4o-mini log)

## Recommended PR stacking

```
main
 └─ Agent 5 baseline          ← merge first
      ├─ Agent 1 discovery      (branch from baseline or main+rebase)
      ├─ Agent 2 research       (needs evidence packet + cost stages)
      ├─ Agent 3 editorial      (needs clustering hooks)
      └─ Agent 4 analytical     (needs packets + verification classes)
           └─ Agent 5 tip integration PR
```

## Merge discipline

- Do not independently merge overlapping branches after tip integration absorbed them
- Additive migrations only — append new steps after `phase4_research`
- If two agents touch `pipeline.ts`, tip integration reconciles
- Conflict on Zod shapes → Agent 5 decides; prefer additive optional fields
- No public deploy; no Lucent rename

## Sibling checklist before coding

1. Read `docs/phase-4/ownership-matrix.md` + `shared-contracts.md`
2. Import contracts from `@signal/domain` — do not copy Zod
3. Fill your owned design doc under `docs/phase-4/`
4. Wire metrics into `PipelineMetrics.phase4` when you have data
5. Add fixtures under existing regression IDs — do not renumber IDs
6. Report verified vs blocked; never invent live paid results
