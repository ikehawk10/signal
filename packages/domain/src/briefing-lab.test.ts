import { describe, expect, it } from "vitest";
import {
  LAB_CANDIDATE_POOL,
  LAB_DEFERRED_NEAR_MISS_MAX,
  LabSlateSchema,
  applyAccuracyGates,
  buildSyntheticLabCorpusDump,
  compareLabExperiments,
  compareLabToProduction,
  describeCorpusProvenance,
  estimateLabDeferredOutputTokens,
  evaluateLabStoryEvidence,
  exportHasFullCorpus,
  extractStatisticTokens,
  heuristicEditionReview,
  heuristicLabSlate,
  heuristicLabSynthesize,
  lockedSlateFromLabResult,
  normalizeLabResult,
  normalizeLabStory,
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

  it("does not treat France 24 outlet numerals as unsupported statistics", () => {
    expect(extractStatisticTokens("According to France 24, officials confirmed.")).toEqual(
      [],
    );
    expect(extractStatisticTokens("Unemployment jumped 47.3% overnight.")).toContain(
      "47.3%",
    );

    const packet = EvidencePacketSchema.parse({
      packetId: "pkt_f24",
      eventId: "evt_f24",
      createdAt: "2026-12-04T12:00:00.000Z",
      supportingEvidence: [
        "Officials confirmed the timeline on 4 December 2026, France 24 reported.",
      ],
      documents: [
        {
          id: "doc_f24",
          url: "https://www.france24.com/en/fixture",
          title: "Officials confirm timeline",
          publisher: "France 24",
          retrievedAt: "2026-12-04T12:00:00.000Z",
          sourceClass: "secondary",
        },
      ],
      excerpts: [
        {
          id: "ex_f24",
          text: "Officials confirmed the timeline on 4 December 2026, France 24 reported.",
          sourceDocumentId: "doc_f24",
          retrievedAt: "2026-12-04T12:00:00.000Z",
        },
      ],
    });
    const evalResult = evaluateLabStoryEvidence(
      {
        facts:
          "According to France 24, officials confirmed the timeline on 4 December 2026.",
        headline: "Timeline confirmed",
        sourcesUsed: ["France 24", "doc_f24"],
        factualClaims: [
          {
            text: "Officials confirmed the timeline on 4 December 2026",
            sourceIds: ["doc_f24"],
          },
        ],
      },
      {
        title: "Officials confirm timeline",
        snippet: "Officials confirmed the timeline on 4 December 2026.",
        publishers: ["France 24"],
        packet,
      },
    );
    expect(
      evalResult.reasons.some((r) => r.startsWith("UNSUPPORTED_STATISTIC:24")),
    ).toBe(false);
    expect(evalResult.evidenceStatus).toBe("verified");
  });

  it("rejects publisher-name / candidate-summary-only evidence as insufficient", () => {
    const evalResult = evaluateLabStoryEvidence(
      {
        facts: "Something notable happened according to early market chatter today.",
        headline: "Markets",
        sourcesUsed: ["Reuters"],
        factualClaims: [
          { text: "Something notable happened", sourceIds: ["Reuters"] },
        ],
      },
      {
        title: "Markets move",
        snippet:
          "Something notable happened according to early market chatter today.",
        publishers: ["Reuters"],
      },
    );
    expect(evalResult.evidenceStatus).toBe("insufficient_evidence");
  });

  it("locks Exp A slate and compares research quality vs Exp B", () => {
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
    const published = stories.filter((s) => s.evidenceStatus === "verified");
    const baseline = {
      publishedStories: published,
      _meta: {
        label: "briefing-lab" as const,
        experiment: "cached" as const,
        provider: "heuristic",
        noPaidCalls: true,
        candidatePoolSize: cards.length,
        generatedAt: "2026-12-04T12:00:00.000Z",
        costs: {
          inference: {
            authorized: false,
            actualUsd: 0.128,
            reservedUsd: 0,
            cacheSavingsUsd: 0,
            inputTokens: 0,
            outputTokens: 0,
            calls: 0,
            cacheHits: 0,
          },
          search: {
            authorized: false,
            editionCapUsd: 0,
            cumulativeLimitUsd: 0,
            historicalSpentUsd: 0,
            actualUsd: 0,
            ledgerSpentUsd: 0,
            skippedDueToBudget: 0,
            editionOverageUsd: 0,
            cumulativeOverageUsd: 0,
            budgetViolations: [],
            ledgerSource: "none",
            extractUsd: 0,
          },
          totalActualUsd: 0.128,
        },
        corpusProvenance: describeCorpusProvenance(dump),
        stageMethods: {
          slate: { method: "llm" as const, model: "gpt" },
          synthesis: {},
          review: { method: "llm" as const, model: "gpt" },
        },
      },
    };
    const richer = published.map((s) => ({
      ...s,
      facts: `${s.facts} Officials later confirmed the mechanism and published the underlying order on 2026-12-03.`,
      interpretation: `${s.interpretation} Previously similar episodes showed uneven follow-through; critics dispute the near-term impact.`,
      packetId: `fresh_${s.packetId ?? s.id}`,
      citations: [
        {
          label: "Reuters",
          url: "https://www.reuters.com/fixture/lab",
        },
      ],
      factualClaims: [
        ...(s.factualClaims ?? []),
        {
          text: "Officials later confirmed the mechanism and published the underlying order on 2026-12-03.",
          sourceIds: s.factualClaims[0]?.sourceIds?.length
            ? s.factualClaims[0].sourceIds
            : ["doc_grounded"],
        },
      ],
    }));
    const cmp = compareLabExperiments(baseline, {
      publishedStories: richer,
      _meta: {
        ...baseline._meta,
        experiment: "fresh",
        costs: {
          ...baseline._meta.costs,
          inference: { ...baseline._meta.costs.inference, actualUsd: 0.11 },
          search: {
            ...baseline._meta.costs.search,
            authorized: true,
            actualUsd: 0.22,
            editionCapUsd: 0.45,
            extractUsd: 0,
          },
          totalActualUsd: 0.33,
        },
      },
    });
    expect(cmp.sharedStoryIds.length).toBe(published.length);
    expect(cmp.scoringMethod).toBe("heuristic_proxy");
    expect(cmp.substantiveJudgment).toBe("reserved_for_llm_or_human");
    expect(cmp.averages.informationGain).toBeGreaterThanOrEqual(3);
    expect(cmp.stories[0]?.newlyEstablishedFacts).toBeGreaterThanOrEqual(1);
    expect(cmp.costs.baseline?.inference.actualUsd).toBe(0.128);
    expect(cmp.costs.treatment?.search.actualUsd).toBe(0.22);

    // Longer prose / packet-id / citations alone must not raise info gain.
    const cosmeticOnly = published.map((s) => ({
      ...s,
      facts: `${s.facts} ${s.facts}`,
      packetId: `cosmetic_${s.packetId ?? s.id}`,
      citations: [
        ...(s.citations ?? []),
        { label: "Extra Outlet", url: "https://example.test/extra" },
      ],
    }));
    const cosmeticCmp = compareLabExperiments(baseline, {
      publishedStories: cosmeticOnly,
      _meta: { ...baseline._meta, experiment: "fresh" },
    });
    expect(cosmeticCmp.averages.informationGain).toBeLessThanOrEqual(
      cmp.averages.informationGain,
    );
    expect(
      cosmeticCmp.stories.every((row) => row.newlyEstablishedFacts === 0),
    ).toBe(true);
    expect(
      cosmeticCmp.stories.some((row) =>
        row.notes.some((n) => n.includes("longer_prose_ignored")),
      ),
    ).toBe(true);

    // Older Exp A artifacts may omit citations entirely — must not throw.
    const legacyStories = published.map((s) => {
      const copy = { ...s } as Record<string, unknown>;
      delete copy.citations;
      delete copy.factualClaims;
      delete copy.evidenceStatus;
      delete copy.plausibility;
      return copy;
    });
    const legacyCmp = compareLabExperiments(
      {
        publishedStories: legacyStories,
        _meta: { experiment: "cached" },
      },
      {
        publishedStories: richer,
        _meta: { ...baseline._meta, experiment: "fresh" },
      },
    );
    expect(legacyCmp.sharedStoryIds.length).toBe(published.length);
    expect(legacyCmp.scoringMethod).toBe("heuristic_proxy");
    expect(normalizeLabStory(legacyStories[0]!).citations).toEqual([]);

    const locked = lockedSlateFromLabResult({
      ...baseline,
      slate,
      stories: published,
      publishedStories: published,
      editionReview: { keptIds: published.map((s) => s.id), removed: [] },
      compare: compareLabToProduction(dump.briefingIds ?? [], published.map((s) => s.id)),
      rubric: { stories: {} },
      evaluations: { structural: [], llm: [], human: [] },
      markdown: "x",
    });
    expect(locked.selected.map((s) => s.id)).toEqual(
      slate.selected.map((s) => s.id),
    );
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

  it("normalizeLabResult backfills citations/costs for legacy Exp A artifacts", () => {
    const dump = buildSyntheticLabCorpusDump({ clusterCount: 80 });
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
    const legacy = {
      _meta: {
        label: "briefing-lab",
        experiment: "cached",
        provider: "openai:gpt-test",
        noPaidCalls: false,
        candidatePoolSize: cards.length,
        generatedAt: new Date().toISOString(),
        costEstimateUsd: { inference: 0.128, search: 0, total: 0.128 },
      },
      slate,
      stories: published.map((s) => {
        const row = { ...s } as Record<string, unknown>;
        delete row.citations;
        delete row.factualClaims;
        return row;
      }),
      publishedStories: published.map((s) => {
        const row = { ...s } as Record<string, unknown>;
        delete row.citations;
        return row;
      }),
      editionReview: review,
      compare: compareLabToProduction(
        dump.briefingIds ?? [],
        published.map((s) => s.id),
      ),
      evaluations: { structural: [], llm: [], human: [] },
      markdown: "# legacy",
    };
    const normalized = normalizeLabResult(legacy);
    expect(normalized.publishedStories[0]?.citations).toEqual([]);
    expect(normalized._meta.costs.inference.actualUsd).toBeCloseTo(0.128, 5);
    expect(normalized._meta.corpusProvenance.corpusKind).toBe(
      "edition_scoped_legacy",
    );
    expect(() => lockedSlateFromLabResult(legacy)).not.toThrow();
  });
});
