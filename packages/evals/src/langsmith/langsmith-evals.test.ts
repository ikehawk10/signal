import { describe, expect, it } from "vitest";
import {
  describeLangSmithDatasetPlan,
  loadLabQualityDataset,
  resolveJudgeAuthorization,
  runDeterministicLabEval,
  runLlmJudgeLabEval,
  HUMAN_EDITORIAL_RUBRIC,
} from "./index.js";

describe("langsmith lab evals", () => {
  it("loads secret-free quality dataset covering required dimensions", () => {
    const dataset = loadLabQualityDataset();
    expect(dataset.length).toBeGreaterThanOrEqual(4);
    const plan = describeLangSmithDatasetPlan();
    expect(plan.dimensions).toEqual(
      expect.arrayContaining([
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
      ]),
    );
    expect(HUMAN_EDITORIAL_RUBRIC).toHaveLength(10);
  });

  it("passes corroborated primary publish fixture", () => {
    const example = loadLabQualityDataset().find(
      (e) => e.id === "v2-fixture-corroborated-primary-publish",
    )!;
    const result = runDeterministicLabEval(example);
    expect(result.pass).toBe(true);
  });

  it("holds secondary flood and live-3 schema rejection fixtures", () => {
    for (const id of [
      "v2-fixture-secondary-flood-hold",
      "v2-live3-director-schema-rejection-hold",
    ]) {
      const example = loadLabQualityDataset().find((e) => e.id === id)!;
      const result = runDeterministicLabEval(example);
      expect(result.pass, id).toBe(true);
      expect(example.expectations.publishDecision).toBe("hold");
    }
  });

  it("fails fabricated citation fixture", () => {
    const example = loadLabQualityDataset().find(
      (e) => e.id === "v2-fabricated-citation-fail",
    )!;
    const result = runDeterministicLabEval(example);
    expect(result.pass).toBe(false);
    expect(
      result.checks.some(
        (c) =>
          c.dimension === "unsupported_claims_or_fabricated_citations" &&
          !c.pass,
      ),
    ).toBe(true);
  });

  it("keeps LLM judge off by default", async () => {
    const auth = resolveJudgeAuthorization({});
    expect(auth.enabled).toBe(false);
    const example = loadLabQualityDataset()[0]!;
    const result = await runLlmJudgeLabEval(example, { env: {} });
    expect(result.checks[0]?.name).toBe("llm_judge_skipped");
    expect(result.pass).toBe(true);
  });

  it("refuses judge without explicit authorization even when enabled", async () => {
    const auth = resolveJudgeAuthorization({
      SIGNAL_LANGSMITH_JUDGE_EVALS: "true",
    });
    expect(auth.authorized).toBe(false);
    const example = loadLabQualityDataset()[0]!;
    const result = await runLlmJudgeLabEval(example, {
      env: { SIGNAL_LANGSMITH_JUDGE_EVALS: "true" },
      runner: async () => ({ content: "{}" }),
    });
    expect(result.checks[0]?.name).toBe("llm_judge_skipped");
  });

  it("runs injected judge only when fully authorized", async () => {
    const example = loadLabQualityDataset()[0]!;
    const result = await runLlmJudgeLabEval(example, {
      env: {
        SIGNAL_LANGSMITH_JUDGE_EVALS: "true",
        SIGNAL_LANGSMITH_JUDGE_AUTHORIZED: "true",
      },
      runner: async () => ({
        content: JSON.stringify({
          scores: {
            factual_accuracy: 2,
            claim_to_source_grounding: 2,
          },
          notes: "offline mock judge",
        }),
      }),
    });
    expect(result.pass).toBe(true);
    expect(result.checks.some((c) => c.name.startsWith("judge:"))).toBe(true);
  });
});
