import { describe, expect, it } from "vitest";
import { PreferencesSchema } from "./schemas.js";
import { applyFeedback } from "./feedback.js";
import {
  activeNarratives,
  buildNarrativeKnowledge,
  classifyNarrativeChange,
  makeNarrativeDurableKey,
  matchStoryToNarrative,
  notificationDedupeKey,
  shouldNotifyMaterialUpdate,
  type NarrativeMemoryEvent,
} from "./narrative-memory.js";

/**
 * Regression: two consecutive edition rebuilds must not duplicate alerts
 * or drop follow/memory semantics when cluster ids rotate but stable keys persist.
 */
describe("narrative rebuild survival (domain)", () => {
  const narrative = {
    id: "nar-durable-1",
    title: "Border conflict diplomacy",
    topics: ["security", "world"],
    durableKey: makeNarrativeDurableKey("Border conflict diplomacy", [
      "security",
      "world",
    ]),
  };

  it("survives two rebuilds without duplicate notifications or lost follow", () => {
    let prefs = PreferencesSchema.parse({
      categories: [{ category: "security", weight: 1 }],
      briefingLength: 8,
      followedNarrativeIds: [narrative.id],
      notifications: {
        inAppMeaningfulUpdates: true,
        quietRepetitiveCoverage: true,
      },
    });

    // Explicit follow sticks; unfollow then empty list means follow-none.
    expect(activeNarratives([narrative], prefs.followedNarrativeIds)).toHaveLength(1);
    prefs = applyFeedback(prefs, {
      kind: "unfollow",
      title: narrative.title,
      topics: narrative.topics,
      narrativeId: narrative.id,
    }).prefs;
    expect(prefs.followedNarrativeIds).toEqual([]);
    expect(activeNarratives([narrative], prefs.followedNarrativeIds)).toHaveLength(0);

    prefs = applyFeedback(prefs, {
      kind: "follow_development",
      title: narrative.title,
      topics: narrative.topics,
      narrativeId: narrative.id,
    }).prefs;
    expect(prefs.followedNarrativeIds).toEqual([narrative.id]);

    const events: NarrativeMemoryEvent[] = [];
    const notificationDedupes = new Set<string>();
    const stableKey = "stable-border-v1";

    // Edition rebuild #1 — new cluster id, material escalation.
    const cluster1 = {
      clusterId: "cluster-rebuild-1",
      title:
        "Border conflict ceasefire talks collapse after overnight strikes killed dozens",
      topics: ["security"],
      summary: "Unprecedented strikes hit the border corridor; talks suspended.",
      body: "Escalation after attack with casualties during border conflict diplomacy.",
      stableKey,
      globalImportance: 0.93,
      publisherCount: 2,
    };
    expect(matchStoryToNarrative(narrative, cluster1)).not.toBeNull();
    const d1 = classifyNarrativeChange(buildNarrativeKnowledge(narrative.id, events), cluster1);
    expect(d1.kind).toBe("material_update");
    expect(d1.notify).toBe(true);
    const n1Key = notificationDedupeKey(narrative.id, d1.dedupeKey);
    expect(
      shouldNotifyMaterialUpdate({
        decision: d1,
        dedupeKey: n1Key,
        existingNotificationDedupeKeys: notificationDedupes,
      }),
    ).toBe(true);
    notificationDedupes.add(n1Key);
    events.push({
      clusterId: cluster1.clusterId,
      kind: d1.kind,
      summary: d1.summary,
      changeKind: d1.changeKind,
      dedupeKey: d1.dedupeKey,
      createdAt: "2026-12-02T12:00:00.000Z",
    });

    // Edition rebuild #2 — NEW cluster uuid, SAME stable key + restated coverage.
    const cluster2 = {
      clusterId: "cluster-rebuild-2",
      title:
        "Border conflict ceasefire talks collapse after overnight strikes killed dozens",
      topics: ["security"],
      summary: "Unprecedented strikes hit the border corridor; talks suspended.",
      body: "Escalation after attack with casualties during border conflict diplomacy.",
      stableKey,
      globalImportance: 0.93,
      publisherCount: 3,
    };
    const knowledge2 = buildNarrativeKnowledge(narrative.id, events);
    expect(knowledge2.knownStableKeys.has(stableKey)).toBe(true);
    const d2 = classifyNarrativeChange(knowledge2, cluster2, {
      quietRepetitive: true,
    });
    expect(d2.skipPersist).toBe(true);
    expect(d2.notify).toBe(false);
    const n2Key = notificationDedupeKey(narrative.id, d2.dedupeKey);
    expect(
      shouldNotifyMaterialUpdate({
        decision: d2,
        dedupeKey: n2Key,
        existingNotificationDedupeKeys: notificationDedupes,
      }),
    ).toBe(false);

    // Follow still present after two rebuilds.
    expect(activeNarratives([narrative], prefs.followedNarrativeIds).map((n) => n.id)).toEqual([
      narrative.id,
    ]);
    // Only one notification dedupe key recorded.
    expect(notificationDedupes.size).toBe(1);
  });
});
