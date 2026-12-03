import { describe, expect, it } from "vitest";
import { EvidencePacketSchema } from "./phase4/evidence-packet.js";
import { PreferencesSchema, StoryAnalysisSchema } from "./schemas.js";
import { briefingDigest, projectStoryLayers } from "./story-layers.js";

function analysisFixture() {
  return StoryAnalysisSchema.parse({
    whatHappened: "The central bank held rates steady.",
    whyItMatters: "Borrowing costs stay elevated for households and firms.",
    implications: "Watch the next inflation print and guidance language.",
    claims: [
      {
        id: "c1",
        text: "The committee held the policy rate.",
        label: "fact",
        citations: [
          {
            articleId: "a1",
            url: "https://www.federalreserve.gov/example",
            publisher: "Federal Reserve",
            title: "FOMC statement",
          },
        ],
      },
      {
        id: "c2",
        text: "Some analysts expect cuts later.",
        label: "prediction",
        citations: [],
        uncertaintyNote: "Prediction language only.",
      },
    ],
    framing: {
      tone: "neutral",
      emotionalLanguage: [],
      selectiveEmphasis: [],
      coverageDifferences: [
        { publisher: "Reuters", emphasis: "Hold decision" },
        { publisher: "WSJ", emphasis: "Dissent risk" },
      ],
      summary: "Outlets emphasize different angles.",
      confidence: "medium",
      evidence: [],
    },
    horizonNotes: {
      facts: ["Rate held"],
      expertPredictions: [],
      aiAnalysis: [],
      competingPerspectives: ["Markets disagree on timing"],
      uncertainty: ["Path depends on inflation"],
      monitoringSignals: ["Next CPI"],
      forecasts: [],
    },
  });
}

describe("projectStoryLayers", () => {
  it("projects eight layers without inventing packet evidence", () => {
    const layers = projectStoryLayers(analysisFixture());
    expect(layers.development).toMatch(/held rates/i);
    expect(layers.significance).toMatch(/Borrowing/i);
    expect(layers.implications).toMatch(/inflation/i);
    expect(layers.disagreement.length).toBeGreaterThan(0);
    expect(layers.watch.some((w) => /CPI|inflation|Watch/i.test(w))).toBe(true);
    expect(layers.evidenceSufficiency).toBe("partial");
  });

  it("merges packet historical context and primary support", () => {
    const packet = EvidencePacketSchema.parse({
      packetId: "pkt-1",
      eventId: "evt-1",
      createdAt: new Date().toISOString(),
      sufficiency: "partial",
      coverageLabel: "partial_research",
      primarySourceCoverage: true,
      supportingEvidence: ["FOMC statement: target range unchanged"],
      conflictingEvidence: ["Wire note: two members favored a cut"],
      historicalContext: ["Prior hike cycle paused last quarter"],
      unresolvedQuestions: ["Will guidance shift in March?"],
      documents: [
        {
          id: "d1",
          url: "https://www.federalreserve.gov/example",
          title: "FOMC statement",
          publisher: "Federal Reserve",
          retrievedAt: new Date().toISOString(),
          sourceClass: "primary",
        },
      ],
    });
    const layers = projectStoryLayers(analysisFixture(), { packet });
    expect(layers.context).toContain("Prior hike cycle paused last quarter");
    expect(layers.evidence[0]).toMatch(/target range/i);
    expect(layers.disagreement.some((d) => /cut/i.test(d))).toBe(true);
    expect(layers.packetId).toBe("pkt-1");
    expect(layers.evidenceSufficiency).toBe("partial");
  });

  it("adds personal relevance only when prefs/story connect", () => {
    const prefs = PreferencesSchema.parse({
      categories: [{ category: "business", weight: 1 }],
      professionalInterests: ["monetary policy"],
    });
    const layers = projectStoryLayers(analysisFixture(), {
      prefs,
      story: {
        id: "s1",
        title: "Federal Reserve holds rates amid sticky inflation",
        topics: ["business"],
        globalImportance: 0.8,
        summary: "monetary policy decision",
      },
    });
    expect(layers.personalRelevance).toBeTruthy();
  });

  it("briefingDigest stays concise", () => {
    const dig = briefingDigest(analysisFixture());
    expect(Object.keys(dig)).toEqual([
      "development",
      "significance",
      "implications",
    ]);
  });
});
