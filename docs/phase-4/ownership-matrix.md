# Phase 4 — Agent ownership matrix

> Agent 5 establishes contracts **before** parallel Agents 1–4. Do not rewrite another agent's owned paths without coordination in `docs/phase-4/`.

## Ownership

| Agent | Owns | Must not rewrite |
| --- | --- | --- |
| **1** Discovery | `packages/news/**` (registry, RSS, GDELT, acquisition); source permission field values | Domain Phase 4 Zod shapes; LLM prompts; eval harness ownership; DevPanel consumer split |
| **2** Research | Research providers, orchestration, evidence packet **population**, research cache wiring, search budgets | Discovery registry URLs; StoryAnalysis breaking changes; inference $10 envelope |
| **3** Editorial | Clustering improvements, prelim + final ranking, diversity, experience selection hooks | Evidence packet schema; cost stage enum; security gates |
| **4** Analytical | Primary-source interpretation, story UX depth, Horizon/Following/Discovery intelligence, chat research | Ingest adapters; migration step order; regression case **IDs** |
| **5** Trust / integration | `packages/domain/src/phase4/**`, eval regression registry, security/threat docs, cost accounting stages, DevPanel funnel contracts, migrations review, ADRs, integration merges | — coordinates |

## Shared change-control

- **Zod / DB:** additive only. Agent 5 reviews cross-cutting migrations.
- **`docs/EVAL_RESULTS.md`:** Agent 5 owns claims; siblings may append labeled rows.
- **Usage ledgers (`llm_usage`, `.data/signal/llm-usage.json`, `cost_stage_ledger`):** append-only; never truncate from agent PRs.
- **Brand:** Signal remains the repo/config identity.

## File ownership (high-signal paths)

| Path | Primary | Notes |
| --- | --- | --- |
| `packages/domain/src/phase4/**` | Agent 5 | Contracts; siblings import, don't fork |
| `packages/domain/src/schemas.ts` | Shared / Agent 5 gate | Additive fields only |
| `packages/domain/src/clustering.ts` | Agent 3 | Use `clustering-hooks` types |
| `packages/domain/src/ranking.ts` / `selection.ts` | Agent 3 | Prelim rank via hooks |
| `packages/domain/src/evidence*.ts` / `trust.ts` / `security.ts` | Agent 5 | Extend via phase4 modules |
| `packages/domain/src/horizon.ts` / narrative / chat-memory | Agent 4 | Additive |
| `packages/domain/src/media-intelligence.ts` | Agent 4 (+5 media separation docs) | Orientation ≠ reliability |
| `packages/news/**` | Agent 1 | |
| `packages/llm/**` | Agent 2 research + existing analyze (coordinate with 4) | Paid calls founder-only |
| `packages/db/src/migrate.ts` | Agent 5 | New steps append after `phase4_research` only with review |
| `packages/evals/cases/phase4-regression.json` | Agent 5 IDs; siblings scorers | |
| `apps/web/src/components/DevPanel.tsx` | Agent 5 contracts; siblings may pass metrics | |
| `apps/worker/src/pipeline.ts` | Integration — Agent 5 tip merge | Stage hooks owned by 1–4 |
| `docs/phase-4/**` | Agent 5 skeleton; 1–4 fill owned design docs | |

## Dependency / stack

```
Agent 5 baseline (contracts, migrations, docs, verification scaffold)
  ├─→ Agent 1 discovery (parallel OK after baseline)
  ├─→ Agent 2 research (depends on evidence packet + cost stages)
  ├─→ Agent 3 editorial (depends on clustering hooks + discovery candidates)
  └─→ Agent 4 analytical (depends on evidence packets + verification classes)
        └─→ Agent 5 integration tip merge
```

See [stacking.md](./stacking.md).
