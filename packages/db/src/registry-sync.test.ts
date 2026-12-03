import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterEach, describe, expect, it } from "vitest";
import { applyMigrations } from "./migrate.js";
import { PHASE1_SCHEMA_SQL } from "./phase1-schema.js";
import * as schema from "./schema.js";
import { syncRegistryToSourceFeeds } from "./registry-sync.js";
import { eq } from "drizzle-orm";

let client: PGlite | null = null;

afterEach(async () => {
  if (client) {
    await client.close();
    client = null;
  }
});

async function openMigratedDb() {
  client = new PGlite();
  await client.waitReady;
  await client.exec(PHASE1_SCHEMA_SQL);
  const db = drizzle(client, { schema });
  await applyMigrations(client);
  return db;
}

describe("syncRegistryToSourceFeeds (additive)", () => {
  it("migrates a founder DB: enables new publishers, safety-disables Reuters, preserves user prefs", async () => {
    const db = await openMigratedDb();

    // Simulate pre-Phase-4 founder rows (stale Reuters enabled; user-disabled NPR; missing others).
    await db.insert(schema.sourceFeeds).values([
      {
        kind: "rss",
        name: "BBC World",
        configJson: {
          registryId: "bbc-world",
          url: "https://feeds.bbci.co.uk/news/world/rss.xml",
        },
        enabled: true,
        licenseNotes: "legacy",
        topicsJson: ["world"],
        coverageMode: "excerpt",
        scheduleMinutes: 60,
        healthJson: {},
        sourceId: "bbc-world",
        retrievalPermission: "unknown",
        aiProcessingPermission: "unknown",
        retentionPolicy: "unknown",
      },
      {
        kind: "rss",
        name: "Reuters World RSS",
        configJson: {
          registryId: "reuters-world",
          url: "https://www.reutersagency.com/feed/?taxonomy=best-topics&post_type=best",
        },
        enabled: true,
        licenseNotes: "legacy stale enable",
        topicsJson: ["world"],
        coverageMode: "excerpt",
        scheduleMinutes: 60,
        healthJson: {},
        sourceId: "reuters-world",
        retrievalPermission: "rss_excerpt",
        aiProcessingPermission: "unknown",
        retentionPolicy: "unknown",
      },
      {
        kind: "rss",
        name: "NPR News",
        configJson: {
          registryId: "npr-news",
          url: "https://feeds.npr.org/1001/rss.xml",
          userDisabled: true,
        },
        enabled: false,
        licenseNotes: "user turned off",
        topicsJson: ["us"],
        coverageMode: "excerpt",
        scheduleMinutes: 60,
        healthJson: {},
        sourceId: "npr-news",
        retrievalPermission: "unknown",
        aiProcessingPermission: "unknown",
        retentionPolicy: "unknown",
      },
    ]);

    const beforeCount = (await db.select().from(schema.sourceFeeds)).length;
    expect(beforeCount).toBe(3);

    const first = await syncRegistryToSourceFeeds(db);
    expect(first.inserted).toBeGreaterThan(5);
    expect(first.safetyDisabledIds).toContain("reuters-world");
    expect(first.newlyEnabledRegistryIds.length).toBeGreaterThan(0);

    const reuters = (
      await db
        .select()
        .from(schema.sourceFeeds)
        .where(eq(schema.sourceFeeds.sourceId, "reuters-world"))
    )[0]!;
    expect(reuters.enabled).toBe(false);
    expect((reuters.configJson as { safetyDisable?: boolean }).safetyDisable).toBe(
      true,
    );

    const npr = (
      await db
        .select()
        .from(schema.sourceFeeds)
        .where(eq(schema.sourceFeeds.sourceId, "npr-news"))
    )[0]!;
    expect(npr.enabled).toBe(false);
    expect((npr.configJson as { userDisabled?: boolean }).userDisabled).toBe(true);

    const afterFirst = (await db.select().from(schema.sourceFeeds)).length;
    expect(afterFirst).toBe(beforeCount + first.inserted);

    // Idempotent second sync — no truncate, no extra inserts.
    const second = await syncRegistryToSourceFeeds(db);
    expect(second.inserted).toBe(0);
    const afterSecond = (await db.select().from(schema.sourceFeeds)).length;
    expect(afterSecond).toBe(afterFirst);

    const enabled = (await db.select().from(schema.sourceFeeds)).filter(
      (f) => f.enabled,
    );
    expect(enabled.every((f) => f.sourceId !== "reuters-world")).toBe(true);
    expect(enabled.length).toBeGreaterThan(1);
  });
});
