import { describe, expect, it } from "vitest";
import {
  AWARD_CEREMONY_RE,
  COMMEMORATIVE_RE,
  assessHorizonEligibility,
  associateClustersToTrends,
  briefingHorizonOverlapCount,
  buildHorizonEntry,
  classifyDevelopmentRelation,
  composeHorizonEntries,
  countIndependentDevelopments,
  HORIZON_ENTRY_MAX,
  projectHorizonNotes,
  revisitForecastRegister,
  selectHorizon,
  shouldExcludeFromHorizon,
  stableTrendKey,
  suggestNarrativeLink,
  textOverlap,
} from "./horizon.js";
import {
  composeTrendIntelligence,
  HORIZON_RETIRED_STATUS,
  isGenericTrendTitle,
  isPersistedTrendIneligibleForReader,
  isReaderVisibleHorizonStatus,
  planStaleHorizonRetirements,
  replayTrendIntelligenceFromDump,
  synthesizeTrendHeadline,
} from "./horizon-trends.js";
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
  it("excludes IEEE anniversary and Apple App of the Year as structural trends", () => {
    const ieee = {
      id: "ieee-anniv",
      title: "IEEE Spectrum celebrates 60 years of innovation and coverage",
      topics: ["technology"],
      globalImportance: 0.88,
      summary:
        "A retrospective look back over the years of engineering progress and hall of fame moments.",
      sourceCount: 4,
    };
    const appleAward = {
      id: "apple-aoty",
      title: "Apple names Quiet Focus App of the Year for iPhone",
      topics: ["technology"],
      globalImportance: 0.9,
      summary:
        "The App Store awards ceremony named Quiet Focus best app of the year after strong downloads.",
      sourceCount: 3,
    };

    expect(COMMEMORATIVE_RE.test(`${ieee.title} ${ieee.summary}`)).toBe(true);
    expect(AWARD_CEREMONY_RE.test(`${appleAward.title} ${appleAward.summary}`)).toBe(
      true,
    );
    expect(shouldExcludeFromHorizon(ieee)).toBe(true);
    expect(shouldExcludeFromHorizon(appleAward)).toBe(true);

    const ieeeElig = assessHorizonEligibility(ieee);
    const appleElig = assessHorizonEligibility(appleAward);
    expect(ieeeElig.eligible).toBe(false);
    expect(ieeeElig.exclusionReason).toBe("commemorative_event");
    expect(appleElig.eligible).toBe(false);
    expect(appleElig.exclusionReason).toBe("award_ceremony");

    const slate = selectHorizon([ieee, appleAward], prefs, { count: 5 });
    expect(slate.map((s) => s.id)).toEqual([]);

    const composed = composeTrendIntelligence(
      [ieee, appleAward],
      new Map([
        [ieee.id, analysisFixture({ whatHappened: ieee.summary })],
        [appleAward.id, analysisFixture({ whatHappened: appleAward.summary })],
      ]),
      prefs,
    );
    expect(composed).toEqual([]);
  });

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

describe("composeTrendIntelligence", () => {
  it("requires multi-event support and synthesizes informative trend copy", () => {
    const chipA = {
      id: "chips-a",
      title: "Chipmakers expand multi-year capacity under export regulation",
      topics: ["technology"],
      globalImportance: 0.74,
      summary:
        "Semiconductor supply-chain realignment spans fabrication policy and capacity.",
      sourceCount: 2,
      previouslyReported: true,
    };
    const chipB = {
      id: "chips-b",
      title: "Export controls reshape semiconductor fabrication investment",
      topics: ["technology"],
      globalImportance: 0.72,
      summary:
        "Ongoing trajectory: allied regulators diverge on capacity and trade corridor rules.",
      sourceCount: 2,
    };
    const loneAward = {
      id: "award",
      title: "Startup wins App of the Year award at industry night",
      topics: ["technology"],
      globalImportance: 0.8,
      summary: "Named best product of the year after a ceremony in Cupertino.",
      sourceCount: 2,
    };

    const analysisA = analysisFixture({
      headline: "Semiconductor capacity race hardens under export rules",
      whatHappened: chipA.summary,
      whyItMatters: "Multi-year fabrication policy is reallocating capital.",
      horizonNotes: {
        facts: ["Foundries announced multi-year capacity expansions."],
        structuralChanges: [
          "Allied export controls are forcing a multi-year semiconductor capacity realignment.",
        ],
        emergingTrends: [
          "Capex is shifting toward geopolitically trusted fabrication nodes.",
        ],
        competingPerspectives: [
          "Optimistic: allied fabs close the gap within five years.",
          "Pessimistic: fragmented standards raise unit costs permanently.",
        ],
        monitoringSignals: [
          "Track quarterly leading-edge wafer starts at trusted fabs.",
        ],
        uncertainty: ["Permit timelines remain opaque."],
        expertPredictions: [],
        aiAnalysis: [
          "Signal scenario: dual-track supply chains become the default by 2028.",
        ],
        forecasts: [],
      },
    });
    const analysisB = analysisFixture({
      headline: "Fabrication investment follows the export-control map",
      whatHappened: chipB.summary,
      whyItMatters: "Policy divergence is becoming a durable cost structure.",
    });

    const entries = composeTrendIntelligence(
      [chipA, chipB, loneAward],
      new Map([
        [chipA.id, analysisA],
        [chipB.id, analysisB],
        [
          loneAward.id,
          analysisFixture({
            whatHappened: loneAward.summary,
            headline: "App of the Year ceremony highlights a niche tool",
          }),
        ],
      ]),
      prefs,
    );

    expect(entries.length).toBeGreaterThanOrEqual(1);
    expect(entries.every((e) => !/app of the year/i.test(e.title))).toBe(true);
    expect(entries.some((e) => e.clusterIds.length >= 2)).toBe(true);
    const lead = entries[0]!;
    expect(isGenericTrendTitle(lead.title)).toBe(false);
    expect(lead.watchNext.length).toBeGreaterThan(0);
    expect(lead.plausibleFutures.length + lead.disagreements.length).toBeGreaterThan(
      0,
    );
    expect(lead.emergingDevelopment).not.toMatch(/PACKET_|RESEARCH_/);

    const assoc = associateClustersToTrends([chipA, chipB])[0]!;
    const headline = synthesizeTrendHeadline(assoc, [analysisA, analysisB]);
    expect(headline.length).toBeGreaterThan(20);
    expect(isGenericTrendTitle(headline)).toBe(false);
  });

  it("replays offline from a persisted dump without inventing weak padding", () => {
    const replayed = replayTrendIntelligenceFromDump({
      stories: [
        {
          id: "ieee",
          title: "IEEE anniversary retrospective on sixty years of progress",
          topics: ["technology"],
          globalImportance: 0.85,
          summary: "Commemorating decades of coverage and lifetime achievement awards.",
        },
      ],
      analyses: {
        ieee: analysisFixture({
          whatHappened:
            "IEEE Spectrum published an anniversary retrospective on sixty years of progress.",
        }),
      },
      prefs,
    });
    expect(replayed.entries).toEqual([]);
  });

  it("does not pad Horizon with single weak candidates to fill a quota", () => {
    const weakOnly = composeTrendIntelligence(
      [
        {
          id: "one",
          title: "Chipmakers post quarterly earnings beat",
          topics: ["technology"],
          globalImportance: 0.7,
          summary: "This morning markets reacted to inventory figures.",
          sourceCount: 1,
        },
      ],
      new Map([
        [
          "one",
          analysisFixture({
            whatHappened: "Earnings beat on inventory.",
            whyItMatters: "Short-term market reaction.",
            horizonNotes: undefined,
          }),
        ],
      ]),
      prefs,
    );
    expect(weakOnly).toEqual([]);
  });

  it("round-trips a synthetic edition dump through export-shaped replay", () => {
    // No founder edition-v7 dump is mounted in this environment — fixture is synthetic.
    const chipA = {
      id: "chips-a",
      title: "Chipmakers expand multi-year capacity under export regulation",
      topics: ["technology"],
      globalImportance: 0.74,
      summary:
        "Semiconductor supply-chain realignment spans fabrication policy and capacity.",
      sourceCount: 2,
      previouslyReported: true,
      materialUpdate: false,
      publishers: ["ExA", "ExB"],
    };
    const chipB = {
      id: "chips-b",
      title: "Export controls reshape semiconductor fabrication investment",
      topics: ["technology"],
      globalImportance: 0.72,
      summary:
        "Ongoing trajectory: allied regulators diverge on capacity and trade corridor rules.",
      sourceCount: 2,
      previouslyReported: false,
      materialUpdate: true,
      publishers: ["ExC"],
    };
    const dump = {
      _meta: {
        synthetic: true,
        limitation:
          "Synthetic fixture — local edition-v7 data was not accessible in this environment.",
        noPaidCalls: true,
        readOnly: true,
      },
      prefs,
      briefingIds: [] as string[],
      stories: [chipA, chipB],
      analyses: {
        [chipA.id]: analysisFixture({
          whatHappened: chipA.summary,
          headline: "Semiconductor capacity race hardens under export rules",
          horizonNotes: {
            facts: ["Foundries announced multi-year capacity expansions."],
            structuralChanges: [
              "Allied export controls are forcing a multi-year semiconductor capacity realignment.",
            ],
            emergingTrends: ["Capex shifts toward trusted fabrication nodes."],
            competingPerspectives: ["Optimistic vs fragmented standards."],
            monitoringSignals: ["Track quarterly wafer starts."],
            uncertainty: [],
            expertPredictions: [],
            aiAnalysis: [],
            forecasts: [],
          },
        }),
        [chipB.id]: analysisFixture({ whatHappened: chipB.summary }),
      },
      horizonTrends: [],
    };

    const direct = composeTrendIntelligence(
      dump.stories,
      new Map(Object.entries(dump.analyses)),
      prefs,
      { briefingIds: dump.briefingIds },
    );
    const replayed = replayTrendIntelligenceFromDump(dump);
    expect(replayed.stories[0]?.sourceCount).toBe(2);
    expect(replayed.stories[0]?.previouslyReported).toBe(true);
    expect(replayed.stories[1]?.materialUpdate).toBe(true);
    expect(replayed.entries.map((e) => e.trendKey)).toEqual(
      direct.map((e) => e.trendKey),
    );
    expect(replayed.entries.length).toBeGreaterThanOrEqual(1);
  });
});

describe("stale Horizon trend retirement", () => {
  it("retires previously published IEEE anniversary and Apple award entries without deleting them", () => {
    const ieeeEntry = {
      trendKey: "trend:technology+ieee",
      title: "IEEE Spectrum celebrates 60 years of innovation",
      emergingDevelopment:
        "A commemorative anniversary look back over years of engineering coverage.",
      whyItMattersOverTime: "Retrospective packaging, not a structural shift.",
      recentChange: "",
      supportingEvidence: ["Hall of fame moments highlighted."],
      disagreements: [],
      plausibleFutures: [],
      watchNext: [],
      eligibilityKinds: ["persistent_pattern" as const],
      lifecycle: "emerging" as const,
      clusterIds: ["ieee-1"],
      facts: [],
      forecasts: [],
    };
    const appleEntry = {
      trendKey: "trend:technology+app",
      title: "Apple names Quiet Focus App of the Year",
      emergingDevelopment:
        "The App Store awards ceremony named Quiet Focus best app of the year.",
      whyItMattersOverTime: "Award packaging is an isolated news event.",
      recentChange: "",
      supportingEvidence: [],
      disagreements: [],
      plausibleFutures: [],
      watchNext: [],
      eligibilityKinds: ["technological_development" as const],
      lifecycle: "stable" as const,
      clusterIds: ["apple-1"],
      facts: [],
      forecasts: [],
    };

    expect(
      isPersistedTrendIneligibleForReader({
        title: ieeeEntry.title,
        entry: ieeeEntry,
        status: "emerging",
      }),
    ).toBe(true);
    expect(
      isPersistedTrendIneligibleForReader({
        title: appleEntry.title,
        entry: appleEntry,
        status: "stable",
      }),
    ).toBe(true);

    const retirements = planStaleHorizonRetirements({
      existing: [
        {
          stableKey: ieeeEntry.trendKey,
          title: ieeeEntry.title,
          status: "emerging",
          entryJson: ieeeEntry,
        },
        {
          stableKey: appleEntry.trendKey,
          title: appleEntry.title,
          status: "stable",
          entryJson: appleEntry,
        },
        {
          stableKey: "trend:technology+chip+export",
          title: "Semiconductor capacity realignment",
          status: "stable",
          entryJson: {
            title: "Semiconductor capacity realignment",
            emergingDevelopment:
              "Multi-year export controls continue to reshape fabrication investment.",
          },
        },
      ],
      activeTrendKeys: ["trend:technology+chip+export"],
    });

    expect(retirements.map((r) => r.stableKey).sort()).toEqual(
      [ieeeEntry.trendKey, appleEntry.trendKey].sort(),
    );
    expect(isReaderVisibleHorizonStatus(HORIZON_RETIRED_STATUS)).toBe(false);
    expect(isReaderVisibleHorizonStatus("stable")).toBe(true);

    const replayed = replayTrendIntelligenceFromDump({
      _meta: {
        synthetic: true,
        limitation: "Synthetic prior-edition Horizon rows (no live v7 dump).",
      },
      prefs,
      stories: [],
      analyses: {},
      horizonTrends: [
        {
          stableKey: ieeeEntry.trendKey,
          title: ieeeEntry.title,
          status: "emerging",
          entryJson: ieeeEntry,
        },
        {
          stableKey: appleEntry.trendKey,
          title: appleEntry.title,
          status: "stable",
          entryJson: appleEntry,
        },
      ],
    });
    expect(replayed.entries).toEqual([]);
    expect(replayed.retirements.map((r) => r.stableKey).sort()).toEqual(
      [ieeeEntry.trendKey, appleEntry.trendKey].sort(),
    );
  });
});

describe("trend evidence independence", () => {
  it("does not treat duplicate-event coverage as multi-event structural support", () => {
    const wireA = {
      id: "fed-a",
      title: "Fed holds rates steady as inflation cools slightly",
      topics: ["business", "economy"],
      globalImportance: 0.8,
      summary: "The Federal Reserve held rates steady after inflation cooled slightly.",
      sourceCount: 4,
    };
    const wireB = {
      id: "fed-b",
      title: "Federal Reserve holds rates steady as inflation cools",
      topics: ["business", "economy"],
      globalImportance: 0.79,
      summary:
        "Federal Reserve officials held rates steady after inflation cooled slightly this month.",
      sourceCount: 3,
    };
    expect(classifyDevelopmentRelation(wireA, wireB)).toBe("same_event");
    expect(countIndependentDevelopments([wireA, wireB])).toBe(1);

    const composed = composeTrendIntelligence(
      [wireA, wireB],
      new Map([
        [
          wireA.id,
          analysisFixture({
            whatHappened: wireA.summary,
            whyItMatters: "Near-term policy decision.",
            horizonNotes: undefined,
          }),
        ],
        [
          wireB.id,
          analysisFixture({
            whatHappened: wireB.summary,
            whyItMatters: "Near-term policy decision.",
            horizonNotes: undefined,
          }),
        ],
      ]),
      prefs,
    );
    expect(composed).toEqual([]);
  });

  it("does not merge unrelated same-topic articles into one structural trend", () => {
    const aiChip = {
      id: "ai-chip",
      title: "Chipmakers expand multi-year capacity under export regulation",
      topics: ["technology"],
      globalImportance: 0.74,
      summary:
        "Semiconductor supply-chain realignment spans fabrication policy and capacity.",
      sourceCount: 2,
    };
    const aiPhoto = {
      id: "ai-photo",
      title: "Photo app adds playful AI stickers for weekend sharing",
      topics: ["technology"],
      globalImportance: 0.55,
      summary: "A consumer camera app shipped novelty AI stickers for social posts.",
      sourceCount: 2,
    };
    expect(classifyDevelopmentRelation(aiChip, aiPhoto)).toBe("unrelated");

    const composed = composeTrendIntelligence(
      [aiChip, aiPhoto],
      new Map([
        [
          aiChip.id,
          analysisFixture({
            whatHappened: aiChip.summary,
            headline: "Semiconductor capacity race hardens under export rules",
            horizonNotes: {
              facts: ["Foundries announced multi-year capacity expansions."],
              structuralChanges: [
                "Allied export controls are forcing a multi-year semiconductor capacity realignment.",
              ],
              emergingTrends: ["Capex shifts toward trusted fabs."],
              competingPerspectives: [],
              monitoringSignals: ["Track wafer starts."],
              uncertainty: [],
              expertPredictions: [],
              aiAnalysis: [],
              forecasts: [],
            },
          }),
        ],
        [
          aiPhoto.id,
          analysisFixture({
            whatHappened: aiPhoto.summary,
            whyItMatters: "Minor consumer feature update.",
            horizonNotes: undefined,
          }),
        ],
      ]),
      prefs,
    );
    // Photo stickers must not inflate chipmaker trend support; alone they are ineligible.
    expect(composed.every((e) => !/sticker|photo app/i.test(e.title))).toBe(true);
    expect(
      composed.every((e) => !e.clusterIds.includes(aiPhoto.id)),
    ).toBe(true);
  });
});
