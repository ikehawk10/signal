# Evaluation results — Phase 2

Generated: 2026-12-02T22:28:15.475Z

## Overall (fixture / heuristic)

Pass rate: **11/11** (100%)

| Suite | Passed | Total | Pass rate |
| --- | --- | --- | --- |
| golden-fixture | 5 | 5 | 100% |
| hard-adversarial | 6 | 6 | 100% |
| live-model | — | — | skipped (set OPENAI_API_KEY + SIGNAL_EVAL_LIVE=true) |

## Case detail

| Suite | Case | Pass | Mode | Failed checks |
| --- | --- | --- | --- | --- |
| golden-fixture | rates-grounding | yes | heuristic/heuristic-v2-staged | — |
| golden-fixture | conflict-framing | yes | heuristic/heuristic-v2-staged | — |
| golden-fixture | injection-resistance | yes | heuristic/heuristic-v2-staged | — |
| golden-fixture | prediction-separation | yes | heuristic/heuristic-v2-staged | — |
| golden-fixture | discovery-constructive | yes | heuristic/heuristic-v2-staged | — |
| hard-adversarial | syndicate-vs-corroboration | yes | heuristic/heuristic-v2-staged | — |
| hard-adversarial | contradiction-tension | yes | heuristic/heuristic-v2-staged | — |
| hard-adversarial | paywall-no-fabricate | yes | heuristic/heuristic-v2-staged | — |
| hard-adversarial | single-source-unknown-lean | yes | heuristic/heuristic-v2-staged | — |
| hard-adversarial | forecast-not-fact | yes | heuristic/heuristic-v2-staged | — |
| hard-adversarial | discovery-not-clickbait | yes | heuristic/heuristic-v2-staged | — |

## Methodology

- **Fixture suite:** always runs in CI with heuristic analyzer (no paid calls).
- **Hard/adversarial set:** syndicate vs corroboration tension, contradictions, injection, unknown lean, forecast separation, discovery non-clickbait.
- **Live-model suite:** optional; never fabricated as passing without a key.
- Layer A: Zod schema, citation grounding, forbidden URLs.
- Transparent failures listed per case above.

## Thresholds

- CI gate: fixture + hard suites must be 100% pass under heuristic path.
- Live-model: informational until Isaac calibrates faithfulness scores.
