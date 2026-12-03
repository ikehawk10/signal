# Phase 4 — Evaluation methodology (stubs)

## Layers (do not conflate)

| Layer | CI | Who runs |
| --- | --- | --- |
| Deterministic unit | Required | Agents / CI |
| Mocked providers | Required | Agents / CI |
| Fixture evaluations | Required 100% gate | Agents / CI |
| Live retrieval | Founder | Never claimed by agents |
| Live commercial model | Founder | Never claimed by agents |
| Human-reviewed quality | Founder | Rubric offline |

Never fabricate live validation results.

## Regression registry

IDs in `packages/domain/src/phase4/regression-harness.ts` and fixtures in `packages/evals/cases/phase4-regression.json`:

- Havana Syndrome allegation vs evidence
- AI cyberattack suspected vs confirmed
- Syndicated independence false corroboration
- Multi-subject RSS / misleading headline / contradictions
- Outdated stats / misattributed forecasts / bad dates
- Fabricated experts / missing primary
- Prompt injection in retrieved docs
- Prohibited retrieval sources

## Acceptance targets (initial engineering — not claimed results)

| Metric | Target |
| --- | --- |
| Curated publisher candidates | 30–50 |
| Major story source diversity | 3–5 independent where available |
| Briefing | 5–10 worthwhile stories |
| Horizon | 3–5 meaningful trends when supported |
| Discovery | 1–3 worthwhile discoveries |
| Structured output reliability | ≥95% after bounded repair (eval set) |
| Unsupported material claims | Zero in human-reviewed acceptance sample |
| Historical data loss | Zero |
| Unauthorized paid requests | Zero |

## Phase 3.1 vs Phase 4 comparison

Primary experimental variable: **quality/completeness of evidence** supplied to the same commercial model on the same events. See [phase-3-1-vs-phase-4.md](./phase-3-1-vs-phase-4.md).
