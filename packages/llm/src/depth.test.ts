import { describe, expect, it } from "vitest";
import { buildEvidencePack, predictBudgetForDepth } from "./depth.js";

describe("adaptive reasoning depth", () => {
  it("marks thin single-source clusters as short", () => {
    const pack = buildEvidencePack({
      topics: ["world"],
      sources: [
        {
          title: "Brief note",
          snippet: "Short.",
          publisher: "Local Desk",
        },
      ],
    });
    expect(pack.sufficiency).toBe("thin");
    expect(pack.recommendedDepth).toBe("short");
  });

  it("escalates conflicting multi-source clusters to deep", () => {
    const pack = buildEvidencePack({
      topics: ["business"],
      sources: [
        {
          title: "Fed holds rates unchanged",
          snippet: "Officials left benchmarks unchanged amid easing inflation.",
          publisher: "Reuters",
        },
        {
          title: "Fed cuts rates aggressively",
          snippet: "Policy makers accelerated cuts after weak jobs data.",
          publisher: "Associated Press",
        },
        {
          title: "Markets price further easing",
          snippet: "Traders expect another move before summer.",
          publisher: "Bloomberg",
        },
      ],
    });
    expect(pack.publisherCount).toBe(3);
    expect(pack.conflictHints.length).toBeGreaterThan(0);
    expect(pack.recommendedDepth).toBe("deep");
  });

  it("does not starve num_predict budgets", () => {
    expect(predictBudgetForDepth("short", 2048)).toBeGreaterThanOrEqual(768);
    expect(predictBudgetForDepth("standard", 2048)).toBe(2048);
    expect(predictBudgetForDepth("deep", 2048)).toBe(2048);
    expect(predictBudgetForDepth("short", 400)).toBeGreaterThanOrEqual(768);
  });
});
