#!/usr/bin/env node
/**
 * Read-only export of a persisted edition + the full pre-selection corpus
 * (all story clusters / articles) for offline Horizon replay and Briefing Lab.
 * Never triggers paid APIs.
 *
 * Usage:
 *   pnpm --filter @signal/db edition:export -- --out ./edition-v7.json
 *   pnpm --filter @signal/db edition:export -- --version 7 --out ./edition-v7.json
 *
 * Limitation: when no founder edition dump is mounted in this environment,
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

function compactSnippet(text: string, max = 280): string {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  return `${t.slice(0, max - 1).trimEnd()}…`;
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

  const publishedClusterIds = [
    ...new Set(items.map((i) => i.clusterId).filter(Boolean) as string[]),
  ];

  // Full pre-selection corpus — not limited to published edition items.
  const allClusters = await db.select().from(schema.storyClusters);
  const allLinks = await db.select().from(schema.clusterArticles);
  const allArticles = await db.select().from(schema.rawArticles);
  const articleById = new Map(allArticles.map((a) => [a.id, a]));

  const sourceCountByCluster = new Map<string, number>();
  const publishersByCluster = new Map<string, string[]>();
  const representativeByCluster = new Map<
    string,
    { title: string; snippet: string; url: string; publisher: string }
  >();
  const articlesByCluster = new Map<
    string,
    Array<{
      id: string;
      title: string;
      snippet: string;
      url: string;
      publisher: string;
      publishedAt: string | null;
    }>
  >();

  for (const l of allLinks) {
    sourceCountByCluster.set(
      l.clusterId,
      (sourceCountByCluster.get(l.clusterId) ?? 0) + 1,
    );
    const article = articleById.get(l.articleId);
    if (!article) continue;
    if (article.publisher) {
      const pubs = publishersByCluster.get(l.clusterId) ?? [];
      if (!pubs.includes(article.publisher)) pubs.push(article.publisher);
      publishersByCluster.set(l.clusterId, pubs);
    }
    const row = {
      id: article.id,
      title: article.title,
      snippet: compactSnippet(article.snippet ?? ""),
      url: article.url,
      publisher: article.publisher,
      publishedAt: article.publishedAt?.toISOString?.() ?? null,
    };
    const list = articlesByCluster.get(l.clusterId) ?? [];
    list.push(row);
    articlesByCluster.set(l.clusterId, list);
    if (l.isRepresentative || !representativeByCluster.has(l.clusterId)) {
      representativeByCluster.set(l.clusterId, {
        title: article.title,
        snippet: compactSnippet(article.snippet ?? ""),
        url: article.url,
        publisher: article.publisher,
      });
    }
  }

  const narrativeEvents = await db.select().from(schema.narrativeEvents);
  const previouslyReported = new Set<string>();
  const materialUpdate = new Set<string>();
  for (const ev of narrativeEvents) {
    if (!ev.clusterId) continue;
    if (ev.kind === "previously_reported") previouslyReported.add(ev.clusterId);
    if (ev.kind === "material_update") materialUpdate.add(ev.clusterId);
  }

  const publishedAnalyses = publishedClusterIds.length
    ? await db
        .select()
        .from(schema.storyAnalyses)
        .where(inArray(schema.storyAnalyses.clusterId, publishedClusterIds))
    : [];
  // Also pull analyses for any corpus cluster that has one (Lab may reuse).
  const allAnalyses =
    allClusters.length > 0
      ? await db.select().from(schema.storyAnalyses)
      : [];
  const analysisByCluster = Object.fromEntries(
    allAnalyses.map((a) => [a.clusterId, a.analysisJson]),
  );

  const editionPackets = await db
    .select()
    .from(schema.evidencePackets)
    .where(eq(schema.evidencePackets.editionId, edition.id));
  // Include packets tied to corpus clusters even if editionId differs/null.
  const allPackets = await db.select().from(schema.evidencePackets);
  const packetByKey = new Map<string, (typeof allPackets)[number]>();
  for (const p of [...editionPackets, ...allPackets]) {
    const key = p.packetId || p.id;
    if (!packetByKey.has(key)) packetByKey.set(key, p);
  }
  const packets = [...packetByKey.values()];

  const trends = await db
    .select()
    .from(schema.horizonTrends)
    .where(eq(schema.horizonTrends.userId, edition.userId));

  const briefingIds = items
    .filter((i) => i.experience === "briefing" && i.clusterId)
    .map((i) => i.clusterId as string);

  const publishedIdSet = new Set(publishedClusterIds);

  function clusterRow(c: (typeof allClusters)[number]) {
    const rep = representativeByCluster.get(c.id);
    const analysis = analysisByCluster[c.id] as
      | { whatHappened?: string }
      | undefined;
    return {
      id: c.id,
      title: c.canonicalTitle,
      topics: (c.primaryTopics as string[]) ?? [],
      globalImportance: c.globalImportance,
      discoveryScore: c.discoveryScore,
      summary:
        analysis?.whatHappened ??
        rep?.snippet ??
        "",
      sourceCount: sourceCountByCluster.get(c.id) ?? 1,
      publishers: publishersByCluster.get(c.id) ?? [],
      previouslyReported: previouslyReported.has(c.id),
      materialUpdate: materialUpdate.has(c.id),
      representative: rep ?? null,
      inPublishedEdition: publishedIdSet.has(c.id),
    };
  }

  // Backward-compatible edition-scoped stories (Horizon replay).
  const publishedClusters = allClusters.filter((c) => publishedIdSet.has(c.id));
  const stories = publishedClusters.map(clusterRow);

  // Full pre-selection corpus for Briefing Lab candidate cards.
  const corpusClusters = allClusters.map(clusterRow);

  const exportedAt = new Date().toISOString();
  const dump = {
    _meta: {
      label: "edition-export",
      readOnly: true,
      noPaidCalls: true,
      synthetic: Boolean(edition.isFixture),
      corpusScope: "full_preselection" as const,
      /**
       * corpus.* is the live DB at export time — not a frozen same-day snapshot
       * of only what existed when the edition was built. Later articles/analyses/
       * packets may be included. stories/clusters remain edition-scoped.
       */
      corpusKind: edition.isFixture
        ? ("synthetic" as const)
        : ("live_db_at_export" as const),
      mayIncludePostEditionMaterial: true,
      faithfulSameDayReplay: false,
      editionCutoffAt: edition.editionDate,
      corpusClusterCount: corpusClusters.length,
      publishedClusterCount: publishedClusters.length,
      limitation: edition.isFixture
        ? "Fixture/synthetic edition — not a live founder edition dump."
        : "Read-only export of persisted edition + live DB corpus at export time. Not a faithful same-day replay of the edition's original candidate pool.",
      exportedAt,
      note: "Offline evaluation artifact. Horizon: edition:replay-horizon. Briefing Lab: briefing:lab. Edition snapshot = stories/briefingIds; corpus.* = current DB clusters (may post-date the edition).",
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
    clusters: publishedClusters.map((c) => ({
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
    corpus: {
      clusterCount: corpusClusters.length,
      articleCount: allArticles.length,
      clusters: corpusClusters,
      articlesByCluster: Object.fromEntries(
        [...articlesByCluster.entries()].map(([id, rows]) => [
          id,
          rows.slice(0, 4),
        ]),
      ),
    },
    analyses: analysisByCluster,
    // Prefer published analyses when present for edition-scoped consumers.
    publishedAnalyses: Object.fromEntries(
      publishedAnalyses.map((a) => [a.clusterId, a.analysisJson]),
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
      firstSeenAt: t.firstSeenAt,
      lastSeenAt: t.lastSeenAt,
    })),
  };

  writeFileSync(outPath, JSON.stringify(dump, null, 2));
  console.log(
    `Exported edition ${edition.editionDate} v${edition.version} → ${outPath} (corpus ${corpusClusters.length} clusters / published ${publishedClusters.length}; read-only; no paid calls).`,
  );
  await closeDb();
}

main().catch(async (err) => {
  console.error(err);
  await closeDb().catch(() => undefined);
  process.exitCode = 1;
});
