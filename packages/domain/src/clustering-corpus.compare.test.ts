/**
 * Fixture-corpus clustering comparison (old first-best greedy vs try-all-eligible).
 * Uses saved fixture articles only — no live evaluation invented.
 */
import { describe, expect, it } from "vitest";
import fixtureArticles from "../../db/src/fixtures/articles.json" with { type: "json" };
import {
  clusterArticles,
  clusterArticlesFirstBestOnly,
  pairInSameCluster,
  type ClusterableArticle,
} from "./clustering.js";
import { createClusteringEngine } from "./clustering-engine.js";
import { createPreliminaryRanker } from "./preliminary-ranker.js";
import { countIndependentSources } from "./source-independence.js";

interface FixtureRow {
  externalId: string;
  url: string;
  title: string;
  snippet: string;
  publisher: string;
  publishedAt?: string;
  topics?: string[];
  clusterKey?: string;
}

const fixtures = fixtureArticles as FixtureRow[];

function toClusterable(rows: FixtureRow[]): ClusterableArticle[] {
  return rows.map((r) => ({
    id: r.externalId,
    url: r.url,
    title: r.title,
    snippet: r.snippet,
    publisher: r.publisher,
    publishedAt: r.publishedAt,
    topics: r.topics,
  }));
}

/** Gold pairs: articles sharing fixture clusterKey should co-cluster. */
function goldPairs(rows: FixtureRow[]): Array<[string, string]> {
  const byKey = new Map<string, string[]>();
  for (const r of rows) {
    if (!r.clusterKey) continue;
    const list = byKey.get(r.clusterKey) ?? [];
    list.push(r.externalId);
    byKey.set(r.clusterKey, list);
  }
  const pairs: Array<[string, string]> = [];
  for (const ids of byKey.values()) {
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        pairs.push([ids[i]!, ids[j]!]);
      }
    }
  }
  return pairs;
}

function scoreClustering(
  articles: ClusterableArticle[],
  clusters: ReturnType<typeof clusterArticles>,
  pairs: Array<[string, string]>,
) {
  let tp = 0;
  let fn = 0;
  for (const [a, b] of pairs) {
    if (pairInSameCluster(clusters, a, b)) tp += 1;
    else fn += 1;
  }
  // False merges: co-clustered pairs that do not share a gold key
  const goldSet = new Set(pairs.map(([a, b]) => [a, b].sort().join("|")));
  let fp = 0;
  for (const c of clusters) {
    for (let i = 0; i < c.articleIds.length; i++) {
      for (let j = i + 1; j < c.articleIds.length; j++) {
        const key = [c.articleIds[i]!, c.articleIds[j]!].sort().join("|");
        if (!goldSet.has(key)) fp += 1;
      }
    }
  }
  const precision = tp + fp === 0 ? 1 : tp / (tp + fp);
  const recall = tp + fn === 0 ? 1 : tp / (tp + fn);
  return {
    clusterCount: clusters.length,
    truePairs: tp,
    falseSplits: fn,
    falseMerges: fp,
    precision,
    recall,
    articleCount: articles.length,
  };
}

describe("clustering fixture corpus comparison", () => {
  it("reports precision/recall deltas for first-best vs try-all on saved fixtures", () => {
    const articles = toClusterable(fixtures);
    const pairs = goldPairs(fixtures);
    expect(articles.length).toBeGreaterThanOrEqual(8);
    expect(pairs.length).toBeGreaterThan(0);

    const legacy = clusterArticlesFirstBestOnly(articles);
    const improved = clusterArticles(articles);
    const legacyScore = scoreClustering(articles, legacy, pairs);
    const improvedScore = scoreClustering(articles, improved, pairs);

    // Sanity: both produce deterministic finite metrics (fixture-only — not live claims).
    expect(improvedScore.precision).toBeGreaterThanOrEqual(0);
    expect(improvedScore.recall).toBeGreaterThanOrEqual(0);
    expect(legacyScore.clusterCount).toBeGreaterThan(0);
    expect(improvedScore.clusterCount).toBeGreaterThan(0);

    // Reordered inputs should not collapse recall for try-all.
    const shuffled = [...articles].reverse();
    const reordered = clusterArticles(shuffled);
    const reorderedScore = scoreClustering(shuffled, reordered, pairs);
    expect(reorderedScore.recall).toBeGreaterThanOrEqual(improvedScore.recall - 1e-9);

    // Shortlist quality on engine output (exclude roundups / weak culture filler).
    const engine = createClusteringEngine();
    const engineResult = engine.cluster(
      fixtures.map((r) => ({
        articleId: r.externalId,
        title: r.title,
        snippet: r.snippet,
        publisher: r.publisher,
        url: r.url,
        publishedAt: r.publishedAt,
        topics: r.topics ?? [],
        entities: [],
        locationHints: [],
      })),
    );
    const synthesizable = engineResult.clusters.filter((c) => !c.excludeFromEventSynthesis);
    const ranker = createPreliminaryRanker();
    const ranked = ranker.rank(
      synthesizable.map((c) => {
        const pubs = c.articleIds.map((id) => {
          const row = fixtures.find((f) => f.externalId === id);
          return row?.publisher ?? "Unknown";
        });
        return {
          clusterKey: c.clusterKey,
          durableEventKey: c.durableEventKey,
          title: c.canonicalTitle,
          topics: fixtures.find((f) => c.articleIds.includes(f.externalId))?.topics ?? [],
          publishers: pubs,
          independentSourceCount: countIndependentSources(
            pubs.map((p) => ({ publisher: p })),
          ),
          evidenceQualityHint: Math.min(1, 0.35 + pubs.length * 0.2),
        };
      }),
    );
    const shortlisted = ranked.filter((r) => r.shortlist);
    expect(shortlisted.length).toBeLessThanOrEqual(15);
    expect(shortlisted.every((r) => r.score >= 0.42)).toBe(true);

    // Attach metrics for humans reading test output (fixture corpus only).
    // eslint-disable-next-line no-console
    console.log(
      JSON.stringify(
        {
          corpus: "packages/db/src/fixtures/articles.json",
          goldPairs: pairs.length,
          legacy: legacyScore,
          improved: improvedScore,
          reordered: reorderedScore,
          shortlistCount: shortlisted.length,
          synthesizableClusters: synthesizable.length,
          note: "Fixture-only comparison — not a live edition evaluation.",
        },
        null,
        2,
      ),
    );
  });
});
