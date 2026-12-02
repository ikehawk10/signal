import { describe, expect, it } from "vitest";
import { StoryAnalysisSchema } from "@signal/domain";
import { heuristicAnalyze } from "./analyze.js";

describe("llm analyze", () => {
  const input = {
    clusterTitle: "Central banks hold rates",
    topics: ["business"],
    sources: [
      {
        articleId: "a1",
        url: "https://www.reuters.com/fixture/central-banks-hold-rates",
        title: "Major central banks hold interest rates steady as inflation cools",
        snippet: "Officials signaled patience after fresh data showed consumer prices easing.",
        publisher: "Reuters",
      },
      {
        articleId: "a2",
        url: "https://apnews.com/fixture/central-banks-hold",
        title: "Central banks keep rates unchanged amid cooling inflation",
        snippet: "Policy makers left benchmarks unchanged.",
        publisher: "Associated Press",
      },
    ],
  };

  it("produces schema-valid heuristic analysis with grounded citations", () => {
    const { analysis, stages } = heuristicAnalyze(input);
    const parsed = StoryAnalysisSchema.parse(analysis);
    expect(parsed.claims.some((c) => c.label === "fact")).toBe(true);
    for (const claim of parsed.claims) {
      for (const c of claim.citations) {
        expect(input.sources.map((s) => s.url)).toContain(c.url);
      }
    }
    expect(parsed.sourceLeans[0]?.lean).not.toBeUndefined();
    expect(stages.length).toBeGreaterThanOrEqual(8);
    expect(parsed.analysisPass).toBe("single_pass_heuristic");
    expect(stages.every((s) => s.execution === "single_pass_checklist")).toBe(true);
    expect(parsed.evidenceIntegrity?.groundedClaimCount).toBeGreaterThan(0);
    expect(parsed.warnings.some((w) => /DEGRADED/i.test(w))).toBe(true);
  });

  it("rejects malformed llm-shaped payloads via zod", () => {
    expect(() =>
      StoryAnalysisSchema.parse({
        whatHappened: "x",
        // missing required fields
      }),
    ).toThrow();
  });
});
