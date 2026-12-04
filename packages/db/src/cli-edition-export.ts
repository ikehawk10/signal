#!/usr/bin/env node
/**
 * Read-only export of a persisted edition + evidence packets for offline
 * Horizon / synthesis evaluation — never triggers paid APIs.
 *
 * Usage:
 *   pnpm --filter @signal/db edition:export -- --out ./edition-v7.json
 *   pnpm --filter @signal/db edition:export -- --version 7 --out ./edition-v7.json
 */
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { desc, eq, inArray } from "drizzle-orm";
import { closeDb, getDb, schema } from "./index.js";

function argValue(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx < 0) return undefined;
  return process.argv[idx + 1];
}

async function main() {
  const outPath = resolve(argValue("--out") ?? "edition-export.json");
  const versionRaw = argValue("--version");
  const version = versionRaw ? Number(versionRaw) : undefined;

  const db = await getDb();
  const editions = await db
    .select()
    .from(schema.editions)
    .orderBy(desc(schema.editions.editionDate), desc(schema.editions.version))
    .limit(20);

  const edition =
    version != null && Number.isFinite(version)
      ? editions.find((e) => e.version === version)
      : editions[0];

  if (!edition) {
    console.error("No edition found to export.");
    process.exitCode = 1;
    await closeDb();
    return;
  }

  const items = await db
    .select()
    .from(schema.editionItems)
    .where(eq(schema.editionItems.editionId, edition.id));

  const clusterIds = [
    ...new Set(items.map((i) => i.clusterId).filter(Boolean) as string[]),
  ];
  const clusters = clusterIds.length
    ? await db
        .select()
        .from(schema.storyClusters)
        .where(inArray(schema.storyClusters.id, clusterIds))
    : [];

  const analyses = clusterIds.length
    ? await db
        .select()
        .from(schema.storyAnalyses)
        .where(inArray(schema.storyAnalyses.clusterId, clusterIds))
    : [];

  const packets = await db
    .select()
    .from(schema.evidencePackets)
    .where(eq(schema.evidencePackets.editionId, edition.id));

  const trends = await db
    .select()
    .from(schema.horizonTrends)
    .where(eq(schema.horizonTrends.userId, edition.userId));

  const dump = {
    _meta: {
      label: "edition-export",
      readOnly: true,
      noPaidCalls: true,
      exportedAt: new Date().toISOString(),
      note: "Offline evaluation artifact. Replay with edition:replay-horizon — does not spend search/inference budget.",
    },
    edition: {
      id: edition.id,
      editionDate: edition.editionDate,
      version: edition.version,
      modelInfo: edition.modelInfo,
      isFixture: edition.isFixture,
      metricsJson: edition.metricsJson,
      warningsJson: edition.warningsJson,
    },
    items: items.map((i) => ({
      id: i.id,
      experience: i.experience,
      rank: i.rank,
      clusterId: i.clusterId,
    })),
    clusters: clusters.map((c) => ({
      id: c.id,
      canonicalTitle: c.canonicalTitle,
      primaryTopics: c.primaryTopics,
      globalImportance: c.globalImportance,
      discoveryScore: c.discoveryScore,
    })),
    analyses: Object.fromEntries(
      analyses.map((a) => [a.clusterId, a.analysisJson]),
    ),
    evidencePackets: packets.map((p) => ({
      id: p.id,
      packetId: p.packetId,
      eventId: p.eventId,
      clusterId: p.clusterId,
      editionId: p.editionId,
      packetJson: p.packetJson,
      sufficiency: p.sufficiency,
      coverageLabel: p.coverageLabel,
    })),
    horizonTrends: trends.map((t) => ({
      stableKey: t.stableKey,
      title: t.title,
      status: t.status,
      entryJson: t.entryJson,
      topicsJson: t.topicsJson,
    })),
  };

  writeFileSync(outPath, JSON.stringify(dump, null, 2));
  console.log(
    `Exported edition ${edition.editionDate} v${edition.version} → ${outPath} (read-only; no paid calls).`,
  );
  await closeDb();
}

main().catch(async (err) => {
  console.error(err);
  await closeDb().catch(() => undefined);
  process.exitCode = 1;
});
