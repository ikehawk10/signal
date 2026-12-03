import { describe, expect, it, vi } from "vitest";
import { runGlobalDiscovery } from "./discovery.js";
import type { SourceRegistryEntry } from "./registry.js";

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
    } finally {
      globalThis.fetch = original;
    }
  });
});
