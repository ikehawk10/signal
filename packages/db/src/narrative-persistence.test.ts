import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { and, eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import {
  PreferencesSchema,
  applyFeedback,
  buildNarrativeKnowledge,
  classifyNarrativeChange,
  makeNarrativeDurableKey,
  notificationDedupeKey,
  shouldNotifyMaterialUpdate,
} from "@signal/domain";
import { applyMigrations } from "./migrate.js";
import * as schema from "./schema.js";

/**
 * DB regression: conversations, follows, and notifications survive two
 * consecutive cluster-graph rebuilds (detach cluster FKs, rotate cluster
 * rows) without duplicate alerts or lost chat/follow data.
 *
 * Uses an isolated in-memory PGlite — never touches the founder database.
 */
describe("narrative persistence across edition rebuilds", () => {
  let client: PGlite | null = null;

  afterEach(async () => {
    if (client) {
      await client.close();
      client = null;
    }
  });

  async function openDb() {
    client = new PGlite();
    await client.waitReady;
    await applyMigrations(client);
    return drizzle(client, { schema });
  }

  async function simulateRebuild(db: ReturnType<typeof drizzle>) {
    // Mirror worker rebuildClusters detach semantics (preserve chats).
    const events = await db.select().from(schema.narrativeEvents);
    for (const e of events) {
      if (e.clusterId) {
        await db
          .update(schema.narrativeEvents)
          .set({ clusterId: null })
          .where(eq(schema.narrativeEvents.id, e.id));
      }
    }
    const chats = await db.select().from(schema.storyChats);
    for (const c of chats) {
      if (c.clusterId) {
        await db
          .update(schema.storyChats)
          .set({ clusterId: null, updatedAt: new Date() })
          .where(eq(schema.storyChats.id, c.id));
      }
    }
    await db.delete(schema.clusterArticles);
    await db.delete(schema.storyAnalyses);
    await db.delete(schema.storyClusters);
  }

  it("keeps chat, follow, and single notification across two rebuilds", async () => {
    const db = await openDb();

    const [user] = await db
      .insert(schema.users)
      .values({
        email: "rebuild-test@localhost",
        name: "Rebuild Tester",
        settingsJson: {},
      })
      .returning();

    const durableKey = makeNarrativeDurableKey("Border conflict diplomacy", [
      "security",
      "world",
    ]);
    const [narrative] = await db
      .insert(schema.narratives)
      .values({
        userId: user!.id,
        title: "Border conflict diplomacy",
        description: "Track escalation and mediation.",
        topics: ["security", "world"],
        durableKey,
        identityKind: "developing_narrative",
        currentState: "Talks ongoing",
      })
      .returning();

    let prefs = PreferencesSchema.parse({
      categories: [{ category: "security", weight: 1 }],
      briefingLength: 8,
      followedNarrativeIds: [],
      notifications: { inAppMeaningfulUpdates: true, quietRepetitiveCoverage: true },
    });
    prefs = applyFeedback(prefs, {
      kind: "follow_development",
      title: narrative!.title,
      topics: ["security", "world"],
      narrativeId: narrative!.id,
    }).prefs;
    expect(prefs.followedNarrativeIds).toEqual([narrative!.id]);
    await db
      .update(schema.users)
      .set({ settingsJson: prefs })
      .where(eq(schema.users.id, user!.id));

    const stableKey = "stable-border-persist-1";
    const [cluster1] = await db
      .insert(schema.storyClusters)
      .values({
        canonicalTitle:
          "Border conflict ceasefire talks collapse after overnight strikes killed dozens",
        fingerprint: "fp-1",
        stableKey,
        primaryTopics: ["security"],
        globalImportance: 0.94,
        narrativeId: narrative!.id,
      })
      .returning();

    const [chat] = await db
      .insert(schema.storyChats)
      .values({
        userId: user!.id,
        clusterId: cluster1!.id,
        narrativeId: narrative!.id,
        stableStoryKey: stableKey,
      })
      .returning();
    await db.insert(schema.chatMessages).values([
      {
        chatId: chat!.id,
        role: "user",
        text: "What is verified about the strikes?",
      },
      {
        chatId: chat!.id,
        role: "assistant",
        text: "Only sourced claims from the cluster analysis.",
      },
    ]);

    // Material update + notification (edition 1).
    const decision1 = classifyNarrativeChange(
      buildNarrativeKnowledge(narrative!.id, []),
      {
        clusterId: cluster1!.id,
        title: cluster1!.canonicalTitle,
        topics: ["security"],
        summary: "Unprecedented strikes; talks suspended.",
        body: "Escalation after attack with casualties.",
        stableKey,
        globalImportance: 0.94,
      },
    );
    expect(decision1.kind).toBe("material_update");
    await db.insert(schema.narrativeEvents).values({
      narrativeId: narrative!.id,
      clusterId: cluster1!.id,
      kind: decision1.kind,
      changeKind: decision1.changeKind,
      summary: decision1.summary,
      whyItMatters: decision1.whyItMatters,
      dedupeKey: decision1.dedupeKey,
    });
    const dedupe = notificationDedupeKey(narrative!.id, decision1.dedupeKey);
    await db.insert(schema.notifications).values({
      userId: user!.id,
      kind: "meaningful_update",
      title: `Update on “${narrative!.title}”`,
      body: cluster1!.canonicalTitle,
      narrativeId: narrative!.id,
      dedupeKey: dedupe,
    });

    // --- Rebuild #1 ---
    await simulateRebuild(db);
    const [cluster2] = await db
      .insert(schema.storyClusters)
      .values({
        canonicalTitle: cluster1!.canonicalTitle,
        fingerprint: "fp-2",
        stableKey,
        primaryTopics: ["security"],
        globalImportance: 0.94,
        narrativeId: narrative!.id,
      })
      .returning();
    await db
      .update(schema.storyChats)
      .set({ clusterId: cluster2!.id, updatedAt: new Date() })
      .where(eq(schema.storyChats.stableStoryKey, stableKey));

    const msgsAfter1 = await db
      .select()
      .from(schema.chatMessages)
      .where(eq(schema.chatMessages.chatId, chat!.id));
    expect(msgsAfter1).toHaveLength(2);

    const prefsAfter1 = PreferencesSchema.parse(
      (await db.select().from(schema.users).where(eq(schema.users.id, user!.id)))[0]
        ?.settingsJson ?? {},
    );
    expect(prefsAfter1.followedNarrativeIds).toEqual([narrative!.id]);

    const priorEvents = await db
      .select()
      .from(schema.narrativeEvents)
      .where(eq(schema.narrativeEvents.narrativeId, narrative!.id));
    const priorNotes = await db
      .select()
      .from(schema.notifications)
      .where(eq(schema.notifications.userId, user!.id));
    const seen = new Set(priorNotes.map((n) => n.dedupeKey).filter(Boolean));

    const decision2 = classifyNarrativeChange(
      buildNarrativeKnowledge(
        narrative!.id,
        priorEvents.map((e) => ({
          clusterId: e.clusterId,
          kind: e.kind,
          summary: e.summary,
          dedupeKey: e.dedupeKey,
          changeKind: e.changeKind,
          isAiSpeculation: e.isAiSpeculation,
        })),
      ),
      {
        clusterId: cluster2!.id,
        title: cluster2!.canonicalTitle,
        topics: ["security"],
        summary: "Unprecedented strikes; talks suspended.",
        body: "Escalation after attack with casualties.",
        stableKey,
        globalImportance: 0.94,
      },
      { quietRepetitive: true },
    );
    expect(decision2.skipPersist).toBe(true);
    expect(
      shouldNotifyMaterialUpdate({
        decision: decision2,
        dedupeKey: notificationDedupeKey(narrative!.id, decision2.dedupeKey),
        existingNotificationDedupeKeys: seen,
      }),
    ).toBe(false);

    // --- Rebuild #2 ---
    await simulateRebuild(db);
    const [cluster3] = await db
      .insert(schema.storyClusters)
      .values({
        canonicalTitle: cluster1!.canonicalTitle,
        fingerprint: "fp-3",
        stableKey,
        primaryTopics: ["security"],
        globalImportance: 0.94,
        narrativeId: narrative!.id,
      })
      .returning();
    await db
      .update(schema.storyChats)
      .set({ clusterId: cluster3!.id, updatedAt: new Date() })
      .where(
        and(
          eq(schema.storyChats.userId, user!.id),
          eq(schema.storyChats.narrativeId, narrative!.id),
        ),
      );

    const chatsFinal = await db
      .select()
      .from(schema.storyChats)
      .where(eq(schema.storyChats.userId, user!.id));
    expect(chatsFinal).toHaveLength(1);
    expect(chatsFinal[0]?.narrativeId).toBe(narrative!.id);
    expect(chatsFinal[0]?.stableStoryKey).toBe(stableKey);
    expect(chatsFinal[0]?.clusterId).toBe(cluster3!.id);

    const msgsFinal = await db
      .select()
      .from(schema.chatMessages)
      .where(eq(schema.chatMessages.chatId, chat!.id));
    expect(msgsFinal).toHaveLength(2);
    expect(msgsFinal.map((m) => m.text).join(" ")).toContain("verified");

    const notesFinal = await db
      .select()
      .from(schema.notifications)
      .where(eq(schema.notifications.userId, user!.id));
    expect(notesFinal).toHaveLength(1);
    expect(notesFinal[0]?.dedupeKey).toBe(dedupe);

    const prefsFinal = PreferencesSchema.parse(
      (await db.select().from(schema.users).where(eq(schema.users.id, user!.id)))[0]
        ?.settingsJson ?? {},
    );
    expect(prefsFinal.followedNarrativeIds).toEqual([narrative!.id]);

    const narrativesFinal = await db
      .select()
      .from(schema.narratives)
      .where(eq(schema.narratives.userId, user!.id));
    expect(narrativesFinal[0]?.durableKey).toBe(durableKey);
  });
});
