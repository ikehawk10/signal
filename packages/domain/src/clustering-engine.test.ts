import { describe, expect, it } from "vitest";
import {
  clusterArticles,
  clusterArticlesFirstBestOnly,
  durableEventKey,
  durableNarrativeKey,
  isMultiSubjectArticle,
  legacyDayScopedEventKey,
} from "./clustering.js";
import { createClusteringEngine } from "./clustering-engine.js";
import { embeddingSimilarity } from "./local-embeddings.js";
import { createPreliminaryRanker } from "./preliminary-ranker.js";
import {
  assessSourceIndependence,
  countIndependentSources,
  countVerifiedIndependentSources,
} from "./source-independence.js";

describe("Phase 4 clustering engine", () => {
  it("merges paraphrased same-event coverage via embeddings/entities/time", () => {
    const engine = createClusteringEngine();
    const result = engine.cluster([
      {
        articleId: "a1",
        title: "Fed holds interest rates steady as inflation cools further",
        snippet: "Officials left the benchmark unchanged citing cooler consumer prices.",
        publisher: "Reuters",
        publishedAt: "2026-12-01T12:00:00.000Z",
        entities: ["Fed", "inflation"],
        topics: ["business"],
        locationHints: ["Washington"],
      },
      {
        articleId: "a2",
        title: "Federal Reserve keeps policy rate unchanged amid cooling prices",
        snippet: "The central bank held its key rate after inflation moderated.",
        publisher: "Financial Times",
        publishedAt: "2026-12-01T14:00:00.000Z",
        entities: ["Federal Reserve", "inflation"],
        topics: ["business"],
        locationHints: ["Washington"],
      },
      {
        articleId: "a3",
        title: "Community reef restoration shows measurable recovery in Florida",
        snippet: "Local volunteers documented coral rebound across monitored plots.",
        publisher: "The Guardian",
        publishedAt: "2026-12-01T15:00:00.000Z",
        entities: ["Florida"],
        topics: ["climate"],
        locationHints: ["Florida"],
      },
    ]);
    expect(result.stats.inputArticles).toBe(3);
    expect(result.stats.clustersBuilt).toBeLessThan(3);
    const rates = result.clusters.find(
      (c) => c.articleIds.includes("a1") && c.articleIds.includes("a2"),
    );
    expect(rates).toBeTruthy();
    expect(rates?.durableEventKey).toBeTruthy();
    expect(rates?.durableNarrativeKey).toBeTruthy();
    expect(["same_event", "syndicate_reprint", "narrative_development"]).toContain(
      rates?.relationHint,
    );
  });

  it("keeps narrative identity stable across publication days and paraphrases", () => {
    const entities = ["federal_reserve", "inflation"];
    const day1 = durableNarrativeKey(
      "Fed holds interest rates steady as inflation cools",
      entities,
      {
        id: "x",
        title: "Fed holds interest rates steady as inflation cools",
        url: "https://example.com/1",
        publisher: "Reuters",
        publishedAt: "2026-12-01T12:00:00.000Z",
        entities,
      },
    );
    const day2 = durableNarrativeKey(
      "Federal Reserve keeps rates unchanged amid cooler inflation",
      entities,
      {
        id: "y",
        title: "Federal Reserve keeps rates unchanged amid cooler inflation",
        url: "https://example.com/2",
        publisher: "FT",
        publishedAt: "2026-12-03T12:00:00.000Z",
        entities,
      },
    );
    expect(day1).toBe(day2);
    const legacy1 = legacyDayScopedEventKey(
      "Fed holds interest rates steady as inflation cools",
      entities,
      {
        id: "x",
        title: "Fed holds interest rates steady as inflation cools",
        url: "https://example.com/1",
        publisher: "Reuters",
        publishedAt: "2026-12-01T12:00:00.000Z",
        entities,
      },
    );
    const legacy2 = legacyDayScopedEventKey(
      "Federal Reserve keeps rates unchanged amid cooler inflation",
      entities,
      {
        id: "y",
        title: "Federal Reserve keeps rates unchanged amid cooler inflation",
        url: "https://example.com/2",
        publisher: "FT",
        publishedAt: "2026-12-03T12:00:00.000Z",
        entities,
      },
    );
    // Legacy day-scoped keys diverge across days — retained for migration aliasing.
    expect(legacy1).not.toBe(legacy2);
    expect(durableEventKey("Fed holds rates", entities)).toBeTruthy();
  });

  it("excludes multi-subject roundups from event synthesis without inventing splits", () => {
    const roundup = {
      id: "r1",
      title: "Morning roundup: Nvidia chips, Warren Buffett letter, and museum openings",
      url: "https://example.com/roundup",
      publisher: "Markets Daily",
      snippet: "Also today: Nvidia supply news and Warren Buffett annual letter highlights.",
    };
    expect(isMultiSubjectArticle(roundup)).toBe(true);

    const clusters = clusterArticles([
      roundup,
      {
        id: "n1",
        title: "Nvidia expands AI chip fabrication capacity in Taiwan",
        url: "https://example.com/nvidia",
        publisher: "Reuters",
        publishedAt: "2026-12-01T10:00:00.000Z",
      },
      {
        id: "b1",
        title: "Warren Buffett annual letter stresses long-term capital discipline",
        url: "https://example.com/buffett",
        publisher: "AP",
        publishedAt: "2026-12-01T11:00:00.000Z",
      },
    ]);
    expect(clusters.length).toBeGreaterThanOrEqual(2);
    const nvidiaAndBuffettTogether = clusters.some(
      (c) => c.articleIds.includes("n1") && c.articleIds.includes("b1"),
    );
    expect(nvidiaAndBuffettTogether).toBe(false);
    const roundupCluster = clusters.find((c) => c.articleIds.includes("r1"));
    expect(roundupCluster?.excludeFromEventSynthesis).toBe(true);
    expect(roundupCluster?.articleIds).toEqual(["r1"]);
  });

  it("merges syndicate fingerprints as reprints, not independent events", () => {
    const engine = createClusteringEngine();
    const result = engine.cluster([
      {
        articleId: "s1",
        title: "Central bank holds rates steady amid cooling inflation",
        snippet: "Officials left benchmarks unchanged and cited cooling consumer prices.",
        publisher: "Reuters",
        syndicateFingerprint: "wire-rates-2026-12-01",
        publishedAt: "2026-12-01T12:00:00.000Z",
        topics: ["business"],
        entities: [],
        locationHints: [],
      },
      {
        articleId: "s2",
        title: "Central bank holds rates steady amid cooling inflation",
        snippet: "Officials left benchmarks unchanged and cited cooling consumer prices.",
        publisher: "Local Reprint Gazette",
        syndicateFingerprint: "wire-rates-2026-12-01",
        publishedAt: "2026-12-01T12:05:00.000Z",
        topics: ["business"],
        entities: [],
        locationHints: [],
      },
    ]);
    expect(result.stats.clustersBuilt).toBe(1);
    expect(result.stats.syndicateMerged).toBeGreaterThan(0);
    expect(result.clusters[0]?.relationHint).toBe("syndicate_reprint");
  });

  it("tries eligible clusters in score order when the top candidate fails the merge guard", () => {
    // seed-a: high lexical overlap with cand but disjoint named entities → merge guard fails.
    // seed-b: slightly lower score, strong Fed/inflation alignment → merge should succeed.
    const articles = [
      {
        id: "seed-a",
        title: "Asia policy rate unchanged amid cooling prices overnight",
        url: "https://example.com/asia-policy",
        publisher: "Asia Markets Desk",
        publishedAt: "2026-12-01T09:00:00.000Z",
        snippet: "Asia overnight desks noted policy rate unchanged amid cooling prices.",
        entities: ["Asia"],
      },
      {
        id: "seed-b",
        title: "Fed holds interest rates steady as inflation cools further",
        url: "https://example.com/fed-hold",
        publisher: "Reuters",
        publishedAt: "2026-12-01T10:00:00.000Z",
        snippet: "Officials left the benchmark unchanged citing cooler consumer prices.",
        entities: ["Fed", "inflation"],
      },
      {
        id: "cand",
        title: "Federal Reserve keeps policy rate unchanged amid cooling prices",
        url: "https://example.com/fed-keep",
        publisher: "Financial Times",
        publishedAt: "2026-12-01T11:00:00.000Z",
        snippet: "The central bank held its key rate after inflation moderated.",
        entities: ["Federal Reserve", "inflation"],
      },
    ];

    const improved = clusterArticles(articles);
    const legacy = clusterArticlesFirstBestOnly(articles);

    expect(
      improved.some(
        (c) => c.articleIds.includes("seed-b") && c.articleIds.includes("cand"),
      ),
    ).toBe(true);

    // Legacy first-best-only may miss seed-b when seed-a scores higher but fails the guard.
    const legacyMergedWithB = legacy.some(
      (c) => c.articleIds.includes("seed-b") && c.articleIds.includes("cand"),
    );
    const legacyMergedWithA = legacy.some(
      (c) => c.articleIds.includes("seed-a") && c.articleIds.includes("cand"),
    );
    expect(legacyMergedWithA).toBe(false);
    // The bug manifestation: cand becomes its own cluster (or fails to join B).
    if (!legacyMergedWithB) {
      expect(legacy.some((c) => c.articleIds.length === 1 && c.articleIds[0] === "cand")).toBe(
        true,
      );
    }

    // Input-order sensitivity regression for try_all_eligible.
    const reversed = clusterArticles([...articles].reverse());
    expect(
      reversed.some(
        (c) => c.articleIds.includes("seed-b") && c.articleIds.includes("cand"),
      ),
    ).toBe(true);
  });

  it("keeps adjacent but different events split", () => {
    const clusters = clusterArticles([
      {
        id: "e1",
        title: "Fed holds interest rates steady as inflation cools",
        url: "https://example.com/hold",
        publisher: "Reuters",
        publishedAt: "2026-12-01T12:00:00.000Z",
        entities: ["Fed"],
      },
      {
        id: "e2",
        title: "Fed cuts interest rates by 50 basis points in surprise move",
        url: "https://example.com/cut",
        publisher: "AP",
        publishedAt: "2026-12-01T18:00:00.000Z",
        entities: ["Fed"],
      },
    ]);
    // Hold vs cut are different developments — must not merge on shared Fed entity alone.
    expect(
      clusters.some(
        (c) => c.articleIds.includes("e1") && c.articleIds.includes("e2"),
      ),
    ).toBe(false);
    expect(clusters.length).toBe(2);
  });

  it("keeps local embedding similarity high for paraphrases", () => {
    const sim = embeddingSimilarity(
      {
        title: "Central banks hold rates as inflation cools",
        snippet: "Policy rates unchanged after cooler prices.",
      },
      {
        title: "Central banks keep rates unchanged amid cooling inflation",
        snippet: "Benchmarks left steady as inflation moderated.",
      },
    );
    expect(sim).toBeGreaterThan(0.35);
  });
});

describe("source independence", () => {
  it("does not count syndicated reprints as independent sources", () => {
    const n = countIndependentSources([
      {
        publisher: "Reuters",
        syndicateFingerprint: "wire-rates-2026-12-01",
        title: "Central bank holds rates steady amid cooling inflation",
      },
      {
        publisher: "Local Reprint Gazette",
        syndicateFingerprint: "wire-rates-2026-12-01",
        title: "Central bank holds rates steady amid cooling inflation",
      },
    ]);
    expect(n).toBe(1);
  });

  it("does not count multiple articles from the same publisher as independent", () => {
    const assessment = assessSourceIndependence([
      {
        publisher: "Reuters",
        title: "Fed holds rates as inflation cools",
        snippet: "Officials left benchmarks unchanged.",
      },
      {
        publisher: "Reuters",
        title: "Analysis: why the Fed held rates",
        snippet: "A second Reuters desk piece on the same decision.",
      },
      {
        publisher: "Financial Times",
        title: "Federal Reserve keeps rates unchanged",
        snippet: "Independent FT reporting on the hold.",
      },
    ]);
    expect(assessment.independentCount).toBe(2);
    expect(
      assessment.notes.some((n) => /same publisher/i.test(n)),
    ).toBe(true);
    expect(
      assessment.groups.filter((g) => g.reason === "same_publisher").length,
    ).toBeGreaterThanOrEqual(1);
    expect(countVerifiedIndependentSources([
      { publisher: "Reuters", title: "A" },
      { publisher: "Financial Times", title: "B" },
    ])).toBe(2);
  });

  it("conservatively collapses near-identical copy without claiming verified independence", () => {
    const assessment = assessSourceIndependence([
      {
        publisher: "City Herald",
        title: "Central bank holds rates steady amid cooling inflation",
        snippet: "Officials left benchmarks unchanged and cited cooling consumer prices.",
      },
      {
        publisher: "Valley Times",
        title: "Central bank holds rates steady amid cooling inflation",
        snippet: "Officials left benchmarks unchanged and cited cooling consumer prices.",
      },
    ]);
    expect(assessment.independentCount).toBe(1);
    expect(assessment.groups[0]?.verifiedIndependent).toBe(false);
    expect(
      assessment.notes.some((n) => /verified independent/i.test(n)),
    ).toBe(true);
  });
});

describe("preliminary ranker", () => {
  it("shortlists by global signals without inventing rows", () => {
    const ranker = createPreliminaryRanker();
    const ranked = ranker.rank([
      {
        clusterKey: "war",
        title: "Security council meets over escalating border conflict",
        topics: ["security"],
        publishers: ["BBC", "Reuters"],
        independentSourceCount: 2,
        evidenceQualityHint: 0.8,
        personalRelevance: 0.1,
      },
      {
        clusterKey: "celeb",
        title: "Celebrity notebook restoration goes viral",
        topics: ["culture"],
        publishers: ["Buzz"],
        independentSourceCount: 1,
        evidenceQualityHint: 0.2,
        personalRelevance: 0.95,
      },
    ]);
    expect(ranked).toHaveLength(2);
    expect(ranked[0]?.clusterKey).toBe("war");
    expect(ranked.filter((r) => r.shortlist).length).toBeGreaterThan(0);
    expect(ranked[0]?.reasons.some((r) => /personal/i.test(r))).toBe(true);
  });

  it("does not pad the shortlist below the quality floor to hit the min target", () => {
    const ranker = createPreliminaryRanker({
      discoverArticlesWhenAvailable: 200,
      researchCandidates: { min: 10, max: 15 },
      briefingStories: { min: 5, max: 10 },
      horizonStories: { min: 3, max: 5 },
      discoveryStories: { min: 1, max: 3 },
      independentSourcesMajor: { min: 3, max: 5 },
    });
    const weak = Array.from({ length: 12 }, (_, i) => ({
      clusterKey: `weak_${i}`,
      title: `Minor local notebook item ${i}`,
      topics: ["culture"],
      publishers: ["Local Blog"],
      independentSourceCount: 1,
      evidenceQualityHint: 0.15,
      personalRelevance: 0.1,
    }));
    const ranked = ranker.rank(weak);
    const shortlisted = ranked.filter((r) => r.shortlist);
    expect(shortlisted.length).toBeLessThan(10);
    expect(shortlisted.every((r) => r.score >= 0.42)).toBe(true);
  });
});
