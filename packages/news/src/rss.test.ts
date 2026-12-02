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
});
