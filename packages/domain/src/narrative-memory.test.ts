import { describe, expect, it } from "vitest";
import {
  activeNarratives,
  buildNarrativeKnowledge,
  classifyNarrativeChange,
  makeNarrativeDurableKey,
  matchStoryToNarrative,
  notificationDedupeKey,
} from "./narrative-memory.js";

describe("narrative-memory", () => {
  const narrative = {
    id: "n1",
    title: "Border conflict diplomacy",
    topics: ["security", "world"],
    description: "Ongoing border tensions",
    durableKey: makeNarrativeDurableKey("Border conflict diplomacy", [
      "security",
      "world",
    ]),
  };

  it("matches stories with title/topic continuity", () => {
    const hit = matchStoryToNarrative(narrative, {
      clusterId: "c1",
      title: "Security council debates border conflict corridor",
      topics: ["security"],
      summary: "Diplomats meet over the border conflict.",
      globalImportance: 0.9,
      stableKey: "sk-border-1",
    });
    expect(hit).not.toBeNull();
    expect(hit!.score).toBeGreaterThan(0.4);

    const miss = matchStoryToNarrative(narrative, {
      clusterId: "c2",
      title: "Quiet museum digitizes manuscripts",
      topics: ["culture"],
    });
    expect(miss).toBeNull();
  });

  it("remembers prior clusters and does not re-notify as material", () => {
    const knowledge = buildNarrativeKnowledge("n1", [
      {
        clusterId: "c1",
        kind: "material_update",
        summary: "Material update: Security council debates border conflict corridor",
        dedupeKey: "sk-border-1",
      },
    ]);
    const decision = classifyNarrativeChange(knowledge, {
      clusterId: "c1",
      title: "Security council debates border conflict corridor",
      topics: ["security"],
      body: "Same meeting coverage restated.",
      stableKey: "sk-border-1",
    });
    expect(decision.kind).toBe("previously_reported");
    expect(decision.skipPersist).toBe(true);
    expect(decision.notify).toBe(false);
  });

  it("surfaces escalation as material and skips AI speculation hardening", () => {
    const knowledge = buildNarrativeKnowledge("n1", [
      {
        clusterId: "c0",
        kind: "previously_reported",
        summary: "Previously reported context linked: Border talks continue in capital",
        isAiSpeculation: false,
      },
      {
        kind: "note",
        summary: "Model speculated the war might end next week",
        isAiSpeculation: true,
      },
    ]);
    // Speculation tokens must not count as known facts.
    expect(knowledge.knownTokens.has("speculated")).toBe(false);

    const decision = classifyNarrativeChange(knowledge, {
      clusterId: "c9",
      title: "Ceasefire agreement signed after overnight strikes killed dozens",
      topics: ["security"],
      body: "A ceasefire agreement was signed following unprecedented strikes with heavy casualties.",
      summary: "Material diplomatic break after attack.",
    });
    expect(decision.kind).toBe("material_update");
    expect(["escalation", "resolution", "factual_development"]).toContain(
      decision.changeKind,
    );
    expect(decision.notify).toBe(true);
    expect(notificationDedupeKey("n1", decision.dedupeKey)).toContain("nar:n1:");
  });

  it("respects followedNarrativeIds; empty means none, undefined means all", () => {
    const all = [
      { id: "a", title: "A", topics: [] },
      { id: "b", title: "B", topics: [] },
    ];
    expect(activeNarratives(all, ["b"]).map((n) => n.id)).toEqual(["b"]);
    expect(activeNarratives(all, []).map((n) => n.id)).toEqual([]);
    expect(activeNarratives(all, undefined).map((n) => n.id)).toEqual(["a", "b"]);
  });

  it("populates knownStableKeys from non-title dedupe keys", () => {
    const knowledge = buildNarrativeKnowledge("n1", [
      {
        kind: "material_update",
        summary: "Material update: Border talks escalate after strikes",
        dedupeKey: "sk-border-stable",
      },
    ]);
    expect(knowledge.knownStableKeys.has("sk-border-stable")).toBe(true);
    const again = classifyNarrativeChange(knowledge, {
      clusterId: "brand-new-cluster",
      title: "Border talks escalate after strikes",
      topics: ["security"],
      stableKey: "sk-border-stable",
      body: "Same stable development restated under a new cluster id.",
    });
    expect(again.skipPersist).toBe(true);
    expect(again.notify).toBe(false);
  });
});
