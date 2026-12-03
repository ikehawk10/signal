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
        coverageMode: "excerpt",
        scheduleMinutes: 60,
        licenseNotes: "test",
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

  it("uses registry publisher labels on successful items", async () => {
    const xml = `<?xml version="1.0"?>
      <rss version="2.0"><channel><title>Channel</title>
        <item><title>Hello</title><link>https://example.com/a</link><description>Snippet</description></item>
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
        coverageMode: "excerpt",
        scheduleMinutes: 60,
        licenseNotes: "test",
        enabledByDefault: true,
      };
      const result = await ingestRegistry([feed], { maxRetries: 0 });
      expect(result.health[0]?.ok).toBe(true);
      expect(result.articles[0]?.publisher).toBe("NPR");
      expect(result.articles[0]?.isFixture).toBe(false);
    } finally {
      globalThis.fetch = original;
    }
  });
});
