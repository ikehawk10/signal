import { describe, expect, it } from "vitest";
import { PreferencesSchema } from "./schemas.js";
import { explainInclusion } from "./ranking.js";
import {
  classifyRelevancePlacement,
  relevanceBadgeLabel,
} from "./relevance-placement.js";
import {
  assessEditorialFunnel,
  DEFAULT_EDITORIAL_FUNNEL_TARGETS,
  selectWithinFunnelTarget,
} from "./editorial-funnel.js";

describe("relevance placement", () => {
  const prefs = PreferencesSchema.parse({
    categories: [
      { category: "technology", weight: 1 },
      { category: "business", weight: 0.4 },
    ],
    briefingLength: 5,
  });

  it("does not label globally important outside-interest stories as Relevant to you", () => {
    const story = {
      id: "war",
      title: "Security council meets over escalating border conflict",
      topics: ["security"],
      globalImportance: 0.95,
    };
    const placement = classifyRelevancePlacement(story, prefs);
    expect(placement.placement).toBe("globally_important");
    expect(placement.showRelevantToYouBadge).toBe(false);
    expect(relevanceBadgeLabel(placement.placement)).toBe("Globally important");
  });

  it("labels both when global and personal match", () => {
    const story = {
      id: "chips",
      title: "Chipmakers expand AI fabrication capacity",
      topics: ["technology"],
      globalImportance: 0.8,
    };
    const placement = classifyRelevancePlacement(story, prefs);
    expect(placement.placement).toBe("both");
    expect(placement.showRelevantToYouBadge).toBe(true);
  });

  it("emits placement on ranking explanations", () => {
    const explanation = explainInclusion(
      {
        id: "war",
        title: "Security council meets over escalating border conflict",
        topics: ["security"],
        globalImportance: 0.95,
        publishers: ["BBC"],
      },
      prefs,
      { experience: "briefing", rank: 1 },
    );
    expect(explanation.relevancePlacement).toBe("globally_important");
    expect(explanation.whyIncluded).not.toMatch(/Relevant to you|personal badge/i);
    expect(explanation.dimensions.map((d) => d.key)).toEqual(
      expect.arrayContaining([
        "geographic_importance",
        "policy_implications",
        "material_change",
      ]),
    );
  });
});

describe("editorial funnel targets", () => {
  it("never pads weak candidates to hit a quota", () => {
    const selected = selectWithinFunnelTarget(
      [{ id: "a" }, { id: "b" }],
      DEFAULT_EDITORIAL_FUNNEL_TARGETS.briefingStories,
    );
    expect(selected).toHaveLength(2);
    const assessment = assessEditorialFunnel({
      articlesDiscovered: 40,
      articlesAccepted: 30,
      eventsIdentified: 20,
      eventsShortlisted: 4,
      researched: 4,
      briefingPublished: 2,
      horizonPublished: 1,
      discoveryPublished: 1,
    });
    expect(assessment.underfilledWithoutPadding).toBe(true);
    expect(assessment.notes.some((n) => /not a quota/i.test(n) || /operating target/i.test(n))).toBe(
      true,
    );
  });
});
