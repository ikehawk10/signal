import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  buildGdeltDocUrl,
  createGdeltDiscoveryAdapter,
  normalizeGdeltArticles,
  resetGdeltRateLimitState,
} from "./gdelt.js";

describe("GDELT discovery adapter", () => {
  beforeEach(() => {
    resetGdeltRateLimitState();
  });

  it("builds DOC 2.0 ArtList URLs with caps", () => {
    const url = buildGdeltDocUrl({
      query: "sourcelang:english",
      timespan: "24h",
      limit: 999,
    });
    expect(url).toContain("api.gdeltproject.org/api/v2/doc/doc");
    expect(url).toContain("mode=ArtList");
    expect(url).toContain("format=json");
    expect(url).toContain("maxrecords=250");
    expect(url).toContain("timespan=24h");
  });

  it("normalizes articles as discovery-only headlines and dedupes", () => {
    const { candidates, warnings } = normalizeGdeltArticles(
      [
        {
          url: "https://www.example.com/story?utm_source=x",
          title: "Example emerging event coverage from overseas outlets",
          seendate: "20261203T150000Z",
          domain: "example.com",
          language: "English",
          sourcecountry: "United States",
        },
        {
          url: "https://www.example.com/story",
          title: "Duplicate after canonicalize",
          domain: "example.com",
        },
        {
          url: "http://127.0.0.1/secret",
          title: "Should be blocked",
        },
      ],
      "2026-12-03T15:00:00.000Z",
    );
    expect(candidates).toHaveLength(1);
    expect(candidates[0]?.coverageMode).toBe("headline");
    expect(candidates[0]?.provenance?.adapter).toBe("gdelt");
    expect(candidates[0]?.provenance?.attribution).toMatch(/not a verified/i);
    expect(warnings.some((w) => /unsafe|blocked/i.test(w))).toBe(true);
  });

  it("does not fabricate articles when GDELT returns an error body", async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response("Invalid query", {
          status: 200,
          headers: { "content-type": "text/plain" },
        }),
    ) as unknown as typeof fetch;
    const adapter = createGdeltDiscoveryAdapter({
      fetchImpl,
      sleep: async () => undefined,
      limit: 5,
    });
    const result = await adapter.discover({ allowPaid: false, limit: 5 });
    expect(result.candidates).toEqual([]);
    expect(result.costUsd).toBe(0);
    expect(result.warnings.length).toBeGreaterThan(0);
  });

  it("parses ArtList JSON into candidates", async () => {
    const payload = {
      articles: [
        {
          url: "https://www.bbc.com/news/world-123",
          title: "International coverage of a developing diplomatic track",
          seendate: "20261203T120000Z",
          domain: "bbc.com",
          language: "English",
          sourcecountry: "United Kingdom",
        },
      ],
    };
    const fetchImpl = vi.fn(
      async () =>
        new Response(JSON.stringify(payload), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    ) as unknown as typeof fetch;
    const adapter = createGdeltDiscoveryAdapter({
      fetchImpl,
      sleep: async () => undefined,
    });
    const result = await adapter.discover({ limit: 10 });
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]?.sourceId).toBe("gdelt-doc");
    expect(result.candidates[0]?.snippet).toBe("");
  });
});
