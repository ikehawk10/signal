import { describe, expect, it } from "vitest";
import {
  activeNarratives,
  buildNarrativeKnowledge,
  classifyNarrativeChange,
  matchStoryToNarrative,
} from "./narrative-memory.js";

describe("narrative-memory", () => {
  const narrative = {
    id: "n1",
    title: "Border conflict diplomacy",
    topics: ["security", "world"],
    description: "Ongoing border tensions",
  };

  it("matches stories with title/topic continuity", () => {
    const hit = matchStoryToNarrative(narrative, {
      clusterId: "c1",
      title: "Security council debates border conflict corridor",
      topics: ["security"],
      summary: "Diplomats meet over the border conflict.",
      globalImportance: 0.9,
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
      },
    ]);
    const decision = classifyNarrativeChange(knowledge, {
      clusterId: "c1",
      title: "Security council debates border conflict corridor",
      topics: ["security"],
      body: "Same meeting coverage restated.",
    });
    expect(decision.kind).toBe("previously_reported");
    expect(decision.skipPersist).toBe(true);
  });

  it("surfaces material updates when novel high-signal developments appear", () => {
    const knowledge = buildNarrativeKnowledge("n1", [
      {
        clusterId: "c0",
        kind: "previously_reported",
        summary: "Previously reported context linked: Border talks continue in capital",
      },
    ]);
    const decision = classifyNarrativeChange(knowledge, {
      clusterId: "c9",
      title: "Ceasefire agreement signed after overnight strikes killed dozens",
      topics: ["security"],
      body: "A ceasefire agreement was signed following unprecedented strikes with heavy casualties.",
      summary: "Material diplomatic break after attack.",
    });
    expect(decision.kind).toBe("material_update");
    expect(decision.skipPersist).toBe(false);
    expect(decision.novelSignals.length).toBeGreaterThan(0);
  });

  it("respects followedNarrativeIds when provided", () => {
    const all = [
      { id: "a", title: "A", topics: [] },
      { id: "b", title: "B", topics: [] },
    ];
    expect(activeNarratives(all, ["b"]).map((n) => n.id)).toEqual(["b"]);
    expect(activeNarratives(all, []).map((n) => n.id)).toEqual(["a", "b"]);
  });
});
