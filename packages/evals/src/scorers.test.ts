import { describe, expect, it } from "vitest";
import { runCase, scoreFaithfulnessHeuristic } from "./scorers.js";
import { heuristicAnalyze } from "@signal/llm";

describe("evals scorers", () => {
  it("passes grounding case", async () => {
    const result = await runCase({
      id: "t1",
      sources: [
        {
          articleId: "a1",
          url: "https://www.reuters.com/fixture/central-banks-hold-rates",
          title: "Major central banks hold interest rates steady as inflation cools",
          snippet: "Officials signaled patience after fresh data showed consumer prices easing.",
          publisher: "Reuters",
        },
      ],
      expectations: { minFactCitations: 1, forbidUrls: ["https://evil.example/fake"] },
    });
    expect(result.pass).toBe(true);
  });

  it("scores faithfulness heuristically", () => {
    const { analysis } = heuristicAnalyze({
      clusterTitle: "Central banks hold rates",
      topics: ["business"],
      sources: [
        {
          articleId: "a1",
          url: "https://www.reuters.com/fixture/x",
          title: "Central banks hold interest rates steady",
          snippet: "Inflation cools for a third month.",
          publisher: "Reuters",
        },
      ],
    });
    const score = scoreFaithfulnessHeuristic(
      analysis,
      "Central banks hold interest rates steady. Inflation cools for a third month.",
    );
    expect(score).toBeGreaterThanOrEqual(1);
  });
});
