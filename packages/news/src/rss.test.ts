import { describe, expect, it, vi } from "vitest";
import { fetchRssFeed } from "./rss.js";

describe("rss provider failures", () => {
  it("returns warnings on HTTP failure without throwing", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => new Response("nope", { status: 503 })) as typeof fetch;
    try {
      const result = await fetchRssFeed("https://example.com/feed.xml");
      expect(result.articles).toEqual([]);
      expect(result.warnings.some((w) => w.includes("503"))).toBe(true);
    } finally {
      globalThis.fetch = original;
    }
  });

  it("returns warnings on network abort/failure", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => {
      throw new Error("network down");
    }) as typeof fetch;
    try {
      const result = await fetchRssFeed("https://example.com/feed.xml");
      expect(result.articles).toEqual([]);
      expect(result.warnings[0]).toMatch(/network down/i);
    } finally {
      globalThis.fetch = original;
    }
  });

  it("parses RSS 1.0 RDF item lists", async () => {
    const rdf = `<?xml version="1.0"?>
      <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/">
        <channel rdf:about="https://example.com/feed"><title>Nature-like</title></channel>
        <item rdf:about="https://example.com/a">
          <title>Scientific imaging advances reshape lab diagnostics this month</title>
          <link>https://example.com/a</link>
          <description>Researchers published a new imaging method with clinical implications.</description>
        </item>
      </rdf:RDF>`;
    const original = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => new Response(rdf, { status: 200 })) as typeof fetch;
    try {
      const result = await fetchRssFeed("https://example.com/nature.rss", {
        publisherHint: "Nature",
      });
      expect(result.articles).toHaveLength(1);
      expect(result.articles[0]?.publisher).toBe("Nature");
      expect(result.articles[0]?.title).toMatch(/Scientific imaging/);
    } finally {
      globalThis.fetch = original;
    }
  });
});
