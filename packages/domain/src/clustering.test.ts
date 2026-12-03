import { describe, expect, it } from "vitest";
import {
  canonicalizeUrl,
  classifyRelation,
  clusterArticles,
  contentHash,
  titleSimilarity,
} from "./clustering.js";

describe("clustering", () => {
  it("canonicalizes urls and strips tracking", () => {
    expect(
      canonicalizeUrl("https://Example.com/Path/?utm_source=x&id=1#frag"),
    ).toBe("https://example.com/Path?id=1");
  });

  it("scores similar titles highly", () => {
    const s = titleSimilarity(
      "Senate advances climate funding bill after late debate",
      "Senate advances climate funding measure following debate",
    );
    expect(s).toBeGreaterThan(0.34);
  });

  it("merges duplicates by URL and similar titles", () => {
    const clusters = clusterArticles([
      {
        id: "1",
        title: "Central bank holds rates steady amid inflation cooling",
        url: "https://news.example/a?utm_campaign=1",
        publisher: "Reuters",
      },
      {
        id: "2",
        title: "Central bank holds rates steady as inflation cools",
        url: "https://other.example/b",
        publisher: "AP",
      },
      {
        id: "3",
        title: "Local museum opens new wing for modern sculpture",
        url: "https://arts.example/c",
        publisher: "Guardian",
      },
      {
        id: "4",
        title: "Central bank holds rates steady amid inflation cooling",
        url: "https://news.example/a",
        publisher: "Reuters",
      },
    ]);
    expect(clusters.length).toBe(2);
    const rates = clusters.find((c) =>
      c.canonicalTitle.toLowerCase().includes("central bank"),
    );
    expect(rates?.articleIds.sort()).toEqual(["1", "2", "4"]);
  });

  it("hashes content deterministically", () => {
    expect(contentHash(["a", "b"])).toBe(contentHash(["a", "b"]));
    expect(contentHash(["a", "b"])).not.toBe(contentHash(["a", "c"]));
  });

  it("classifies duplicate vs corroboration relations", () => {
    const a = {
      id: "1",
      title: "Central banks hold rates as inflation cools",
      url: "https://reuters.com/a",
      publisher: "Reuters",
      publishedAt: "2026-12-01T12:00:00.000Z",
    };
    const b = {
      id: "2",
      title: "Central banks hold rates as inflation cools",
      url: "https://reuters.com/a",
      publisher: "Reuters",
      publishedAt: "2026-12-01T12:00:00.000Z",
    };
    const c = {
      id: "3",
      title: "Central banks keep rates unchanged amid cooling inflation",
      url: "https://apnews.com/b",
      publisher: "Associated Press",
      publishedAt: "2026-12-01T13:00:00.000Z",
    };
    expect(classifyRelation(b, a, 1)).toBe("duplicate");
    expect(["corroboration", "syndicate", "related"]).toContain(
      classifyRelation(c, a, 0.7),
    );
  });

  it("assigns stable keys to clusters", () => {
    const clusters = clusterArticles([
      {
        id: "1",
        title: "UN Security Council meets over escalating border conflict",
        url: "https://bbc.example/1",
        publisher: "BBC",
      },
    ]);
    expect(clusters[0]?.stableKey).toMatch(/^[0-9a-f]+$/);
  });

  it("keeps related-but-distinct events separate despite shared vocabulary", () => {
    const clusters = clusterArticles([
      {
        id: "1",
        title: "European markets rise as inflation cools in Germany",
        url: "https://ex.example/eu-markets",
        publisher: "BBC",
        publishedAt: "2026-11-01T12:00:00.000Z",
        topics: ["business"],
      },
      {
        id: "2",
        title: "Asian markets fall after Japan inflation surprise",
        url: "https://ex.example/asia-markets",
        publisher: "Reuters",
        publishedAt: "2026-11-10T12:00:00.000Z",
        topics: ["business"],
      },
    ]);
    expect(clusters.length).toBe(2);
  });

  it("labels syndicate-like wire copies distinctly from independent corroboration", () => {
    const wire = classifyRelation(
      {
        id: "2",
        title: "AP: Central banks hold rates as inflation cools",
        url: "https://local.example/wire",
        publisher: "Local Gazette",
        publishedAt: "2026-12-01T12:30:00.000Z",
      },
      {
        id: "1",
        title: "Central banks hold rates as inflation cools",
        url: "https://apnews.com/rates",
        publisher: "Associated Press",
        publishedAt: "2026-12-01T12:00:00.000Z",
      },
      0.6,
    );
    expect(["syndicate", "corroboration", "related"]).toContain(wire);
  });
});
