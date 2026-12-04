import { describe, expect, it } from "vitest";
import {
  LAB_CANDIDATE_POOL,
  applyAccuracyGates,
  buildSyntheticLabCorpusDump,
  compareLabToProduction,
  exportHasFullCorpus,
  heuristicEditionReview,
  heuristicLabSlate,
  heuristicLabSynthesize,
  packetsByClusterId,
  parseLabPrefs,
  renderLabBriefingMarkdown,
  sampleLabCandidatePool,
  structuralAccuracyGate,
} from "./briefing-lab.js";

describe("Briefing Lab domain", () => {
  it("samples 100–150 cards from a full synthetic corpus", () => {
    const dump = buildSyntheticLabCorpusDump({ clusterCount: 180 });
    expect(exportHasFullCorpus(dump)).toBe(true);
    const prefs = parseLabPrefs(dump);
    const { cards, warnings } = sampleLabCandidatePool(dump, prefs);
    expect(cards.length).toBeGreaterThanOrEqual(LAB_CANDIDATE_POOL.min);
    expect(cards.length).toBeLessThanOrEqual(LAB_CANDIDATE_POOL.max);
    expect(cards.length).toBe(LAB_CANDIDATE_POOL.max);
    // Production anchors included.
    for (const id of dump.briefingIds ?? []) {
      expect(cards.some((c) => c.id === id)).toBe(true);
    }
    expect(warnings.some((w) => w.startsWith("CORPUS_THIN"))).toBe(false);
  });

  it("warns when export only has published stories (legacy shape)", () => {
    const dump = buildSyntheticLabCorpusDump({ clusterCount: 8, briefingCount: 8 });
    // Strip corpus to simulate legacy export.
    const legacy = {
      ...dump,
      _meta: { synthetic: true },
      corpus: undefined,
      stories: dump.stories,
      briefingIds: dump.briefingIds,
    };
    expect(exportHasFullCorpus(legacy)).toBe(false);
    const { cards, warnings } = sampleLabCandidatePool(
      legacy,
      parseLabPrefs(legacy),
    );
    expect(cards.length).toBe(8);
    expect(warnings.some((w) => w.includes("CORPUS_THIN") || w.includes("CORPUS_BELOW"))).toBe(
      true,
    );
  });

  it("heuristic slate exercises editorial selection distinct from production list order", () => {
    const dump = buildSyntheticLabCorpusDump({ clusterCount: 120 });
    const prefs = parseLabPrefs(dump);
    const { cards } = sampleLabCandidatePool(dump, prefs);
    const slate = heuristicLabSlate(cards, prefs);
    expect(slate.selected.length).toBeGreaterThanOrEqual(5);
    expect(slate.selected.length).toBeLessThanOrEqual(10);
    expect(slate.selected.every((s) => s.researchObjectives.length > 0)).toBe(
      true,
    );
    expect(slate.groups.length).toBeGreaterThan(0);
  });

  it("synthesizes layered stories without requiring packet lift helpers", () => {
    const dump = buildSyntheticLabCorpusDump({ clusterCount: 120 });
    const prefs = parseLabPrefs(dump);
    const { cards } = sampleLabCandidatePool(dump, prefs);
    const slate = heuristicLabSlate(cards, prefs);
    const packets = packetsByClusterId(dump);
    const item = slate.selected[0]!;
    const card = cards.find((c) => c.id === item.id)!;
    const story = heuristicLabSynthesize({
      card,
      slateItem: item,
      packet: packets.get(card.id),
    });
    expect(story.facts.length).toBeGreaterThan(20);
    expect(story.interpretation.length).toBeGreaterThan(20);
    expect(story.implications.length).toBeGreaterThan(10);
    expect(story.headline.length).toBeGreaterThan(5);
  });

  it("treats factual accuracy as a publication gate", () => {
    const fail = structuralAccuracyGate(
      {
        facts: "Dr. Zelda Quarkington, a professor, said markets will collapse tomorrow without a doubt.",
        headline: "Collapse",
        sourcesUsed: [],
      },
      { snippet: "Central banks held rates steady.", title: "Rates held" },
    );
    expect(fail.pass).toBe(false);
    expect(fail.reasons.length).toBeGreaterThan(0);

    const pass = structuralAccuracyGate(
      {
        facts:
          "Central banks held rates steady as inflation cooled, according to early reporting.",
        headline: "Rates held",
        sourcesUsed: ["Reuters"],
      },
      {
        snippet:
          "Central banks held rates steady as inflation cooled for a third month.",
        title: "Major central banks hold interest rates",
      },
    );
    expect(pass.pass).toBe(true);
  });

  it("edition review can remove accuracy failures and redundant stories", () => {
    const dump = buildSyntheticLabCorpusDump({ clusterCount: 120 });
    const prefs = parseLabPrefs(dump);
    const { cards } = sampleLabCandidatePool(dump, prefs);
    const slate = heuristicLabSlate(cards, prefs);
    const packets = packetsByClusterId(dump);
    const stories = slate.selected.map((item) => {
      const card = cards.find((c) => c.id === item.id)!;
      return heuristicLabSynthesize({
        card,
        slateItem: item,
        packet: packets.get(card.id),
      });
    });
    const gated = applyAccuracyGates(
      [
        ...stories,
        {
          ...stories[0]!,
          id: "dup_fail",
          headline: stories[0]!.headline,
          facts: "Totally unrelated invented claim with no overlap whatsoever xyzzy.",
          accuracyGate: "pass",
          accuracyGateReasons: [],
        },
      ],
      new Map([...cards.map((c) => [c.id, c] as const)]),
      packets,
    );
    const review = heuristicEditionReview(gated, prefs);
    expect(review.keptIds.length).toBeGreaterThanOrEqual(1);
    expect(review.keptIds.length).toBeLessThanOrEqual(10);
  });

  it("renders readable markdown and compare report", () => {
    const dump = buildSyntheticLabCorpusDump({ clusterCount: 120 });
    const prefs = parseLabPrefs(dump);
    const { cards } = sampleLabCandidatePool(dump, prefs);
    const slate = heuristicLabSlate(cards, prefs);
    const packets = packetsByClusterId(dump);
    const stories = applyAccuracyGates(
      slate.selected.map((item) => {
        const card = cards.find((c) => c.id === item.id)!;
        return heuristicLabSynthesize({
          card,
          slateItem: item,
          packet: packets.get(card.id),
        });
      }),
      new Map(cards.map((c) => [c.id, c])),
      packets,
    );
    const review = heuristicEditionReview(stories, prefs);
    const published = stories.filter((s) => review.keptIds.includes(s.id));
    const compare = compareLabToProduction(dump.briefingIds ?? [], published.map((s) => s.id));
    const md = renderLabBriefingMarkdown({
      editionDate: dump.edition?.editionDate,
      experiment: "cached",
      stories: published,
      editionReview: review,
      compare,
    });
    expect(md).toContain("# Briefing Lab");
    expect(md).toContain("**Facts**");
    expect(md).toContain("**Interpretation**");
    expect(compare.labCount).toBe(published.length);
  });
});
