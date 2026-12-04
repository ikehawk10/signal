#!/usr/bin/env node
/**
 * Read-only export of a persisted edition + evidence packets for offline
 * Horizon / synthesis evaluation — never triggers paid APIs.
 *
 * Usage:
 *   pnpm --filter @signal/db edition:export -- --out ./edition-v7.json
 *   pnpm --filter @signal/db edition:export -- --version 7 --out ./edition-v7.json
 *
 * Limitation: when no founder edition-v7 dump is mounted in this environment,
 * callers should mark fixtures synthetic via isFixture / _meta.synthetic.
 */
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { desc, eq, inArray } from "drizzle-orm";
import { PreferencesSchema } from "@signal/domain";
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

  const [user] = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.id, edition.userId))
    .limit(1);
  const prefs = PreferencesSchema.parse(user?.settingsJson ?? {});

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

  const links = clusterIds.length
    ? await db
        .select()
        .from(schema.clusterArticles)
        .where(inArray(schema.clusterArticles.clusterId, clusterIds))
    : [];
  const articleIds = [...new Set(links.map((l) => l.articleId))];
  const articles = articleIds.length
    ? await db
        .select()
        .from(schema.rawArticles)
        .where(inArray(schema.rawArticles.id, articleIds))
    : [];
  const articleById = new Map(articles.map((a) => [a.id, a]));

  const sourceCountByCluster = new Map<string, number>();
  const publishersByCluster = new Map<string, string[]>();
  for (const l of links) {
    sourceCountByCluster.set(
      l.clusterId,
      (sourceCountByCluster.get(l.clusterId) ?? 0) + 1,
    );
    const article = articleById.get(l.articleId);
    if (!article?.publisher) continue;
    const pubs = publishersByCluster.get(l.clusterId) ?? [];
    if (!pubs.includes(article.publisher)) pubs.push(article.publisher);
    publishersByCluster.set(l.clusterId, pubs);
  }

  const narrativeEvents = await db.select().from(schema.narrativeEvents);
  const previouslyReported = new Set<string>();
  const materialUpdate = new Set<string>();
  for (const ev of narrativeEvents) {
    if (!ev.clusterId) continue;
    if (ev.kind === "previously_reported") previouslyReported.add(ev.clusterId);
    if (ev.kind === "material_update") materialUpdate.add(ev.clusterId);
  }

  const analysisByCluster = Object.fromEntries(
    analyses.map((a) => [a.clusterId, a.analysisJson]),
  );

  const packets = await db
    .select()
    .from(schema.evidencePackets)
    .where(eq(schema.evidencePackets.editionId, edition.id));

  const trends = await db
    .select()
    .from(schema.horizonTrends)
    .where(eq(schema.horizonTrends.userId, edition.userId));

  const briefingIds = items
    .filter((i) => i.experience === "briefing" && i.clusterId)
    .map((i) => i.clusterId as string);

  const stories = clusters.map((c) => {
    const analysis = analysisByCluster[c.id] as
      | { whatHappened?: string }
      | undefined;
    return {
      id: c.id,
      title: c.canonicalTitle,
      topics: (c.primaryTopics as string[]) ?? [],
      globalImportance: c.globalImportance,
      discoveryScore: c.discoveryScore,
      summary: analysis?.whatHappened ?? "",
      sourceCount: sourceCountByCluster.get(c.id) ?? 1,
      publishers: publishersByCluster.get(c.id) ?? [],
      previouslyReported: previouslyReported.has(c.id),
      materialUpdate: materialUpdate.has(c.id),
    };
  });

  const dump = {
    _meta: {
      label: "edition-export",
      readOnly: true,
      noPaidCalls: true,
      synthetic: Boolean(edition.isFixture),
      limitation: edition.isFixture
        ? "Fixture/synthetic edition — not a live founder edition-v7 dump."
        : "Read-only export of persisted edition state for unpaid Horizon replay.",
      exportedAt: new Date().toISOString(),
      note: "Offline evaluation artifact. Replay with edition:replay-horizon — does not spend search/inference budget. Includes prefs + Horizon selection fields (sourceCount, previouslyReported, materialUpdate).",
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
    prefs,
    briefingIds,
    items: items.map((i) => ({
      id: i.id,
      experience: i.experience,
      rank: i.rank,
      clusterId: i.clusterId,
    })),
    stories,
    clusters: clusters.map((c) => ({
      id: c.id,
      canonicalTitle: c.canonicalTitle,
      primaryTopics: c.primaryTopics,
      globalImportance: c.globalImportance,
      discoveryScore: c.discoveryScore,
      sourceCount: sourceCountByCluster.get(c.id) ?? 1,
      publishers: publishersByCluster.get(c.id) ?? [],
      previouslyReported: previouslyReported.has(c.id),
      materialUpdate: materialUpdate.has(c.id),
    })),
    analyses: analysisByCluster,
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
      firstSeenAt: t.firstSeenAt,
      lastSeenAt: t.lastSeenAt,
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
