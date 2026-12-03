import { describe, expect, it } from "vitest";
import { PreferencesSchema } from "./schemas.js";
import {
  applyFeedback,
  clearInferredInterests,
  profileForExternalModel,
  removeInferredInterest,
} from "./feedback.js";

describe("feedback", () => {
  const base = PreferencesSchema.parse({
    categories: [{ category: "technology", weight: 0.5 }],
    briefingLength: 8,
  });

  it("raises inspectable inferred interest on more_like_this", () => {
    const result = applyFeedback(base, {
      kind: "more_like_this",
      title: "Chipmakers expand AI fabs",
      topics: ["technology"],
      category: "technology",
      nowIso: "2026-12-03T00:00:00.000Z",
    });
    expect(result.prefs.categories.find((c) => c.category === "technology")!.weight).toBeGreaterThan(
      0.5,
    );
    expect(result.prefs.inferredInterests.length).toBe(1);
    expect(result.explanation.toLowerCase()).toContain("more like this");
  });

  it("mutes topics on not_relevant without inventing sensitive traits", () => {
    const result = applyFeedback(base, {
      kind: "not_relevant",
      title: "Celebrity gossip roundup",
      topics: ["culture"],
      category: "culture",
    });
    expect(result.mutedTopicAdded?.toLowerCase()).toContain("culture");
    expect(result.prefs.mutedTopics.length).toBeGreaterThan(0);
  });

  it("follow/unfollow updates followedNarrativeIds", () => {
    const follow = applyFeedback(base, {
      kind: "follow_development",
      title: "Border talks",
      topics: ["security"],
      narrativeId: "nar-1",
    });
    expect(follow.prefs.followedNarrativeIds).toContain("nar-1");
    const unfollow = applyFeedback(follow.prefs, {
      kind: "unfollow",
      title: "Border talks",
      topics: ["security"],
      narrativeId: "nar-1",
    });
    expect(unfollow.prefs.followedNarrativeIds).not.toContain("nar-1");
  });

  it("clears inferred interests and keeps profile local by default", () => {
    const withInf = applyFeedback(base, {
      kind: "particularly_useful",
      title: "Climate funding advance",
      topics: ["climate"],
      category: "climate",
    });
    expect(profileForExternalModel(withInf.prefs)).toBeNull();
    const cleared = clearInferredInterests(withInf.prefs);
    expect(cleared.inferredInterests).toHaveLength(0);
    const id = withInf.prefs.inferredInterests[0]!.id;
    expect(removeInferredInterest(withInf.prefs, id).inferredInterests).toHaveLength(0);
  });
});
