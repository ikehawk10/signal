import { describe, expect, it } from "vitest";
import {
  SOURCE_REGISTRY,
  enabledRssFeeds,
  fixtureRegistryEntries,
  listPublisherRegistry,
  registryById,
  registryCandidateStats,
  toPublisherRegistryEntry,
} from "./registry.js";

describe("source registry", () => {
  it("disables broken Reuters without renaming another publisher as Reuters", () => {
    const reuters = registryById("reuters-world");
    expect(reuters).toBeDefined();
    expect(reuters!.publisher).toBe("Reuters");
    expect(reuters!.enabledByDefault).toBe(false);
    expect(reuters!.retrievalPermission).toBe("prohibited");
    expect(reuters!.disabledReason).toMatch(/404|gated|broken|401/i);
    expect(
      enabledRssFeeds().some((f) => f.id === "reuters-world" || f.publisher === "Reuters"),
    ).toBe(false);
  });

  it("keeps fixture corpus isolated from enabled RSS", () => {
    expect(fixtureRegistryEntries().every((f) => f.kind === "fixture")).toBe(true);
    expect(enabledRssFeeds().every((f) => f.kind === "rss" && f.url)).toBe(true);
    expect(enabledRssFeeds().some((f) => f.kind === "fixture")).toBe(false);
  });

  it("covers required editorial categories with https feeds", () => {
    const enabled = enabledRssFeeds();
    const cats = new Set(enabled.flatMap((f) => f.categories));
    for (const required of [
      "global",
      "us",
      "economics",
      "ai",
      "technology",
      "science",
      "medicine",
      "culture",
      "constructive",
      "regional",
      "primary",
      "politics",
    ]) {
      expect(cats.has(required as never)).toBe(true);
    }
    expect(enabled.every((f) => f.url?.startsWith("https://"))).toBe(true);
    expect(enabled.every((f) => f.coverageLimitations.length > 0)).toBe(true);
    expect(new Set(enabled.map((f) => f.publisher)).size).toBeGreaterThanOrEqual(10);
  });

  it("targets 30–50 enabled sources without inventing feeds", () => {
    const stats = registryCandidateStats();
    // Registry may hold additional disabled sectional/gated candidates.
    expect(stats.total).toBeGreaterThanOrEqual(30);
    expect(stats.enabledRss).toBeGreaterThanOrEqual(30);
    expect(stats.enabledRss).toBeLessThanOrEqual(50);
    // Disabled candidates may omit URLs (e.g. AP) — never invent them.
    for (const entry of SOURCE_REGISTRY) {
      if (entry.enabledByDefault && entry.kind === "rss") {
        expect(entry.url).toMatch(/^https:\/\//);
      }
      if (!entry.url && entry.kind === "rss") {
        expect(entry.enabledByDefault).toBe(false);
      }
      // Phase 4 expansions that declare verification must be https.
      if (entry.feedVerifiedAt && entry.url) {
        expect(entry.url.startsWith("https://")).toBe(true);
      }
    }
  });

  it("keeps unknown AI/retention/orientation unknown on publisher contract", () => {
    const entries = listPublisherRegistry();
    expect(entries.length).toBe(SOURCE_REGISTRY.length);
    for (const e of entries) {
      expect(e.aiProcessingPermission).toBe("unknown");
      expect(e.retentionPolicy).toBe("unknown");
      expect(e.documentedOrientation).toBe("unknown");
    }
    const reuters = toPublisherRegistryEntry(registryById("reuters-world")!);
    expect(reuters.enabled).toBe(false);
    expect(reuters.retrievalPermission).toBe("prohibited");
  });

  it("never assigns a non-Reuters URL to the Reuters publisher id", () => {
    for (const entry of SOURCE_REGISTRY) {
      if (entry.publisher === "Reuters") {
        expect(entry.id).toBe("reuters-world");
        expect(entry.url).toMatch(/reuters/i);
      }
      if (entry.id !== "reuters-world") {
        expect(entry.publisher).not.toBe("Reuters");
      }
    }
  });
});
