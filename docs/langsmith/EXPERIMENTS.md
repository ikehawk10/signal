# Comparing experiments and editorial quality

## V1 vs V2

Trace metadata includes `researchEngine: "v1" | "v2"`, plus optional `experimentId`, `editionId`, `storyId`, `promptVersion`, `schemaVersion`, and `gitCommit`.

Suggested LangSmith filters:

- Tag `v2` vs absence / `v1`
- Metadata `experimentId` (e.g. `fresh`, offline fixture ids)
- Compare HOLD rate and tool-depth between engines on the **same locked slate**

Offline dataset anchors live in:

`packages/evals/cases/langsmith-lab-quality.json`

including:

- `v2-fixture-corroborated-primary-publish`
- `v2-fixture-secondary-flood-hold`
- `v2-live3-director-schema-rejection-hold` (sanitized)
- `v1-vs-v2-comparison-anchor`

## Evaluation layers

| Layer | When | How |
| --- | --- | --- |
| Deterministic | CI / every PR | `runDeterministicLabEval` |
| Human editorial | Offline review | `HUMAN_EDITORIAL_RUBRIC` |
| LLM-as-judge | Explicit founder auth only | `runLlmJudgeLabEval` (off by default) |

Dimensions covered:

factual accuracy, claim-to-source grounding, primary-source quality, independent corroboration, investigative depth, question completeness, narrative coherence, editorial significance, uncertainty expression, unsupported claims / fabricated citations.

## Attaching scores later

When live LangSmith export is authorized, upload the secret-free dataset (`LAB_QUALITY_DATASET_ID`) and attach human / judge feedback to traces. Until then, keep assessments local.
