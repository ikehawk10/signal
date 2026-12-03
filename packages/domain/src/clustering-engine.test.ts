import { describe, expect, it } from "vitest";
import { clusterArticles, isMultiSubjectArticle } from "./clustering.js";
import { createClusteringEngine } from "./clustering-engine.js";
import { embeddingSimilarity } from "./local-embeddings.js";
import { createPreliminaryRanker } from "./preliminary-ranker.js";
import { countIndependentSources } from "./source-independence.js";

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
    const rates = result.clusters.find((c) =>
      c.articleIds.includes("a1") && c.articleIds.includes("a2"),
    );
    expect(rates).toBeTruthy();
    expect(rates?.durableEventKey).toBeTruthy();
    expect(["same_event", "syndicate_reprint", "narrative_development"]).toContain(
      rates?.relationHint,
    );
  });

  it("does not merge multi-subject roundups into one coherent event", () => {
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
});
