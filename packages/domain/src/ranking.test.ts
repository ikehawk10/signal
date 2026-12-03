import { describe, expect, it } from "vitest";
import { PreferencesSchema } from "./schemas.js";
import { explainInclusion, scoreSignificance } from "./ranking.js";
import { rankForBriefing, selectBriefing } from "./personalization.js";

describe("editorial ranking", () => {
  const prefs = PreferencesSchema.parse({
    categories: [
      { category: "technology", weight: 1 },
      { category: "business", weight: 0.6 },
    ],
    briefingLength: 5,
  });

  it("prefers editorial significance over popularity", () => {
    const stories = [
      {
        id: "viral",
        title: "Celebrity notebook restoration goes viral",
        topics: ["culture"],
        globalImportance: 0.25,
        popularityScore: 0.99,
        publishers: ["Buzz"],
      },
      {
        id: "rates",
        title: "Central banks hold rates amid inflation uncertainty",
        topics: ["business"],
        globalImportance: 0.88,
        popularityScore: 0.05,
        publishers: ["Reuters"],
      },
      {
        id: "chips",
        title: "Chipmakers expand AI fabrication capacity",
        topics: ["technology"],
        globalImportance: 0.55,
        popularityScore: 0.8,
        publishers: ["Ars Technica"],
      },
    ];
    const ranked = rankForBriefing(stories, prefs);
    expect(ranked[0]?.id).toBe("rates");
    expect(ranked.map((s) => s.id)).not.toEqual(["viral", "chips", "rates"]);
  });

  it("enforces publisher diversity when one outlet would monopolize", () => {
    const stories = [
      {
        id: "a",
        title: "Security council meets over border conflict",
        topics: ["security"],
        globalImportance: 0.95,
        publishers: ["BBC"],
      },
      {
        id: "b",
        title: "Diplomats prepare corridor talks",
        topics: ["security"],
        globalImportance: 0.9,
        publishers: ["BBC"],
      },
      {
        id: "c",
        title: "Markets steady as inventories rise",
        topics: ["business"],
        globalImportance: 0.7,
        publishers: ["BBC"],
      },
      {
        id: "d",
        title: "Chipmakers expand capacity",
        topics: ["technology"],
        globalImportance: 0.65,
        publishers: ["BBC"],
      },
      {
        id: "e",
        title: "Quiet reef restoration shows local progress",
        topics: ["climate"],
        globalImportance: 0.5,
        publishers: ["The Guardian"],
        discoveryScore: 0.8,
      },
    ];
    const selected = selectBriefing(stories, prefs);
    const pubs = new Set(selected.flatMap((s) => s.publishers ?? []));
    expect(pubs.size).toBeGreaterThan(1);
    expect(pubs.has("The Guardian")).toBe(true);
  });

  it("emits inspectable why-included with expanded dimension signals", () => {
    const story = {
      id: "war",
      title: "Security council meets over escalating border conflict",
      topics: ["security"],
      globalImportance: 0.95,
      publishers: ["BBC", "Reuters"],
      sourceCount: 2,
      relationKinds: ["corroboration"],
      informationCompleteness: 0.7,
    };
    const explanation = explainInclusion(story, prefs, {
      experience: "briefing",
      rank: 1,
    });
    expect(explanation.whyIncluded).toMatch(/Top signals:/);
    expect(explanation.whyIncluded).toMatch(/global_consequence=/);
    expect(explanation.whyIncluded).toMatch(/Publishers:/);
    expect(explanation.dimensions.map((d) => d.key)).toEqual(
      expect.arrayContaining([
        "human_impact",
        "economic_consequence",
        "long_term_relevance",
        "evidence_quality",
        "information_completeness",
        "prior_knowledge",
      ]),
    );
    expect(explanation.precisionNote).toMatch(/Popularity/);
    const dims = scoreSignificance(story, prefs);
    expect(dims.find((d) => d.key === "global_consequence")?.score).toBeGreaterThan(0.7);
  });
});
