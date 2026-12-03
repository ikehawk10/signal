import { describe, expect, it, vi } from "vitest";
import { ingestRegistry } from "./ingest.js";
import { SOURCE_REGISTRY, type SourceRegistryEntry } from "./registry.js";

describe("ingestRegistry corpus isolation + failures", () => {
  it("skips fixture entries and does not fabricate articles", async () => {
    const fixture = SOURCE_REGISTRY.find((f) => f.kind === "fixture")!;
    const result = await ingestRegistry([fixture], { maxRetries: 0 });
    expect(result.articles).toEqual([]);
    expect(result.warnings.some((w) => /fixture/i.test(w))).toBe(true);
  });

  it("records disabled Reuters as health failure with zero articles", async () => {
    const reuters = SOURCE_REGISTRY.find((f) => f.id === "reuters-world")!;
    expect(reuters.enabledByDefault).toBe(false);
    const result = await ingestRegistry([reuters], { maxRetries: 0 });
    expect(result.articles).toEqual([]);
    expect(result.health[0]?.ok).toBe(false);
    expect(result.health[0]?.error).toMatch(/404|gated|disabled|broken/i);
    expect(result.warnings.some((w) => /No articles fabricated/i.test(w))).toBe(
      true,
    );
  });

  it("marks HTTP feed failures as unhealthy without inventing headlines", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => new Response("gone", { status: 404 })) as typeof fetch;
    try {
      const feed: SourceRegistryEntry = {
        id: "probe-404",
        kind: "rss",
        name: "Probe 404",
        publisher: "Probe",
        url: "https://example.com/missing.xml",
        topics: ["world"],
        categories: ["global"],
        coverageMode: "excerpt",
        scheduleMinutes: 60,
        licenseNotes: "test",
        coverageLimitations: "test",
        enabledByDefault: true,
      };
      const result = await ingestRegistry([feed], { maxRetries: 0 });
      expect(result.articles).toEqual([]);
      expect(result.health[0]?.ok).toBe(false);
      expect(result.health[0]?.articles ?? 0).toBe(0);
    } finally {
      globalThis.fetch = original;
    }
  });

  it("uses registry publisher labels and rejects thin items", async () => {
    const xml = `<?xml version="1.0"?>
      <rss version="2.0"><channel><title>Channel</title>
        <item><title>Update</title><link>https://example.com/thin</link><description>x</description></item>
        <item><title>Central banks hold rates amid cooling inflation across major economies</title><link>https://example.com/a</link><description>Officials kept policy rates unchanged as consumer prices slowed for a third month, according to the release.</description></item>
      </channel></rss>`;
    const original = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => new Response(xml, { status: 200 })) as typeof fetch;
    try {
      const feed: SourceRegistryEntry = {
        id: "probe-ok",
        kind: "rss",
        name: "Probe Feed Name RSS",
        publisher: "NPR",
        url: "https://example.com/ok.xml",
        topics: ["world"],
        categories: ["us", "global"],
        coverageMode: "excerpt",
        scheduleMinutes: 60,
        licenseNotes: "test",
        coverageLimitations: "test",
        enabledByDefault: true,
      };
      const result = await ingestRegistry([feed], { maxRetries: 0 });
      expect(result.health[0]?.ok).toBe(true);
      expect(result.articles[0]?.publisher).toBe("NPR");
      expect(result.articles[0]?.isFixture).toBe(false);
      expect(result.articles[0]?.completeness?.level).toBe("excerpt");
      expect(result.stats.rejected).toBeGreaterThanOrEqual(1);
      expect(result.rejected.length).toBeGreaterThanOrEqual(1);
    } finally {
      globalThis.fetch = original;
    }
  });

  it("continues when one feed fails and another succeeds", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("bad")) return new Response("nope", { status: 503 });
      const xml = `<?xml version="1.0"?><rss version="2.0"><channel><title>Ok</title>
        <item><title>Researchers release open climate adaptation toolkit for coastal cities</title><link>https://example.com/good</link><description>The toolkit documents funding corridors and community-led restoration practices across three regions.</description></item>
      </channel></rss>`;
      return new Response(xml, { status: 200 });
    }) as typeof fetch;
    try {
      const feeds: SourceRegistryEntry[] = [
        {
          id: "bad",
          kind: "rss",
          name: "Bad Feed",
          publisher: "Bad",
          url: "https://example.com/bad.xml",
          topics: ["world"],
          categories: ["global"],
          coverageMode: "excerpt",
          scheduleMinutes: 60,
          licenseNotes: "test",
          coverageLimitations: "test",
          enabledByDefault: true,
        },
        {
          id: "good",
          kind: "rss",
          name: "Good Feed",
          publisher: "Good",
          url: "https://example.com/good.xml",
          topics: ["climate"],
          categories: ["constructive"],
          coverageMode: "excerpt",
          scheduleMinutes: 60,
          licenseNotes: "test",
          coverageLimitations: "test",
          enabledByDefault: true,
        },
      ];
      const result = await ingestRegistry(feeds, { maxRetries: 0, concurrency: 2 });
      expect(result.articles.length).toBe(1);
      expect(result.health.some((h) => !h.ok)).toBe(true);
      expect(result.health.some((h) => h.ok)).toBe(true);
      expect(result.warnings.some((w) => /continuing edition/i.test(w))).toBe(true);
    } finally {
      globalThis.fetch = original;
    }
  });
});
