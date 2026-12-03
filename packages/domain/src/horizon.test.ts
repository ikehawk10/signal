import { describe, expect, it } from "vitest";
import {
  assessHorizonEligibility,
  associateClustersToTrends,
  briefingHorizonOverlapCount,
  buildHorizonEntry,
  composeHorizonEntries,
  HORIZON_ENTRY_MAX,
  projectHorizonNotes,
  revisitForecastRegister,
  selectHorizon,
  shouldExcludeFromHorizon,
  stableTrendKey,
  suggestNarrativeLink,
  textOverlap,
} from "./horizon.js";
import { PreferencesSchema, StoryAnalysisSchema } from "./schemas.js";
import { selectBriefing } from "./personalization.js";

const prefs = PreferencesSchema.parse({
  categories: [
    { category: "technology", weight: 1 },
    { category: "security", weight: 0.8 },
    { category: "business", weight: 0.5 },
  ],
  briefingLength: 5,
});

function analysisFixture(overrides: Record<string, unknown> = {}) {
  return StoryAnalysisSchema.parse({
    whatHappened: "Insurers published new coastal risk models.",
    whyItMatters: "A structural shift in decade-scale climate underwriting.",
    implications: "Monitor reinsurance pricing trajectory into next year.",
    claims: [
      {
        id: "c1",
        text: "Insurers published new coastal models",
        label: "fact",
        citations: [
          {
            articleId: "a1",
            url: "https://example.com/a",
            publisher: "Ex",
          },
        ],
      },
      {
        id: "c2",
        text: "Rates may keep rising",
        label: "forecast",
        citations: [],
      },
    ],
    framing: { tone: "neutral", coverageDifferences: [], summary: "Measured." },
    horizonNotes: {
      facts: ["Insurers published new coastal models."],
      expertPredictions: [
        "Analysts predict coastal premiums rise through the decade.",
      ],
      aiAnalysis: [
        "Signal analysis: structural trend favors higher coastal risk pricing.",
      ],
      competingPerspectives: [
        "Optimistic scenario: adaptation spending offsets premiums.",
        "Pessimistic scenario: retreat accelerates.",
      ],
      uncertainty: ["Models use incomplete parcel data."],
      forecasts: [
        {
          id: "f1",
          text: "Analysts predict coastal premiums rise through the decade.",
          horizon: "decade",
          status: "open",
        },
        {
          id: "f2",
          text: "Signal analysis: structural trend favors higher coastal risk pricing.",
          horizon: "near-term",
          status: "open",
        },
      ],
    },
    ...overrides,
  });
}

describe("horizon eligibility", () => {
  it("excludes isolated breaking events and trivial headlines", () => {
    expect(
      shouldExcludeFromHorizon({
        id: "b",
        title: "Breaking: overnight raid sparks live updates from capital",
        topics: ["security"],
        globalImportance: 0.95,
        freshnessHours: 1,
        summary: "Developing now with minute-by-minute coverage.",
      }),
    ).toBe(true);

    expect(
      shouldExcludeFromHorizon({
        id: "t",
        title: "Celebrity box office gossip goes viral overnight",
        topics: ["culture"],
        globalImportance: 0.4,
      }),
    ).toBe(true);
  });

  it("includes structural, technological, and persistent pattern signals", () => {
    const climate = assessHorizonEligibility({
      id: "c",
      title: "Insurers reprice coastal risk as climate outlook hardens",
      topics: ["climate", "business"],
      globalImportance: 0.78,
      summary:
        "A structural multi-year shift in underwriting as decade-scale forecasts tighten.",
      sourceCount: 3,
    });
    expect(climate.eligible).toBe(true);
    expect(climate.kinds).toEqual(
      expect.arrayContaining(["structural_change", "persistent_pattern"]),
    );

    const aiJobs = assessHorizonEligibility({
      id: "ai",
      title: "AI tooling reshapes software engineering employment trends",
      topics: ["technology"],
      globalImportance: 0.7,
      summary: "Sustained automation trajectory across multi-year hiring plans.",
      sourceCount: 2,
    });
    expect(aiJobs.eligible).toBe(true);
    expect(aiJobs.kinds).toEqual(
      expect.arrayContaining(["technological_development"]),
    );
  });
});

describe("horizon selection vs briefing", () => {
  const stories = [
    {
      id: "breaking",
      title: "Breaking: overnight raid sparks live updates from capital",
      topics: ["security"],
      globalImportance: 0.92,
      freshnessHours: 2,
      summary: "Developing now with minute-by-minute coverage.",
    },
    {
      id: "chips-today",
      title: "Chipmakers post quarterly earnings beat",
      topics: ["technology", "business"],
      globalImportance: 0.7,
      summary: "This morning markets reacted to inventory figures.",
    },
    {
      id: "climate-shift",
      title: "Insurers reprice coastal risk as climate outlook hardens",
      topics: ["climate", "business"],
      globalImportance: 0.78,
      summary:
        "A structural shift in long-term underwriting as decade-scale forecasts tighten.",
      sourceCount: 3,
    },
    {
      id: "supply-chain",
      title: "Semiconductor supply-chain realignment spans multiple years",
      topics: ["technology"],
      globalImportance: 0.74,
      previouslyReported: true,
      summary: "Trajectory watch: capacity and export regulation scenarios diverge.",
      sourceCount: 2,
    },
    {
      id: "culture",
      title: "Quiet festival returns after restoration",
      topics: ["culture"],
      globalImportance: 0.25,
    },
    {
      id: "diplomacy",
      title: "Trade corridor diplomacy enters a multi-year institutional phase",
      topics: ["world", "security"],
      globalImportance: 0.8,
      summary: "Structural outlook: scenario planning across allied regulators.",
      sourceCount: 2,
    },
    {
      id: "ai-labor",
      title: "AI inference costs reshape software engineering employment",
      topics: ["technology"],
      globalImportance: 0.76,
      summary: "Sustained technological development in labor markets over years.",
      sourceCount: 2,
    },
  ];

  it("selects eligible trends distinct from Briefing with capped overlap", () => {
    const briefing = selectBriefing(stories, prefs);
    const horizon = selectHorizon(stories, prefs, {
      count: HORIZON_ENTRY_MAX,
      briefingIds: briefing.map((b) => b.id),
      maxBriefingOverlap: 1,
    });
    const horizonIds = horizon.map((h) => h.id);
    expect(
      briefingHorizonOverlapCount(
        briefing.map((b) => b.id),
        horizonIds,
      ),
    ).toBeLessThanOrEqual(1);
    expect(horizon.length).toBeGreaterThan(0);
    expect(horizon.length).toBeLessThanOrEqual(HORIZON_ENTRY_MAX);
    expect(horizon.every((h) => h.eligibility.eligible)).toBe(true);
    expect(horizonIds).not.toContain("breaking");
    expect(horizonIds.join(",")).not.toBe(briefing.map((b) => b.id).join(","));
  });

  it("associates multiple events under durable trend keys", () => {
    const trends = associateClustersToTrends([
      stories.find((s) => s.id === "supply-chain")!,
      {
        id: "chips-capex",
        title: "Chipmakers expand multi-year capacity under export regulation",
        topics: ["technology"],
        globalImportance: 0.72,
        summary: "Semiconductor trajectory continues across fabrication policy.",
        sourceCount: 2,
      },
      stories.find((s) => s.id === "climate-shift")!,
    ]);
    expect(trends.length).toBeGreaterThanOrEqual(1);
    expect(trends.some((t) => t.clusterIds.length >= 1)).toBe(true);
    expect(stableTrendKey({ title: "AI employment", topics: ["technology"] })).toMatch(
      /^trend:/,
    );
  });

  it("suggests narrative links without inventing ids", () => {
    expect(
      suggestNarrativeLink(
        { title: "Border conflict diplomacy", topics: ["security"] },
        [{ id: "n1", title: "Border conflict watch", topics: ["security"] }],
      ),
    ).toBe("n1");
    expect(
      suggestNarrativeLink(
        { title: "Unrelated museum exhibit", topics: ["culture"] },
        [{ id: "n1", title: "Border conflict watch", topics: ["security"] }],
      ),
    ).toBeUndefined();
  });
});

describe("forecast revisit + attribution", () => {
  it("measures token overlap", () => {
    expect(
      textOverlap(
        "Coastal insurance rates will rise over the next decade",
        "Coastal insurance rates confirmed rising over the next decade",
      ),
    ).toBeGreaterThan(0.4);
  });

  it("confirms, falsifies, and revisits from evidence without deleting history", () => {
    const prior = [
      {
        id: "1",
        text: "Coastal insurance rates will rise over the next decade",
        status: "open" as const,
      },
      {
        id: "2",
        text: "Export controls will collapse semiconductor capacity this year",
        status: "open" as const,
      },
      {
        id: "3",
        text: "Multipolar trade corridors remain under watch",
        status: "open" as const,
      },
    ];
    const decisions = revisitForecastRegister(prior, [
      "Coastal insurance rates will rise over the next decade — confirmed by new filings",
      "Export controls will collapse semiconductor capacity this year was falsified; capacity stabilized",
      "Multipolar trade corridors remain under watch in regional diplomacy coverage",
    ]);
    expect(decisions.find((d) => d.id === "1")?.status).toBe("confirmed");
    expect(decisions.find((d) => d.id === "2")?.status).toBe("falsified");
    expect(decisions.find((d) => d.id === "3")?.status).toBe("revisited");
  });

  it("projects expert vs Signal analysis without inventing experts", () => {
    const projected = projectHorizonNotes(analysisFixture())!;
    expect(projected.emergingTrends.length).toBeGreaterThan(0);
    expect(projected.forecasts.find((f) => f.id === "f1")?.attribution).toBe(
      "expert",
    );
    expect(projected.forecasts.find((f) => f.id === "f1")?.kind).toBe("expert");
    expect(projected.forecasts.find((f) => f.id === "f2")?.attribution).toBe(
      "signal_analysis",
    );
    expect(projected.forecasts.find((f) => f.id === "f2")?.kind).toBe(
      "signal_scenario",
    );
    expect(
      projected.forecasts.every((f) => f.confidence !== undefined),
    ).toBe(true);
  });
});

describe("horizon entries", () => {
  it("builds editorial entries and composes a capped slate", () => {
    const story = {
      id: "climate-shift",
      title: "Insurers reprice coastal risk as climate outlook hardens",
      topics: ["climate", "business"],
      globalImportance: 0.78,
      summary:
        "A structural shift in long-term underwriting as decade-scale forecasts tighten.",
      sourceCount: 3,
    };
    const entry = buildHorizonEntry(story, analysisFixture(), prefs);
    expect(entry).not.toBeNull();
    expect(entry!.emergingDevelopment).toBeTruthy();
    expect(entry!.whyItMattersOverTime).toBeTruthy();
    expect(entry!.watchNext.length).toBeGreaterThan(0);

    const weak = buildHorizonEntry(
      {
        id: "breaking",
        title: "Breaking: overnight raid sparks live updates from capital",
        topics: ["security"],
        globalImportance: 0.95,
        summary: "Developing now.",
      },
      analysisFixture({
        whatHappened: "Overnight raid reported.",
        whyItMatters: "Security forces responded.",
        implications: "More updates expected tonight.",
        horizonNotes: undefined,
      }),
      prefs,
    );
    expect(weak).toBeNull();

    const composed = composeHorizonEntries(
      [story],
      new Map([[story.id, analysisFixture()]]),
      prefs,
    );
    expect(composed.length).toBe(1);
    expect(composed[0]?.trendKey).toMatch(/^trend:/);
  });
});
