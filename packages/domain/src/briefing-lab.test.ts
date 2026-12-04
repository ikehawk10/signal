import { describe, expect, it } from "vitest";
import {
  LAB_CANDIDATE_POOL,
  LAB_DEFERRED_NEAR_MISS_MAX,
  LabSlateSchema,
  applyAccuracyGates,
  buildSyntheticLabCorpusDump,
  compareLabToProduction,
  describeCorpusProvenance,
  estimateLabDeferredOutputTokens,
  evaluateLabStoryEvidence,
  exportHasFullCorpus,
  heuristicEditionReview,
  heuristicLabSlate,
  heuristicLabSynthesize,
  packetsByClusterId,
  parseLabPrefs,
  renderLabBriefingMarkdown,
  sampleLabCandidatePool,
  structuralPlausibilityCheck,
} from "./briefing-lab.js";
import { EvidencePacketSchema } from "./phase4/evidence-packet.js";

describe("Briefing Lab domain", () => {
  it("samples 100–150 cards from a full synthetic corpus", () => {
    const dump = buildSyntheticLabCorpusDump({ clusterCount: 180 });
    expect(exportHasFullCorpus(dump)).toBe(true);
    const prefs = parseLabPrefs(dump);
    const { cards, warnings } = sampleLabCandidatePool(dump, prefs);
    expect(cards.length).toBeGreaterThanOrEqual(LAB_CANDIDATE_POOL.min);
    expect(cards.length).toBeLessThanOrEqual(LAB_CANDIDATE_POOL.max);
    expect(cards.length).toBe(LAB_CANDIDATE_POOL.max);
    for (const id of dump.briefingIds ?? []) {
      expect(cards.some((c) => c.id === id)).toBe(true);
    }
    expect(warnings.some((w) => w.startsWith("CORPUS_THIN"))).toBe(false);
  });

  it("warns when export only has published stories (legacy shape)", () => {
    const dump = buildSyntheticLabCorpusDump({ clusterCount: 8, briefingCount: 8 });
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

  it("describes corpus provenance without claiming same-day replay", () => {
    const dump = buildSyntheticLabCorpusDump({ clusterCount: 120 });
    const prov = describeCorpusProvenance(dump);
    expect(prov.corpusKind).toBe("synthetic");
    expect(prov.faithfulSameDayReplay).toBe(false);
    expect(prov.editionSnapshot.editionDate).toBe("2026-12-04");

    const liveLike = {
      ...dump,
      _meta: {
        ...dump._meta,
        synthetic: false,
        corpusKind: "live_db_at_export",
        mayIncludePostEditionMaterial: true,
        faithfulSameDayReplay: false,
      },
      edition: { ...dump.edition, isFixture: false },
    };
    const liveProv = describeCorpusProvenance(liveLike);
    expect(liveProv.corpusKind).toBe("live_db_at_export");
    expect(liveProv.mayIncludePostEditionMaterial).toBe(true);
    expect(liveProv.faithfulSameDayReplay).toBe(false);
  });

  it("caps deferred near-misses so slate JSON fits the 4k output budget", () => {
    expect(estimateLabDeferredOutputTokens(140)).toBeGreaterThan(4096);
    expect(estimateLabDeferredOutputTokens(LAB_DEFERRED_NEAR_MISS_MAX)).toBeLessThan(
      1500,
    );
    const dump = buildSyntheticLabCorpusDump({ clusterCount: 120 });
    const prefs = parseLabPrefs(dump);
    const { cards } = sampleLabCandidatePool(dump, prefs);
    const slate = heuristicLabSlate(cards, prefs);
    expect(slate.deferred.length).toBeLessThanOrEqual(LAB_DEFERRED_NEAR_MISS_MAX);
    const over = LabSlateSchema.safeParse({
      ...slate,
      deferred: Array.from({ length: LAB_DEFERRED_NEAR_MISS_MAX + 1 }, (_, i) => ({
        id: `extra_${i}`,
        reason: "should reject",
      })),
    });
    expect(over.success).toBe(false);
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

  it("synthesizes layered stories with evidence-linked claims", () => {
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
    expect(story.factualClaims.length).toBeGreaterThan(0);
    expect(story.sourcesUsed.length).toBeGreaterThan(0);
  });

  it("treats plausibility as structural only — not factual verification", () => {
    const evidence = {
      title: "Central banks hold rates",
      snippet:
        "Central banks held rates steady as inflation cooled for a third month.",
      publishers: ["Reuters"],
      packet: EvidencePacketSchema.parse({
        packetId: "pkt_rates",
        eventId: "evt_rates",
        createdAt: "2026-12-04T12:00:00.000Z",
        sufficiency: "partial",
        coverageLabel: "partial_research",
        supportingEvidence: [
          "Central banks held rates steady as inflation cooled for a third month.",
        ],
        documents: [
          {
            id: "doc_reuters",
            url: "https://www.reuters.com/fixture/rates",
            title: "Central banks hold rates",
            publisher: "Reuters",
            retrievedAt: "2026-12-04T12:00:00.000Z",
            sourceClass: "secondary",
          },
        ],
        excerpts: [
          {
            id: "ex1",
            text: "Central banks held rates steady as inflation cooled for a third month.",
            sourceDocumentId: "doc_reuters",
            retrievedAt: "2026-12-04T12:00:00.000Z",
          },
        ],
      }),
    };

    const plausibility = structuralPlausibilityCheck(
      {
        facts:
          "Central banks held rates steady as inflation cooled, and unemployment jumped 47.3% overnight.",
        headline: "Rates held",
      },
      evidence,
    );
    // Overlapping bank/inflation vocabulary can still look "plausible".
    expect(plausibility.pass).toBe(true);

    const evalResult = evaluateLabStoryEvidence(
      {
        facts:
          "Central banks held rates steady as inflation cooled, and unemployment jumped 47.3% overnight.",
        headline: "Rates held",
        sourcesUsed: ["Reuters", "doc_reuters"],
        factualClaims: [
          {
            text: "Central banks held rates steady as inflation cooled",
            sourceIds: ["doc_reuters"],
          },
          {
            text: "unemployment jumped 47.3% overnight",
            sourceIds: ["doc_reuters"],
          },
        ],
      },
      evidence,
    );
    expect(evalResult.evidenceStatus).toBe("unsupported");
    expect(evalResult.accuracyGate).toBe("fail");
    expect(
      evalResult.reasons.some((r) => r.startsWith("UNSUPPORTED_STATISTIC:47.3%")),
    ).toBe(true);
  });

  it("distinguishes verified, unsupported, and insufficient_evidence", () => {
    const insufficient = evaluateLabStoryEvidence(
      {
        facts: "Something happened in markets today according to early reports.",
        headline: "Markets",
        sourcesUsed: [],
        factualClaims: [],
      },
      { snippet: "", title: "x" },
    );
    expect(insufficient.evidenceStatus).toBe("insufficient_evidence");
    expect(insufficient.accuracyGate).toBe("fail");

    const packet = EvidencePacketSchema.parse({
      packetId: "pkt_ok",
      eventId: "evt_ok",
      createdAt: "2026-12-04T12:00:00.000Z",
      supportingEvidence: [
        "Officials confirmed the timeline while declining to quantify effects.",
      ],
      documents: [
        {
          id: "doc_ap",
          url: "https://apnews.com/fixture/ok",
          title: "Officials confirm timeline",
          publisher: "AP",
          retrievedAt: "2026-12-04T12:00:00.000Z",
          sourceClass: "wire",
        },
      ],
      excerpts: [
        {
          id: "ex",
          text: "Officials confirmed the timeline while declining to quantify effects.",
          sourceDocumentId: "doc_ap",
          retrievedAt: "2026-12-04T12:00:00.000Z",
        },
      ],
    });

    const verified = evaluateLabStoryEvidence(
      {
        facts:
          "Officials confirmed the timeline while declining to quantify effects.",
        headline: "Timeline confirmed",
        sourcesUsed: ["AP", "doc_ap"],
        factualClaims: [
          {
            text: "Officials confirmed the timeline while declining to quantify effects.",
            sourceIds: ["doc_ap"],
          },
        ],
      },
      {
        title: "Officials confirm timeline",
        snippet:
          "Officials confirmed the timeline while declining to quantify effects.",
        publishers: ["AP"],
        packet,
      },
    );
    expect(verified.evidenceStatus).toBe("verified");
    expect(verified.accuracyGate).toBe("pass");

    const badSource = evaluateLabStoryEvidence(
      {
        facts:
          "Officials confirmed the timeline while declining to quantify effects.",
        headline: "Timeline confirmed",
        sourcesUsed: ["MadeUpWire"],
        factualClaims: [
          {
            text: "Officials confirmed the timeline",
            sourceIds: ["MadeUpWire"],
          },
        ],
      },
      {
        title: "Officials confirm timeline",
        snippet:
          "Officials confirmed the timeline while declining to quantify effects.",
        publishers: ["AP"],
        packet,
      },
    );
    expect(badSource.evidenceStatus).toBe("unsupported");
    expect(badSource.reasons.some((r) => r.includes("INVALID_SOURCE"))).toBe(
      true,
    );
  });

  it("edition review removes non-verified stories", () => {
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
    expect(review.keptIds.length).toBeGreaterThanOrEqual(1);
    expect(review.keptIds.length).toBeLessThanOrEqual(10);
    for (const id of review.keptIds) {
      const s = stories.find((x) => x.id === id)!;
      expect(s.evidenceStatus).toBe("verified");
    }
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
    const compare = compareLabToProduction(
      dump.briefingIds ?? [],
      published.map((s) => s.id),
    );
    const md = renderLabBriefingMarkdown({
      editionDate: dump.edition?.editionDate,
      experiment: "cached",
      stories: published,
      editionReview: review,
      compare,
    });
    expect(md).toContain("# Briefing Lab");
    expect(md).toContain("**Facts**");
    expect(compare.labCount).toBe(published.length);
  });
});
