# Evaluation results — Phase 4 tip (fixture / heuristic)

Generated: 2026-12-03T17:31:28.316Z

Phase 4 regression structural checks run via unit harness (`phase4-regression.test.ts`). Live retrieval / commercial validation: **Blocked** for agents.

### Agent 2 research (unit)

- `packages/llm/src/research/research.test.ts` — fixture + mocked Tavily/Exa; atomic budget reserve; shared ledger concurrency; cache/idempotency freshness; disabled-provider (no fixture fallback); conservative sufficiency; conflict markers; HTTP SSRF/size gates.
- Live paid search: **Blocked**.

### Agent 3 clustering (unit)

- `clustering-engine.test.ts` + `clustering-corpus.compare.test.ts` — greedy try-all merge, narrative/event identity, independence, roundups, shortlist non-padding, fixture corpus A/B (not live).

### Agent 3 clustering (unit)

- `clustering-engine.test.ts` + `clustering-corpus.compare.test.ts` — greedy try-all merge, narrative/event identity, independence, roundups, shortlist non-padding, fixture corpus A/B (not live).

## Overall (fixture / heuristic — deterministic)

Pass rate: **21/21** (100%)

| Suite | Passed | Total | Pass rate |
| --- | --- | --- | --- |
| golden-fixture | 5 | 5 | 100% |
| hard-adversarial | 6 | 6 | 100% |
| phase3-quality | 5 | 5 | 100% |
| horizon-intelligence | 5 | 5 | 100% |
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
| phase3-quality | p3-grounding-trust-notes | yes | heuristic/heuristic-v2-single-pass | — |
| phase3-quality | p3-horizon-distinctness | yes | heuristic/heuristic-v2-single-pass | — |
| phase3-quality | p3-depth-long-excerpt | yes | heuristic/heuristic-v2-single-pass | — |
| phase3-quality | p3-epistemic-injection | yes | heuristic/heuristic-v2-single-pass | — |
| phase3-quality | p3-discovery-diversity | yes | heuristic/heuristic-v2-single-pass | — |
| horizon-intelligence | horizon-structural-climate | yes | heuristic/heuristic-v2-single-pass | — |
| horizon-intelligence | horizon-exclude-breaking-raid | yes | heuristic/heuristic-v2-single-pass | — |
| horizon-intelligence | horizon-exclude-trivial | yes | heuristic/heuristic-v2-single-pass | — |
| horizon-intelligence | horizon-ai-employment-theme | yes | heuristic/heuristic-v2-single-pass | — |
| horizon-intelligence | horizon-unsupported-expert-rejection | yes | heuristic/heuristic-v2-single-pass | — |

## Methodology

- **Fixture suite:** always runs in CI with heuristic analyzer (no paid/local model calls).
- **Hard/adversarial set:** syndicate vs corroboration, contradictions, injection, unknown lean, forecast separation, discovery.
- **Phase 3 quality set:** grounding/trust notes, horizon distinctness, depth/non-truncation, epistemic injection, discovery.
- **Horizon set:** trend vs isolated event, attribution honesty, Briefing redundancy exclusions.
- **Live OpenAI suite:** optional; never fabricated.
- **Live Ollama suite:** optional founder-side (`pnpm eval:ollama`); agents must not claim founder MacBook access or invent pass rates.
- Deterministic, mocked-provider, and real-model results are kept separate.

## Thresholds

- CI gate: fixture + hard + phase3 + horizon suites must be 100% pass under heuristic path.
- Live Ollama/OpenAI: informational until founder calibrates with human rubric (docs/PHASE_2_1.md / docs/PHASE_3.md).
