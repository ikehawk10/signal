import { describe, expect, it } from "vitest";
import {
  CITATION_NOT_CORRECTNESS,
  factClaimsSmuggleForecast,
  horizonDistinctFromBriefing,
  partitionWarnings,
  summaryLooksPathologicallyTruncated,
  truncateAtWord,
} from "./trust.js";

describe("trust helpers", () => {
  it("keeps citation≠correctness copy stable", () => {
    expect(CITATION_NOT_CORRECTNESS.toLowerCase()).toContain("does not prove");
  });

  it("routes RSS/HTTP failures to technical diagnostics", () => {
    const { consumer, technical } = partitionWarnings([
      "RSS fetch failed 404 for https://www.reutersagency.com/feed/?taxonomy=best-topics&post_type=best",
      "DEGRADED: Generated without a live LLM API key",
      "Ollama validation fail count=2 latency=4400ms",
    ]);
    expect(technical.some((w) => /404|RSS/i.test(w))).toBe(true);
    expect(technical.some((w) => /Ollama/i.test(w))).toBe(true);
    expect(consumer.some((w) => /unavailable|degraded/i.test(w))).toBe(true);
    expect(consumer.join(" ")).not.toMatch(/reutersagency|404/);
  });

  it("flags forecast language labeled as fact", () => {
    const bad = factClaimsSmuggleForecast([
      {
        id: "1",
        text: "Analysts predict wider adoption next year",
        label: "fact",
        citations: [],
        contradictedBy: [],
      },
      {
        id: "2",
        text: "Rates were held unchanged",
        label: "fact",
        citations: [],
        contradictedBy: [],
      },
    ]);
    expect(bad).toHaveLength(1);
    expect(bad[0]!.id).toBe("1");
  });

  it("detects pathological summary truncation", () => {
    expect(
      summaryLooksPathologicallyTruncated("Short cut…", 500),
    ).toBe(true);
    expect(
      summaryLooksPathologicallyTruncated(
        "A full sentence retained from the source snippet about central banks holding rates as inflation cools for a third month while officials signal patience.",
        160,
      ),
    ).toBe(false);
  });

  it("truncates on word boundaries", () => {
    const out = truncateAtWord("alpha beta gamma delta epsilon", 18);
    expect(out.endsWith("…")).toBe(true);
    expect(out.includes("alp…")).toBe(false);
  });

  it("requires horizon layers distinct from briefing lead", () => {
    expect(
      horizonDistinctFromBriefing("Banks hold rates.", {
        facts: ["Banks hold rates."],
        expertPredictions: [],
        aiAnalysis: [],
        competingPerspectives: [],
        uncertainty: [],
        forecasts: [],
      }),
    ).toBe(false);
    expect(
      horizonDistinctFromBriefing("Banks hold rates.", {
        facts: ["Policy rate unchanged in latest decision."],
        expertPredictions: ["Some desks expect cuts later this year."],
        aiAnalysis: ["Trajectory depends on incoming inflation prints."],
        competingPerspectives: [],
        uncertainty: ["Snippet-level only."],
        forecasts: [],
      }),
    ).toBe(true);
  });
});
