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

  it("improves source diversity across publishers and topics", () => {
    const enabled = enabledRssFeeds();
    const publishers = new Set(enabled.map((f) => f.publisher));
    const topics = new Set(enabled.flatMap((f) => f.topics));
    expect(enabled.length).toBeGreaterThanOrEqual(10);
    expect(publishers.size).toBeGreaterThanOrEqual(8);
    expect(topics.has("world")).toBe(true);
    expect(topics.has("technology")).toBe(true);
    expect(topics.has("business")).toBe(true);
    expect(topics.has("science")).toBe(true);
    // Every live entry uses https (no insecure BBC http leftovers).
    expect(enabled.every((f) => f.url?.startsWith("https://"))).toBe(true);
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
