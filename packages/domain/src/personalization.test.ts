import { describe, expect, it } from "vitest";
import { PreferencesSchema } from "./schemas.js";
import { rankForBriefing, selectDiscovery } from "./personalization.js";

describe("personalization", () => {
  const prefs = PreferencesSchema.parse({
    categories: [
      { category: "technology", weight: 1 },
      { category: "business", weight: 0.6 },
    ],
    briefingLength: 5,
  });

  const stories = [
    {
      id: "ai",
      title: "Chipmakers race to expand AI fabrication capacity",
      topics: ["technology"],
      globalImportance: 0.6,
    },
    {
      id: "war",
      title: "Security council meets over escalating border conflict",
      topics: ["security"],
      globalImportance: 0.95,
    },
    {
      id: "museum",
      title: "Quiet restoration brings rare manuscripts online",
      topics: ["culture"],
      globalImportance: 0.3,
      discoveryScore: 0.9,
    },
    {
      id: "markets",
      title: "Markets steady as business inventories rise",
      topics: ["business"],
      globalImportance: 0.55,
    },
  ];

  it("does not suppress globally consequential news", () => {
    const ranked = rankForBriefing(stories, prefs);
    expect(ranked[0]?.id).toBe("war");
  });

  it("selects discovery outside core interests", () => {
    const discovery = selectDiscovery(stories, prefs, 1);
    expect(discovery[0]?.id).toBe("museum");
  });
});
