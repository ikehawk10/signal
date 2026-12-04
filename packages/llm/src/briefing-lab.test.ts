import { describe, expect, it } from "vitest";
import { buildSyntheticLabCorpusDump } from "@signal/domain";
import { runBriefingLab } from "./briefing-lab.js";

describe("Briefing Lab runner (unpaid)", () => {
  it("runs cached experiment end-to-end without paid calls", async () => {
    const dump = buildSyntheticLabCorpusDump({ clusterCount: 120 });
    const result = await runBriefingLab({
      dump,
      experiment: "cached",
      forceHeuristic: true,
      allowPaidInference: false,
      allowPaidSearch: false,
    });
    expect(result._meta.noPaidCalls).toBe(true);
    expect(result._meta.candidatePoolSize).toBeGreaterThanOrEqual(100);
    expect(result.publishedStories.length).toBeGreaterThanOrEqual(1);
    expect(result.publishedStories.length).toBeLessThanOrEqual(10);
    expect(result.publishedStories.every((s) => s.accuracyGate === "pass")).toBe(
      true,
    );
    expect(result.markdown).toContain("**Facts**");
    expect(result.evaluations.human).toEqual([]);
    expect(result.evaluations.structural.length).toBeGreaterThan(0);
  });

  it("runs fresh experiment with fixture research (still unpaid)", async () => {
    const dump = buildSyntheticLabCorpusDump({ clusterCount: 110 });
    const result = await runBriefingLab({
      dump,
      experiment: "fresh",
      forceHeuristic: true,
      allowPaidInference: false,
      allowPaidSearch: false,
    });
    expect(result._meta.noPaidCalls).toBe(true);
    expect(result._meta.costEstimateUsd.search).toBe(0);
    expect(result.publishedStories.length).toBeGreaterThanOrEqual(1);
    expect(result.compare.productionCount).toBe(8);
  });
});
