import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  PreferencesSchema,
  clusterArticles,
  pairInSameCluster,
  rankForBriefing,
} from "@signal/domain";
import { assessArticleQuality } from "@signal/news";

const here = dirname(fileURLToPath(import.meta.url));
const casesPath = join(here, "../cases/clustering-editorial.json");

interface EditorialCase {
  id: string;
  articles?: Array<{
    id: string;
    title: string;
    url: string;
    publisher: string;
    publishedAt?: string;
    topics?: string[];
  }>;
  expectSameCluster?: string[][];
  expectDifferentCluster?: string[][];
  quality?: { title: string; snippet: string; expectRejected: boolean };
  ranking?: {
    prefs: unknown;
    stories: Array<{
      id: string;
      title: string;
      topics: string[];
      globalImportance: number;
      popularityScore?: number;
    }>;
    expectTopId: string;
  };
}

describe("editorial / clustering eval cases", () => {
  const cases = JSON.parse(readFileSync(casesPath, "utf8")) as EditorialCase[];

  it("loads labeled cases", () => {
    expect(cases.length).toBeGreaterThanOrEqual(4);
  });

  for (const c of cases) {
    it(`case ${c.id}`, () => {
      if (c.articles) {
        const clusters = clusterArticles(c.articles);
        for (const [a, b] of c.expectSameCluster ?? []) {
          expect(pairInSameCluster(clusters, a!, b!)).toBe(true);
        }
        for (const [a, b] of c.expectDifferentCluster ?? []) {
          expect(pairInSameCluster(clusters, a!, b!)).toBe(false);
        }
      }
      if (c.quality) {
        const q = assessArticleQuality({
          title: c.quality.title,
          snippet: c.quality.snippet,
        });
        expect(q.rejected).toBe(c.quality.expectRejected);
      }
      if (c.ranking) {
        const prefs = PreferencesSchema.parse(c.ranking.prefs);
        const ranked = rankForBriefing(c.ranking.stories, prefs);
        expect(ranked[0]?.id).toBe(c.ranking.expectTopId);
      }
    });
  }

  it("reports clustering precision/recall on labeled same-event pairs", () => {
    let tp = 0;
    let fn = 0;
    let fp = 0;
    for (const c of cases) {
      if (!c.articles) continue;
      const clusters = clusterArticles(c.articles);
      for (const [a, b] of c.expectSameCluster ?? []) {
        if (pairInSameCluster(clusters, a!, b!)) tp += 1;
        else fn += 1;
      }
      for (const [a, b] of c.expectDifferentCluster ?? []) {
        if (pairInSameCluster(clusters, a!, b!)) fp += 1;
      }
    }
    const precision = tp + fp === 0 ? 1 : tp / (tp + fp);
    const recall = tp + fn === 0 ? 1 : tp / (tp + fn);
    expect(precision).toBeGreaterThanOrEqual(0.99);
    expect(recall).toBeGreaterThanOrEqual(0.99);
  });
});

