import { describe, expect, it } from "vitest";
import {
  SOURCE_REGISTRY,
  enabledRssFeeds,
  fixtureRegistryEntries,
  registryById,
} from "./registry.js";

describe("source registry", () => {
  it("disables broken Reuters without renaming another publisher as Reuters", () => {
    const reuters = registryById("reuters-world");
    expect(reuters).toBeDefined();
    expect(reuters!.publisher).toBe("Reuters");
    expect(reuters!.enabledByDefault).toBe(false);
    expect(reuters!.disabledReason).toMatch(/404|gated|broken/i);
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
    ]) {
      expect(cats.has(required as never)).toBe(true);
    }
    expect(enabled.every((f) => f.url?.startsWith("https://"))).toBe(true);
    expect(enabled.every((f) => f.coverageLimitations.length > 0)).toBe(true);
    expect(new Set(enabled.map((f) => f.publisher)).size).toBeGreaterThanOrEqual(10);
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
