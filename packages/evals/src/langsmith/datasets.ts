/**
 * Reusable LangSmith-oriented datasets for Lab quality dimensions.
 * Fixtures are secret-free and safe for CI.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { LabEvalExample } from "./types.js";

const here = dirname(fileURLToPath(import.meta.url));

export function loadLabQualityDataset(): LabEvalExample[] {
  const path = join(here, "../../cases/langsmith-lab-quality.json");
  const raw = JSON.parse(readFileSync(path, "utf8")) as LabEvalExample[];
  return raw;
}

export const LAB_QUALITY_DATASET_ID = "signal-lab-quality-v1";

export const LAB_QUALITY_DIMENSIONS = [
  "factual_accuracy",
  "claim_to_source_grounding",
  "primary_source_quality",
  "independent_corroboration",
  "investigative_depth",
  "question_completeness",
  "narrative_coherence",
  "editorial_significance",
  "uncertainty_expression",
  "unsupported_claims_or_fabricated_citations",
] as const;

/**
 * Describe how to map Signal fixtures into LangSmith datasets once the
 * founder authorizes live export. Does not perform network I/O.
 */
export function describeLangSmithDatasetPlan(): Record<string, unknown> {
  return {
    datasetId: LAB_QUALITY_DATASET_ID,
    dimensions: LAB_QUALITY_DIMENSIONS,
    layers: {
      deterministic: "CI default — packages/evals/src/langsmith/deterministic.ts",
      human: "Offline rubric — HUMAN_EDITORIAL_RUBRIC",
      llm_judge:
        "Optional — requires SIGNAL_LANGSMITH_JUDGE_EVALS + SIGNAL_LANGSMITH_JUDGE_AUTHORIZED",
    },
    initialFixtures: [
      "packages/evals/cases/langsmith-lab-quality.json",
      "Project store docs/briefing-lab-v2-live-3/* (sanitized schema-rejection hold)",
      "V2 fixture worlds (corroborated_primary, secondary_flood)",
    ],
    v1VsV2: "Tag examples with researchEngine and compare paired scores",
    exportPolicy:
      "Do not upload real Signal edition content until founder authorizes LangSmith export",
  };
}
