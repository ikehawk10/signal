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
 └─ Agent 5 baseline (#15)          ← merge first (or via tip)
      ├─ Agent 1 discovery (#19)
      ├─ Agent 2 research (#18)
      ├─ Agent 3 editorial (#16)
      └─ Agent 4 analytical (#20)
           └─ Agent 5 tip integration (#21+)  ← fold siblings + pipeline wire
```

**Tip branch:** `cursor/phase-4-agent5-tip-integration-50c9` merges #19/#16/#18/#20 onto #15, wires Drizzle packet/job stores + research stage in `pipeline.ts`, then opens a tip PR to `main`. After tip lands, do **not** independently merge the absorbed sibling PRs.

## Merge discipline

- Do not independently merge overlapping branches after tip integration absorbed them
- Additive migrations only — append new steps after `phase4_research`
- If two agents touch `pipeline.ts`, tip integration reconciles
- Conflict on Zod shapes → Agent 5 decides; prefer additive optional fields
- No public deploy; no Lucent rename
- Research stage: fixture provider by default on fixture editions; paid search requires `SIGNAL_SEARCH_ENABLED` + `SIGNAL_ALLOW_PAID_SEARCH_NETWORK` + key

## Sibling checklist before coding

1. Read `docs/phase-4/ownership-matrix.md` + `shared-contracts.md`
2. Import contracts from `@signal/domain` — do not copy Zod
3. Fill your owned design doc under `docs/phase-4/`
4. Wire metrics into `PipelineMetrics.phase4` when you have data
5. Add fixtures under existing regression IDs — do not renumber IDs
6. Report verified vs blocked; never invent live paid results
