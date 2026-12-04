import { describe, expect, it } from "vitest";
import { PreferencesSchema } from "./schemas.js";
import {
  annotateRankingWithPersonalization,
  auditAntiFilterBubble,
  explainPersonalRelevance,
  rankForBriefing,
  selectBriefing,
  selectDiscovery,
} from "./personalization.js";

describe("personalization", () => {
  const prefs = PreferencesSchema.parse({
    categories: [
      { category: "technology", weight: 1 },
      { category: "business", weight: 0.6 },
    ],
    briefingLength: 5,
  });

  it("soft-demotes stale clusters without burying consequential floors", () => {
    const ranked = rankForBriefing(
      [
        {
          id: "fresh-tech",
          title: "Chipmakers race to expand AI fabrication capacity",
          topics: ["technology"],
          globalImportance: 0.6,
          freshnessHours: 4,
        },
        {
          id: "stale-tech",
          title: "Older chip packaging investment roundup from last week",
          topics: ["technology"],
          globalImportance: 0.61,
          freshnessHours: 96,
        },
        {
          id: "stale-war",
          title: "Security council meets over escalating border conflict",
          topics: ["security"],
          globalImportance: 0.95,
          freshnessHours: 120,
        },
      ],
      prefs,
    );
    expect(ranked[0]!.id).toBe("stale-war");
    expect(ranked.findIndex((s) => s.id === "fresh-tech")).toBeLessThan(
      ranked.findIndex((s) => s.id === "stale-tech"),
    );
  });

  const stories = [
    {
      id: "ai",
      title: "Chipmakers race to expand AI fabrication capacity",
      topics: ["technology"],
      globalImportance: 0.6,
      publishers: ["Ars Technica"],
    },
    {
      id: "war",
      title: "Security council meets over escalating border conflict",
      topics: ["security"],
      globalImportance: 0.95,
      publishers: ["BBC"],
    },
    {
      id: "museum",
      title: "Quiet restoration brings rare manuscripts online",
      topics: ["culture"],
      globalImportance: 0.3,
      discoveryScore: 0.9,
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

  it("does not suppress globally consequential news", () => {
    const ranked = rankForBriefing(stories, prefs);
    expect(ranked[0]?.id).toBe("war");
  });

  it("selects discovery outside core interests", () => {
    const discovery = selectDiscovery(stories, prefs, 1);
    expect(discovery[0]?.id).toBe("museum");
  });

  it("keeps consequential stories in briefing selection", () => {
    const briefing = selectBriefing(stories, prefs);
    expect(briefing.some((s) => s.id === "war")).toBe(true);
  });

  it("explains personal relevance in inspectable language", () => {
    const tech = explainPersonalRelevance(stories[0]!, prefs);
    expect(tech.matchedCategories).toContain("technology");
    expect(tech.whyForYou.toLowerCase()).toContain("technology");
    expect(tech.sources.some((s) => s.kind === "explicit")).toBe(true);

    const war = explainPersonalRelevance(stories[1]!, prefs);
    expect(war.outsideCoreInterests).toBe(true);
    expect(war.whyForYou.toLowerCase()).toMatch(/consequence|outside/);
  });

  it("keeps consequential stories in selectBriefing even when personal matches fill the slate", () => {
    const techHeavy = PreferencesSchema.parse({
      categories: [{ category: "technology", weight: 1 }],
      briefingLength: 5,
    });
    const corpus = [
      {
        id: "t1",
        title: "New AI chip unveiled",
        topics: ["technology"],
        globalImportance: 0.4,
      },
      {
        id: "t2",
        title: "Software firm expands cloud",
        topics: ["technology"],
        globalImportance: 0.35,
      },
      {
        id: "t3",
        title: "Internet backbone upgrade announced",
        topics: ["technology"],
        globalImportance: 0.38,
      },
      {
        id: "t4",
        title: "Cyber drills simulate ransomware",
        topics: ["technology"],
        globalImportance: 0.42,
      },
      {
        id: "t5",
        title: "Chipmakers add fabrication lines",
        topics: ["technology"],
        globalImportance: 0.45,
      },
      {
        id: "crisis",
        title: "Major military escalation at border",
        topics: ["security"],
        globalImportance: 0.96,
      },
    ];
    const selected = selectBriefing(corpus, techHeavy);
    expect(selected.some((s) => s.id === "crisis")).toBe(true);
  });

  it("anti-filter-bubble audit passes for healthy briefing + discovery", () => {
    const briefing = selectBriefing(stories, prefs);
    const discovery = selectDiscovery(stories, prefs, 1);
    const audit = auditAntiFilterBubble(briefing, stories, prefs, discovery);
    expect(audit.consequentialPreserved).toBe(true);
    expect(audit.ok).toBe(true);
  });

  it("annotates ranking with why-for-you on personal_relevance", () => {
    const annotated = annotateRankingWithPersonalization(
      {
        whyIncluded: "test",
        dimensions: [
          {
            key: "personal_relevance",
            score: 0,
            note: "old",
          },
        ],
        precisionNote: "ordinal",
      },
      stories[0]!,
      prefs,
    );
    const dim = annotated.dimensions.find((d) => d.key === "personal_relevance");
    expect(dim?.note.toLowerCase()).toContain("technology");
    expect(dim?.score).toBeGreaterThan(0.5);
  });
});
