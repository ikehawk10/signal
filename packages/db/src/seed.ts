import { eq } from "drizzle-orm";
import { PreferencesSchema } from "@signal/domain";
import { SOURCE_REGISTRY } from "@signal/news";
import { closeDb, getDb, schema } from "./client.js";
import { syncRegistryToSourceFeeds } from "./registry-sync.js";
import fixtureArticles from "./fixtures/articles.json" with { type: "json" };

async function main() {
  const db = await getDb();
  const email = process.env.SIGNAL_USER_EMAIL ?? "owner@localhost";
  const name = process.env.SIGNAL_USER_NAME ?? "Isaac";

  const prefs = PreferencesSchema.parse({
    categories: [
      { category: "technology", weight: 0.9 },
      { category: "world", weight: 0.8 },
      { category: "business", weight: 0.7 },
      { category: "climate", weight: 0.6 },
      { category: "health", weight: 0.5 },
      { category: "science", weight: 0.5 },
    ],
    briefingLength: 8,
    depth: "standard",
    notifications: { inAppMeaningfulUpdates: true, preparePushLater: false },
    timezone: "America/Chicago",
  });

  const existing = await db.select().from(schema.users).where(eq(schema.users.email, email));
  let userId = existing[0]?.id;
  if (!userId) {
    const inserted = await db
      .insert(schema.users)
      .values({ email, name, settingsJson: prefs })
      .returning();
    userId = inserted[0]!.id;
  } else {
    await db
      .update(schema.users)
      .set({ name, settingsJson: prefs })
      .where(eq(schema.users.id, userId));
  }

  const feedExisting = await db.select().from(schema.sourceFeeds);
  if (feedExisting.length === 0) {
    await db.insert(schema.sourceFeeds).values(
      SOURCE_REGISTRY.map((entry) => ({
        kind: entry.kind === "gdelt" ? "api" : entry.kind,
        name: entry.name,
        configJson: {
          ...(entry.url
            ? { url: entry.url, registryId: entry.id }
            : { path: "fixtures/articles.json", registryId: entry.id }),
          ...(entry.kind === "gdelt" ? { discoveryOnly: true } : {}),
          ...(entry.retrievalPermission === "prohibited"
            ? {
                safetyDisable: true,
                safetyReason: entry.disabledReason,
              }
            : {}),
        },
        enabled: entry.enabledByDefault,
        licenseNotes: entry.licenseNotes,
        topicsJson: entry.topics,
        coverageMode: entry.coverageMode,
        scheduleMinutes: entry.scheduleMinutes,
        healthJson: {},
        sourceId: entry.id,
        retrievalPermission: entry.retrievalPermission ?? "unknown",
        aiProcessingPermission: entry.aiProcessingPermission ?? "unknown",
        retentionPolicy: entry.retentionPolicy ?? "unknown",
      })),
    );
  } else {
    // Populated founder DBs: additive sync — never truncate; safety-disable Reuters etc.
    const sync = await syncRegistryToSourceFeeds(db);
    console.log(
      `Registry sync: inserted=${sync.inserted} updated=${sync.updated} safetyDisabled=${sync.safetyDisabledIds.length} newlyEnabled=${sync.newlyEnabledRegistryIds.length}`,
    );
  }

  const narratives = await db
    .select()
    .from(schema.narratives)
    .where(eq(schema.narratives.userId, userId));
  if (narratives.length === 0) {
    const [n] = await db
      .insert(schema.narratives)
      .values({
        userId,
        title: "Border conflict diplomacy",
        description: "Track escalation, mediation proposals, and humanitarian access.",
        topics: ["security", "world"],
        durableKey: "nar:border-conflict-diplomacy:security+world",
        identityKind: "developing_narrative",
        currentState:
          "Diplomatic track open; artillery exchanges previously reported.",
        whyItMattersNow:
          "Escalation or ceasefire would change humanitarian access and regional risk.",
        uncertaintiesJson: [
          "Mediator leverage unclear",
          "Casualty figures inconsistently reported",
        ],
      })
      .returning();
    await db.insert(schema.narrativeEvents).values({
      narrativeId: n!.id,
      kind: "previously_reported",
      changeKind: "repetitive_coverage",
      summary:
        "Earlier coverage noted rising artillery exchanges and an initial call for talks.",
      whyItMatters: "Baseline context for followed narrative memory.",
      dedupeKey: "seed:border-baseline",
      evidenceJson: [],
      isAiSpeculation: false,
    });

    const current = PreferencesSchema.parse(
      (await db.select().from(schema.users).where(eq(schema.users.id, userId)))[0]
        ?.settingsJson ?? {},
    );
    current.followedNarrativeIds = [n!.id];
    await db
      .update(schema.users)
      .set({ settingsJson: current })
      .where(eq(schema.users.id, userId));
  }

  console.log(
    `Seeded user ${email} (${userId}). Fixture article count available: ${fixtureArticles.length}. Registry feeds: ${SOURCE_REGISTRY.length}.`,
  );
  await closeDb();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
