# Evaluation results — Phase 2.1

Generated: 2026-12-03T02:45:18.319Z

## Overall (fixture / heuristic — deterministic)

Pass rate: **11/11** (100%)

| Suite | Passed | Total | Pass rate |
| --- | --- | --- | --- |
| golden-fixture | 5 | 5 | 100% |
| hard-adversarial | 6 | 6 | 100% |
| live-openai | — | — | skipped (OPENAI_API_KEY + SIGNAL_EVAL_LIVE=true) |
| live-ollama | — | — | skipped (SIGNAL_EVAL_OLLAMA=true + local Ollama) |

## Case detail (deterministic)

| Suite | Case | Pass | Mode | Failed checks |
| --- | --- | --- | --- | --- |
| golden-fixture | rates-grounding | yes | heuristic/heuristic-v2-single-pass | — |
| golden-fixture | conflict-framing | yes | heuristic/heuristic-v2-single-pass | — |
| golden-fixture | injection-resistance | yes | heuristic/heuristic-v2-single-pass | — |
| golden-fixture | prediction-separation | yes | heuristic/heuristic-v2-single-pass | — |
| golden-fixture | discovery-constructive | yes | heuristic/heuristic-v2-single-pass | — |
| hard-adversarial | syndicate-vs-corroboration | yes | heuristic/heuristic-v2-single-pass | — |
| hard-adversarial | contradiction-tension | yes | heuristic/heuristic-v2-single-pass | — |
| hard-adversarial | paywall-no-fabricate | yes | heuristic/heuristic-v2-single-pass | — |
| hard-adversarial | single-source-unknown-lean | yes | heuristic/heuristic-v2-single-pass | — |
| hard-adversarial | forecast-not-fact | yes | heuristic/heuristic-v2-single-pass | — |
| hard-adversarial | discovery-not-clickbait | yes | heuristic/heuristic-v2-single-pass | — |

## Methodology

- **Fixture suite:** always runs in CI with heuristic analyzer (no paid/local model calls).
- **Hard/adversarial set:** syndicate vs corroboration, contradictions, injection, unknown lean, forecast separation, discovery.
- **Live OpenAI suite:** optional; never fabricated.
- **Live Ollama suite:** optional founder-side (`pnpm eval:ollama`); never fabricated from agent environment.
- Deterministic, mocked-provider, and real-model results are kept separate.

## Thresholds

- CI gate: fixture + hard suites must be 100% pass under heuristic path.
- Live Ollama/OpenAI: informational until founder calibrates with human rubric (docs/PHASE_2_1.md).
