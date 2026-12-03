import { describe, expect, it } from "vitest";
import { PreferencesSchema } from "./schemas.js";
import {
  selectDiscoveryStories,
  selectForExperiences,
  selectHorizonStories,
} from "./selection.js";

describe("experience-specific selection", () => {
  const prefs = PreferencesSchema.parse({
    categories: [
      { category: "technology", weight: 1 },
      { category: "business", weight: 0.5 },
    ],
    briefingLength: 5,
  });

  const stories = [
    {
      id: "war",
      title: "Security council meets over escalating border conflict",
      topics: ["security"],
      globalImportance: 0.95,
      publishers: ["BBC"],
    },
    {
      id: "ai",
      title: "Chipmakers expand AI fabrication capacity",
      topics: ["technology"],
      globalImportance: 0.6,
      publishers: ["Ars Technica"],
    },
    {
      id: "reef",
      title: "Community-led reef restoration shows measurable recovery",
      topics: ["climate"],
      globalImportance: 0.45,
      discoveryScore: 0.92,
      publishers: ["Good News Network"],
    },
    {
      id: "museum",
      title: "Quiet restoration brings rare manuscripts online",
      topics: ["culture"],
      globalImportance: 0.3,
      discoveryScore: 0.88,
      publishers: ["The Guardian"],
    },
    {
      id: "markets",
      title: "Markets steady as business inventories rise",
      topics: ["business"],
      globalImportance: 0.55,
      publishers: ["Bloomberg"],
    },
  ];

  it("selects Horizon by longer-horizon consequence not personal taste alone", () => {
    const horizon = selectHorizonStories(stories, 2);
    expect(horizon[0]?.id).toBe("war");
  });

  it("selects Discovery for constructive / overlooked stories", () => {
    const discovery = selectDiscoveryStories(stories, prefs, 2);
    const ids = discovery.map((d) => d.id);
    expect(ids.some((id) => id === "reef" || id === "museum")).toBe(true);
    expect(ids.includes("ai")).toBe(false);
  });

  it("keeps experience policies distinct with limited overlap", () => {
    const selected = selectForExperiences(stories, prefs, {
      horizonCount: 3,
      discoveryCount: 2,
    });
    expect(selected.briefing.some((b) => b.id === "war")).toBe(true);
    expect(selected.discovery.every((d) => d.id !== "ai")).toBe(true);
    // Discovery should not be identical to briefing set.
    const briefingIds = [...selected.briefing.map((b) => b.id)].sort().join(",");
    const discoveryIds = [...selected.discovery.map((d) => d.id)].sort().join(",");
    expect(discoveryIds).not.toBe(briefingIds);
    expect(
      selected.discovery.some(
        (d) => d.id === "reef" || d.id === "museum" || !selected.briefing.some((b) => b.id === d.id),
      ),
    ).toBe(true);
  });
});
