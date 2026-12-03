import { describe, expect, it } from "vitest";
import {
  briefingHorizonOverlapCount,
  projectHorizonNotes,
  revisitForecastRegister,
  selectHorizon,
  scoreHorizonFit,
  textOverlap,
} from "./horizon.js";
import { PreferencesSchema, StoryAnalysisSchema } from "./schemas.js";
import { selectBriefing } from "./personalization.js";

describe("horizon selection", () => {
  const prefs = PreferencesSchema.parse({
    categories: [
      { category: "technology", weight: 1 },
      { category: "security", weight: 0.8 },
    ],
    briefingLength: 5,
  });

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
      id: "health-beat",
      title: "Hospital staffing brief updated overnight",
      topics: ["health"],
      globalImportance: 0.58,
      freshnessHours: 3,
      summary: "Breaking local staffing numbers for this morning’s briefing.",
    },
  ];

  it("scores structural outlooks above breaking urgency", () => {
    const structural = scoreHorizonFit(stories.find((s) => s.id === "climate-shift")!);
    const breaking = scoreHorizonFit(stories.find((s) => s.id === "breaking")!);
    expect(structural.score).toBeGreaterThan(breaking.score);
  });

  it("selects Horizon distinct from Briefing with capped overlap", () => {
    const briefing = selectBriefing(stories, prefs);
    const horizon = selectHorizon(stories, prefs, {
      count: 3,
      briefingIds: briefing.map((b) => b.id),
      maxBriefingOverlap: 1,
    });
    const horizonIds = horizon.map((h) => h.id);
    const overlap = briefingHorizonOverlapCount(
      briefing.map((b) => b.id),
      horizonIds,
    );
    expect(overlap).toBeLessThanOrEqual(1);
    expect(
      horizonIds.some((id) =>
        ["climate-shift", "supply-chain", "diplomacy"].includes(id),
      ),
    ).toBe(true);
    // Pure breaking lead should not dominate Horizon when structural options exist.
    expect(horizon[0]?.id).not.toBe("breaking");
    // Horizon must not equal the Briefing id list.
    expect(horizonIds.join(",")).not.toBe(briefing.map((b) => b.id).join(","));
  });
});

describe("forecast revisit", () => {
  it("measures token overlap", () => {
    expect(
      textOverlap(
        "Coastal insurance rates will rise over the next decade",
        "Coastal insurance rates confirmed rising over the next decade",
      ),
    ).toBeGreaterThan(0.4);
  });

  it("confirms, falsifies, and revisits from evidence", () => {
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

  it("can expire unmatched open forecasts", () => {
    const [decision] = revisitForecastRegister(
      [{ id: "x", text: "Totally unrelated orbital mining boom", status: "open" }],
      ["Coastal insurance rates rose"],
      { expireUnmatchedOpen: true },
    );
    expect(decision?.status).toBe("expired");
  });
});

describe("projectHorizonNotes", () => {
  it("fills additive layers and attribution without inventing experts", () => {
    const analysis = StoryAnalysisSchema.parse({
      clusterId: "c1",
      whatHappened: "Insurers published new coastal models.",
      whyItMatters: "A structural shift in decade-scale climate underwriting.",
      implications: "Monitor reinsurance pricing trajectory into next year.",
      claims: [
        {
          id: "c1",
          text: "Rates may keep rising",
          label: "forecast",
          citations: [{ articleId: "a1", url: "https://example.com/a", publisher: "Ex" }],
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
    });

    const projected = projectHorizonNotes(analysis)!;
    expect(projected.emergingTrends.length).toBeGreaterThan(0);
    expect(projected.structuralChanges.length).toBeGreaterThan(0);
    expect(projected.competingScenarios.length).toBeGreaterThan(0);
    expect(projected.monitoringSignals.length).toBeGreaterThan(0);
    expect(projected.forecasts.find((f) => f.id === "f1")?.attribution).toBe(
      "expert",
    );
    expect(projected.forecasts.find((f) => f.id === "f2")?.attribution).toBe(
      "signal_analysis",
    );
  });
});
