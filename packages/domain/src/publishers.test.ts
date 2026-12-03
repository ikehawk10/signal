import { describe, expect, it } from "vitest";
import {
  canonicalPublisherName,
  publisherLookupKeys,
} from "./publishers.js";
import { lookupSourceLean, heuristicFraming } from "./media-intelligence.js";

describe("publisher normalization", () => {
  it("maps feed display names to canonical publishers", () => {
    expect(canonicalPublisherName("Reuters World RSS")).toBe("Reuters");
    expect(canonicalPublisherName("BBC News")).toBe("BBC News");
    expect(canonicalPublisherName("NPR News RSS")).toBe("NPR");
  });

  it("looks up lean via normalized keys", () => {
    const lean = lookupSourceLean("Reuters World RSS");
    expect(lean.documented).toBe(true);
    expect(lean.lean).toBe("center");
    expect(lean.reliabilityNote.toLowerCase()).toContain("not a reliability");
    expect(publisherLookupKeys("Reuters World RSS")).toContain("reuters");
  });

  it("returns unknown without inventing orientation", () => {
    const lean = lookupSourceLean("Obscure Local Gazette");
    expect(lean.lean).toBe("unknown");
    expect(lean.documented).toBe(false);
  });

  it("does not claim coverage differences for single publisher", () => {
    const framing = heuristicFraming([
      {
        publisher: "Reuters World RSS",
        title: "Rates held",
        snippet: "Officials signaled patience.",
      },
    ]);
    expect(framing.coverageDifferences).toEqual([]);
    expect(framing.summary.toLowerCase()).toContain("single");
    expect(framing.confidence).toBe("low");
  });
});
