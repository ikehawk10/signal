import { describe, expect, it, vi } from "vitest";
import { ingestRegistry } from "./ingest.js";
import type { SourceRegistryEntry } from "./registry.js";

describe("ingestRegistry feed failures", () => {
  it("marks zero-article RSS responses as health failure without fabricating items", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => new Response("gone", { status: 404 })) as typeof fetch;
    try {
      const feed: SourceRegistryEntry = {
        id: "reuters-world",
        kind: "rss",
        name: "Reuters World RSS",
        url: "https://www.reutersagency.com/feed/?taxonomy=best-topics&post_type=best",
        topics: ["world"],
        coverageMode: "excerpt",
        scheduleMinutes: 60,
        licenseNotes: "test",
        enabledByDefault: true,
        operationalNotes: "VERIFIED BROKEN 404",
      };
      const result = await ingestRegistry([feed], { maxRetries: 0 });
      expect(result.articles).toEqual([]);
      expect(result.health[0]?.ok).toBe(false);
      expect(result.warnings.join(" ")).toMatch(/404|zero articles|BROKEN/i);
      expect(result.articles.some((a) => /reuters/i.test(a.title))).toBe(false);
    } finally {
      globalThis.fetch = original;
    }
  });
});
