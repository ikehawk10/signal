import { eq } from "drizzle-orm";
import {
  planRegistrySourceFeedSync,
  type SourceFeedRowLike,
} from "@signal/news";
import type { SignalDb } from "./client.js";
import * as schema from "./schema.js";

export interface AppliedRegistrySync {
  inserted: number;
  updated: number;
  safetyDisabledIds: string[];
  newlyEnabledRegistryIds: string[];
  skippedUserDisabled: string[];
}

/**
 * Additive, idempotent sync of verified SOURCE_REGISTRY → source_feeds.
 * Preserves userDisabled preferences. Never truncates rows or usage ledgers.
 */
export async function syncRegistryToSourceFeeds(
  db: SignalDb,
): Promise<AppliedRegistrySync> {
  const existing = await db.select().from(schema.sourceFeeds);
  const rows: SourceFeedRowLike[] = existing.map((r) => ({
    id: r.id,
    kind: r.kind,
    name: r.name,
    configJson: r.configJson,
    enabled: r.enabled,
    licenseNotes: r.licenseNotes,
    topicsJson: r.topicsJson,
    coverageMode: r.coverageMode,
    scheduleMinutes: r.scheduleMinutes,
    sourceId: r.sourceId,
    retrievalPermission: r.retrievalPermission,
    aiProcessingPermission: r.aiProcessingPermission,
    retentionPolicy: r.retentionPolicy,
  }));

  const plan = planRegistrySourceFeedSync(rows);

  for (const row of plan.inserts) {
    await db.insert(schema.sourceFeeds).values({
      kind: row.kind,
      name: row.name,
      configJson: row.configJson,
      enabled: row.enabled,
      licenseNotes: row.licenseNotes,
      topicsJson: row.topicsJson,
      coverageMode: row.coverageMode,
      scheduleMinutes: row.scheduleMinutes,
      healthJson: {},
      sourceId: row.sourceId,
      retrievalPermission: row.retrievalPermission,
      aiProcessingPermission: row.aiProcessingPermission,
      retentionPolicy: row.retentionPolicy,
    });
  }

  for (const { id, patch } of plan.updates) {
    await db
      .update(schema.sourceFeeds)
      .set({
        kind: patch.kind,
        name: patch.name,
        configJson: patch.configJson,
        enabled: patch.enabled,
        licenseNotes: patch.licenseNotes,
        topicsJson: patch.topicsJson,
        coverageMode: patch.coverageMode,
        scheduleMinutes: patch.scheduleMinutes,
        sourceId: patch.sourceId,
        retrievalPermission: patch.retrievalPermission,
        aiProcessingPermission: patch.aiProcessingPermission,
        retentionPolicy: patch.retentionPolicy,
      })
      .where(eq(schema.sourceFeeds.id, id));
  }

  return {
    inserted: plan.inserts.length,
    updated: plan.updates.length,
    safetyDisabledIds: plan.safetyDisabledIds,
    newlyEnabledRegistryIds: plan.newlyEnabledRegistryIds,
    skippedUserDisabled: plan.skippedUserDisabled,
  };
}
