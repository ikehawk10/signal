import { describe, expect, it, vi } from "vitest";
import type { NormalizedArticle } from "@signal/domain";
import { applyAcquisitionTiers, runGlobalDiscovery } from "./discovery.js";
import type { SourceRegistryEntry } from "./registry.js";

describe("applyAcquisitionTiers", () => {
  it("emits one MIT News AI-permission diagnostic instead of one per article", () => {
    const feed: SourceRegistryEntry = {
      id: "mit-news-ai",
      kind: "rss",
      name: "MIT News AI RSS",
      publisher: "MIT News",
      url: "https://news.mit.edu/rss/topic/artificial-intelligence2",
      topics: ["technology"],
      categories: ["science"],
      coverageMode: "excerpt",
      scheduleMinutes: 60,
      licenseNotes: "test",
      coverageLimitations: "test",
      enabledByDefault: true,
      retrievalPermission: "rss_excerpt",
      aiProcessingPermission: "unknown",
    };
    const articles: NormalizedArticle[] = Array.from({ length: 42 }, (_, i) => ({
      externalId: `mit-${i}`,
      title: `MIT AI story ${i}`,
      url: `https://news.mit.edu/story-${i}`,
      canonicalUrl: `https://news.mit.edu/story-${i}`,
      publisher: "MIT News",
      snippet: "Research update from campus labs.",
      publishedAt: "2026-12-03T12:00:00.000Z",
      contentHash: `hash-mit-${i}`,
      topics: ["technology"],
      coverageMode: "excerpt" as const,
      language: "en",
      rejected: false,
      isFixture: false,
      provenance: { feedId: feed.id, fetchedAt: "2026-12-03T12:05:00.000Z" },
    }));
    const { warnings } = applyAcquisitionTiers(articles, [feed]);
    const mitAi = warnings.filter((w) =>
      /MIT News: aiProcessingPermission=unknown/.test(w),
    );
    expect(mitAi).toHaveLength(1);
  });
});

describe("runGlobalDiscovery", () => {
  it("records disabled Reuters without fabricating fills", async () => {
    const reuters: SourceRegistryEntry = {
      id: "reuters-world",
      kind: "rss",
      name: "Reuters World RSS",
      publisher: "Reuters",
      url: "https://www.reutersagency.com/feed/?taxonomy=best-topics&post_type=best",
      topics: ["world"],
      categories: ["global"],
      coverageMode: "excerpt",
      scheduleMinutes: 60,
      licenseNotes: "test",
      coverageLimitations: "test",
      enabledByDefault: false,
      disabledReason: "Verified broken",
      retrievalPermission: "prohibited",
    };
    const result = await runGlobalDiscovery({
      feeds: [reuters],
      enableGdelt: false,
      ingestBounds: { maxRetries: 0 },
    });
    expect(result.articles).toEqual([]);
    expect(result.funnel.articlesAccepted).toBe(0);
    expect(result.warnings.some((w) => /No articles fabricated/i.test(w))).toBe(
      true,
    );
  });

  it("merges optional GDELT adapter candidates without paid cost", async () => {
    const xml = `<?xml version="1.0"?>
      <rss version="2.0"><channel><title>Channel</title>
        <item><title>Central banks hold rates amid cooling inflation across major economies</title><link>https://example.com/rates</link><description>Officials kept policy rates unchanged as consumer prices slowed for a third month.</description></item>
      </channel></rss>`;
    const original = globalThis.fetch;
    globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("gdeltproject.org")) {
        return new Response(
          JSON.stringify({
            articles: [
              {
                url: "https://www.example.com/gdelt-only",
                title: "GDELT discovered overseas coverage of the same macro theme",
                domain: "example.com",
                language: "English",
                seendate: "20261203T110000Z",
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(xml, { status: 200 });
    }) as typeof fetch;
    try {
      const feed: SourceRegistryEntry = {
        id: "probe-ok",
        kind: "rss",
        name: "Probe",
        publisher: "NPR",
        url: "https://example.com/ok.xml",
        topics: ["business"],
        categories: ["economics"],
        coverageMode: "excerpt",
        scheduleMinutes: 60,
        licenseNotes: "test",
        coverageLimitations: "test",
        enabledByDefault: true,
        retrievalPermission: "rss_excerpt",
      };
      const result = await runGlobalDiscovery({
        feeds: [feed],
        enableGdelt: true,
        gdeltLimit: 5,
        gdeltOptions: { sleep: async () => undefined },
        ingestBounds: { maxRetries: 0 },
        adapters: [],
      });
      // enableGdelt adds adapter internally
      expect(result.articles.length).toBeGreaterThanOrEqual(1);
      expect(
        result.adapterHealth.some((h) => h.adapterId === "gdelt-doc"),
      ).toBe(true);
      expect(result.warnings.every((w) => !/paid/i.test(w))).toBe(true);
      expect(result.funnel.sourcesEnabled).toBeGreaterThanOrEqual(1);
      // GDELT stays discovery-only — not in publishable articles.
      expect(result.discoveryOnlyArticles.length).toBeGreaterThanOrEqual(1);
      expect(
        result.articles.every(
          (a) =>
            a.rawPayload?.adapter !== "gdelt" &&
            a.rawPayload?.discoveryOnly !== true,
        ),
      ).toBe(true);
      expect(
        result.discoveryOnlyArticles.every(
          (a) => a.rawPayload?.discoveryOnly === true,
        ),
      ).toBe(true);
    } finally {
      globalThis.fetch = original;
    }
  });

  it("negative: GDELT headline-only metadata is not independent corroboration", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("gdeltproject.org")) {
        return new Response(
          JSON.stringify({
            articles: [
              {
                url: "https://www.example.com/gdelt-alone",
                title: "Uncorroborated overseas headline from GDELT ArtList only",
                domain: "example.com",
                language: "English",
                seendate: "20261203T120000Z",
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;
    try {
      const result = await runGlobalDiscovery({
        feeds: [],
        enableGdelt: true,
        gdeltLimit: 3,
        gdeltOptions: { sleep: async () => undefined },
      });
      expect(result.articles).toEqual([]);
      expect(result.discoveryOnlyArticles.length).toBe(1);
      expect(result.funnel.articlesAccepted).toBe(0);
      expect(
        result.warnings.some((w) => /discovery-only|not established/i.test(w)),
      ).toBe(true);
      // Independent reporting count from publishable articles remains 0.
      const independentPublishers = new Set(
        result.articles.map((a) => a.publisher),
      );
      expect(independentPublishers.size).toBe(0);
    } finally {
      globalThis.fetch = original;
    }
  });
});
