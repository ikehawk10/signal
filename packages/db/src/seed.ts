import { eq } from "drizzle-orm";
import { PreferencesSchema } from "@signal/domain";
import { closeDb, getDb, schema } from "./client.js";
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
    await db.insert(schema.sourceFeeds).values([
      {
        kind: "fixture",
        name: "Phase 1 fixture corpus",
        configJson: { path: "fixtures/articles.json" },
        enabled: true,
        licenseNotes:
          "Synthetic fixture headlines/snippets for demo only. Not real news. Clearly labeled in UI.",
      },
      {
        kind: "rss",
        name: "Reuters World RSS",
        configJson: {
          url: "https://www.reutersagency.com/feed/?taxonomy=best-topics&post_type=best",
        },
        enabled: true,
        licenseNotes:
          "RSS metadata for personal non-substitutive use; link out; do not republish full text.",
      },
      {
        kind: "rss",
        name: "NPR News RSS",
        configJson: { url: "https://feeds.npr.org/1001/rss.xml" },
        enabled: true,
        licenseNotes:
          "NPR RSS terms: attribution + link-back; snippets only; no full-text hosting.",
      },
      {
        kind: "rss",
        name: "BBC World RSS",
        configJson: { url: "http://feeds.bbci.co.uk/news/world/rss.xml" },
        enabled: true,
        licenseNotes:
          "BBC RSS for personal use with linking; do not scrape paywalled/full body beyond feed fields.",
      },
      {
        kind: "rss",
        name: "The Guardian World RSS",
        configJson: { url: "https://www.theguardian.com/world/rss" },
        enabled: true,
        licenseNotes:
          "Guardian Open Platform / RSS: use feed fields with attribution; no wholesale republication.",
      },
    ]);
  }

  // Ensure a followed narrative exists for Following experience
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
      })
      .returning();
    await db
      .insert(schema.narrativeEvents)
      .values({
        narrativeId: n!.id,
        kind: "previously_reported",
        summary:
          "Earlier coverage noted rising artillery exchanges and an initial call for talks.",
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

  console.log(`Seeded user ${email} (${userId}). Fixture article count available: ${fixtureArticles.length}`);
  await closeDb();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
