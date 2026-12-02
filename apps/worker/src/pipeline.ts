import { and, desc, eq, inArray } from "drizzle-orm";
import {
  closeDb,
  fixtureArticles,
  getDb,
  schema,
  touchDbRefresh,
} from "@signal/db";
import {
  PreferencesSchema,
  clusterArticles,
  contentHash,
  selectBriefing,
  selectDiscovery,
  type Preferences,
} from "@signal/domain";
import { analyzeStory } from "@signal/llm";
import { fetchRssFeed, normalizeFixtureArticle } from "@signal/news";

function todayInTz(tz: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function estimateImportance(title: string, topics: string[]): number {
  const t = title.toLowerCase();
  let score = 0.45;
  if (topics.includes("security") || /war|conflict|missile|attack/.test(t)) score += 0.35;
  if (topics.includes("business") || /bank|inflation|market|trade/.test(t)) score += 0.15;
  if (topics.includes("climate") || /climate|emission/.test(t)) score += 0.1;
  if (topics.includes("health") || /hospital|vaccine|outbreak/.test(t)) score += 0.1;
  if (/local|museum|notebook|restoration/.test(t)) score -= 0.05;
  return Math.max(0.05, Math.min(0.99, score));
}

function estimateDiscovery(title: string, topics: string[]): number {
  const t = title.toLowerCase();
  if (/restoration|manuscript|reef|reflective pavement|community-led/.test(t)) return 0.9;
  if (topics.includes("culture") || topics.includes("science")) return 0.7;
  return 0.35;
}

async function ingestFixtures(
  db: Awaited<ReturnType<typeof getDb>>,
  feedId: string | undefined,
) {
  let inserted = 0;
  for (const raw of fixtureArticles as Array<{
    externalId: string;
    url: string;
    title: string;
    snippet: string;
    publisher: string;
    publishedAt?: string;
    topics?: string[];
    globalImportance?: number;
    discoveryScore?: number;
  }>) {
    const article = normalizeFixtureArticle(raw);
    const existing = await db
      .select()
      .from(schema.rawArticles)
      .where(eq(schema.rawArticles.url, article.url));
    if (existing.length) continue;
    await db.insert(schema.rawArticles).values({
      sourceFeedId: feedId,
      externalId: article.externalId,
      url: article.url,
      title: article.title,
      snippet: article.snippet,
      publisher: article.publisher,
      publishedAt: article.publishedAt ? new Date(article.publishedAt) : null,
      language: "en",
      rawPayloadJson: {
        ...article.rawPayload,
        globalImportance: raw.globalImportance,
        discoveryScore: raw.discoveryScore,
        clusterKey: (raw as { clusterKey?: string }).clusterKey,
      },
      contentHash: article.contentHash,
      topics: article.topics,
      isFixture: true,
    });
    inserted += 1;
  }
  return inserted;
}

async function ingestLiveRss(db: Awaited<ReturnType<typeof getDb>>) {
  const warnings: string[] = [];
  const feeds = await db
    .select()
    .from(schema.sourceFeeds)
    .where(eq(schema.sourceFeeds.kind, "rss"));
  let inserted = 0;
  for (const feed of feeds) {
    if (!feed.enabled) continue;
    const url = (feed.configJson as { url?: string }).url;
    if (!url) continue;
    const result = await fetchRssFeed(url, { publisherHint: feed.name });
    warnings.push(...result.warnings);
    for (const article of result.articles.slice(0, 25)) {
      const existing = await db
        .select()
        .from(schema.rawArticles)
        .where(eq(schema.rawArticles.url, article.url));
      if (existing.length) continue;
      await db.insert(schema.rawArticles).values({
        sourceFeedId: feed.id,
        externalId: article.externalId,
        url: article.url,
        title: article.title,
        snippet: article.snippet,
        publisher: article.publisher,
        publishedAt: article.publishedAt ? new Date(article.publishedAt) : null,
        language: article.language,
        rawPayloadJson: article.rawPayload ?? {},
        contentHash: article.contentHash,
        topics: article.topics,
        isFixture: false,
      });
      inserted += 1;
    }
  }
  return { inserted, warnings };
}

async function rebuildClusters(db: Awaited<ReturnType<typeof getDb>>) {
  const articles = await db
    .select()
    .from(schema.rawArticles)
    .orderBy(desc(schema.rawArticles.publishedAt));

  // Clear prior cluster membership for idempotent rebuild (demo-scale).
  // Order respects FKs: edition items → editions → detach narrative events → analyses → membership → clusters.
  // Detach (null cluster_id) instead of deleting so Following history survives and rebuilds stay idempotent.
  await db.delete(schema.editionItems);
  await db.delete(schema.editions);
  const linkedEvents = await db.select().from(schema.narrativeEvents);
  for (const event of linkedEvents) {
    if (event.clusterId) {
      await db
        .update(schema.narrativeEvents)
        .set({ clusterId: null })
        .where(eq(schema.narrativeEvents.id, event.id));
    }
  }
  await db.delete(schema.clusterArticles);
  await db.delete(schema.storyAnalyses);
  await db.delete(schema.storyClusters);

  // Force-merge fixture articles that share an explicit clusterKey, then
  // similarity-cluster the remainder (and live RSS).
  const keyed = new Map<string, typeof articles>();
  const unkeyed: typeof articles = [];
  for (const a of articles) {
    const key = (a.rawPayloadJson as { clusterKey?: string }).clusterKey;
    if (key) {
      const list = keyed.get(key) ?? [];
      list.push(a);
      keyed.set(key, list);
    } else {
      unkeyed.push(a);
    }
  }

  const clustered = [
    ...[...keyed.values()].map((group) => ({
      representativeId: group[0]!.id,
      articleIds: group.map((g) => g.id),
      scores: Object.fromEntries(group.map((g) => [g.id, 1])),
      canonicalTitle: group[0]!.title,
    })),
    ...clusterArticles(
      unkeyed.map((a) => ({
        id: a.id,
        title: a.title,
        url: a.url,
        publisher: a.publisher,
        publishedAt: a.publishedAt?.toISOString() ?? null,
      })),
    ),
  ];

  const clusterIds: string[] = [];
  for (const c of clustered) {
    const members = articles.filter((a) => c.articleIds.includes(a.id));
    const topics = [
      ...new Set(members.flatMap((m) => (m.topics as string[]) ?? [])),
    ];
    const payloadImportance = members
      .map((m) => (m.rawPayloadJson as { globalImportance?: number }).globalImportance)
      .find((x) => typeof x === "number");
    const payloadDiscovery = members
      .map((m) => (m.rawPayloadJson as { discoveryScore?: number }).discoveryScore)
      .find((x) => typeof x === "number");

    const [row] = await db
      .insert(schema.storyClusters)
      .values({
        canonicalTitle: c.canonicalTitle,
        fingerprint: contentHash([c.canonicalTitle, ...c.articleIds.sort()]),
        primaryTopics: topics,
        globalImportance:
          payloadImportance ?? estimateImportance(c.canonicalTitle, topics),
        discoveryScore:
          payloadDiscovery ?? estimateDiscovery(c.canonicalTitle, topics),
      })
      .returning();

    clusterIds.push(row!.id);
    for (const articleId of c.articleIds) {
      await db.insert(schema.clusterArticles).values({
        clusterId: row!.id,
        articleId,
        similarityScore: c.scores[articleId] ?? 1,
        isRepresentative: articleId === c.representativeId,
      });
    }
  }
  return clusterIds;
}

async function analyzeClusters(
  db: Awaited<ReturnType<typeof getDb>>,
  clusterIds: string[],
  depth: "short" | "standard" = "standard",
) {
  const modelInfos = new Set<string>();
  for (const clusterId of clusterIds) {
    const cluster = (
      await db
        .select()
        .from(schema.storyClusters)
        .where(eq(schema.storyClusters.id, clusterId))
    )[0]!;
    const links = await db
      .select()
      .from(schema.clusterArticles)
      .where(eq(schema.clusterArticles.clusterId, clusterId));
    const articleIds = links.map((l) => l.articleId);
    const articles = articleIds.length
      ? await db
          .select()
          .from(schema.rawArticles)
          .where(inArray(schema.rawArticles.id, articleIds))
      : [];

    const result = await analyzeStory({
      clusterTitle: cluster.canonicalTitle,
      topics: (cluster.primaryTopics as string[]) ?? [],
      depth,
      sources: articles.map((a) => ({
        articleId: a.id,
        url: a.url,
        title: a.title,
        snippet: a.snippet,
        publisher: a.publisher,
      })),
      experienceHints: {
        horizon: true,
        discovery: (cluster.discoveryScore ?? 0) > 0.75,
      },
    });
    modelInfos.add(result.modelInfo);
    await db.insert(schema.storyAnalyses).values({
      clusterId,
      analysisJson: result.analysis,
      modelInfo: result.modelInfo,
    });
  }
  return [...modelInfos];
}

async function buildEdition(
  db: Awaited<ReturnType<typeof getDb>>,
  userId: string,
  prefs: Preferences,
  warnings: string[],
  modelInfo: string,
  isFixture: boolean,
  liveInserted = 0,
) {
  const clusters = await db.select().from(schema.storyClusters);
  const analyses = await db.select().from(schema.storyAnalyses);
  const analysisByCluster = new Map(
    analyses.map((a) => [a.clusterId, a.analysisJson as Record<string, unknown>]),
  );

  const rankable = clusters.map((c) => ({
    id: c.id,
    title: c.canonicalTitle,
    topics: (c.primaryTopics as string[]) ?? [],
    globalImportance: c.globalImportance,
    discoveryScore: c.discoveryScore,
    summary: String(
      (analysisByCluster.get(c.id) as { whatHappened?: string } | undefined)
        ?.whatHappened ?? "",
    ),
  }));

  const briefing = selectBriefing(rankable, prefs);
  const discovery = selectDiscovery(rankable, prefs, 2);
  const horizon = [...rankable]
    .sort((a, b) => b.globalImportance - a.globalImportance)
    .slice(0, 6);

  const editionDate = todayInTz(prefs.timezone);
  const existing = await db
    .select()
    .from(schema.editions)
    .where(
      and(
        eq(schema.editions.userId, userId),
        eq(schema.editions.editionDate, editionDate),
      ),
    );
  for (const e of existing) {
    await db.delete(schema.editionItems).where(eq(schema.editionItems.editionId, e.id));
    await db.delete(schema.editions).where(eq(schema.editions.id, e.id));
  }

  const [edition] = await db
    .insert(schema.editions)
    .values({
      userId,
      editionDate,
      status: "ready",
      modelInfo,
      warningsJson: warnings,
      isFixture,
    })
    .returning();

  const insertItems = async (
    experience: string,
    items: Array<{ id: string; relevance?: number }>,
  ) => {
    let rank = 1;
    for (const item of items) {
      const analysis = analysisByCluster.get(item.id);
      if (!analysis) continue;
      await db.insert(schema.editionItems).values({
        editionId: edition!.id,
        clusterId: item.id,
        experience,
        rank: rank++,
        relevanceScore: item.relevance ?? 0,
        analysisJson: analysis,
      });
    }
  };

  await insertItems(
    "briefing",
    briefing.map((b) => ({ id: b.id, relevance: b.relevance })),
  );
  await insertItems(
    "horizon",
    horizon.map((h) => ({ id: h.id, relevance: h.globalImportance })),
  );
  await insertItems(
    "discovery",
    discovery.map((d) => ({ id: d.id, relevance: d.discoveryScore ?? 0 })),
  );

  // Following: attach matching clusters to narratives
  const narratives = await db
    .select()
    .from(schema.narratives)
    .where(eq(schema.narratives.userId, userId));

  // Clear prior in-app notifications for a clean rebuild signal
  await db.delete(schema.notifications).where(eq(schema.notifications.userId, userId));

  for (const narrative of narratives) {
    const topics = (narrative.topics as string[]).map((t) => t.toLowerCase());
    const titleTokens = narrative.title
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((t) => t.length > 3);
    const matches = clusters.filter((c) => {
      const ct = ((c.primaryTopics as string[]) ?? []).map((t) => t.toLowerCase());
      const hay = c.canonicalTitle.toLowerCase();
      const topicHit = topics.some((t) => ct.includes(t));
      const titleHit = titleTokens.some((t) => hay.includes(t));
      // Require a title-token hit so broad topics like "world" don't attach unrelated clusters.
      return titleHit && (topicHit || /border|conflict|security council|diplomacy/.test(hay));
    });
    for (const match of matches.slice(0, 3)) {
      const analysis = analysisByCluster.get(match.id);
      if (!analysis) continue;
      await db.insert(schema.editionItems).values({
        editionId: edition!.id,
        clusterId: match.id,
        experience: "following",
        rank: 1,
        relevanceScore: match.globalImportance,
        analysisJson: analysis,
      });

      const prior = await db
        .select()
        .from(schema.narrativeEvents)
        .where(eq(schema.narrativeEvents.narrativeId, narrative.id));
      const alreadyLinked = prior.some(
        (p) =>
          p.summary.includes(match.canonicalTitle) ||
          (p.clusterId != null && p.clusterId === match.id),
      );
      // Idempotent rebuilds stay "previously reported". Material updates only when
      // live ingest actually added articles and this title is newly linked.
      const kind =
        !isFixture && liveInserted > 0 && !alreadyLinked
          ? "material_update"
          : "previously_reported";
      if (alreadyLinked && kind === "previously_reported") {
        // Skip duplicate history rows on rebuild.
        continue;
      }
      await db.insert(schema.narrativeEvents).values({
        narrativeId: narrative.id,
        clusterId: match.id,
        kind,
        summary:
          kind === "material_update"
            ? `Material update: ${match.canonicalTitle}`
            : `Previously reported context linked: ${match.canonicalTitle}`,
      });
      if (kind === "material_update") {
        await db
          .update(schema.narratives)
          .set({ lastMaterialUpdateAt: new Date() })
          .where(eq(schema.narratives.id, narrative.id));
        if (prefs.notifications.inAppMeaningfulUpdates) {
          await db.insert(schema.notifications).values({
            userId,
            kind: "meaningful_update",
            title: `Update on “${narrative.title}”`,
            body: match.canonicalTitle,
            metaJson: { narrativeId: narrative.id, clusterId: match.id },
          });
        }
      }
    }
  }

  return edition!;
}

async function main() {
  const fixtureOnly =
    process.argv.includes("--fixture") ||
    process.env.SIGNAL_DATA_MODE === "fixture";
  const allowLive =
    !fixtureOnly &&
    process.env.SIGNAL_ALLOW_LIVE_RSS !== "false" &&
    process.env.SIGNAL_DATA_MODE !== "fixture";

  const db = await getDb();
  const users = await db.select().from(schema.users);
  if (!users.length) {
    throw new Error("No user found. Run pnpm db:seed first.");
  }
  const user = users[0]!;
  const prefs = PreferencesSchema.parse(user.settingsJson ?? {});

  const feeds = await db.select().from(schema.sourceFeeds);
  const fixtureFeed = feeds.find((f) => f.kind === "fixture");

  const warnings: string[] = [];
  const fixtureInserted = await ingestFixtures(db, fixtureFeed?.id);
  console.log(`Ingested ${fixtureInserted} fixture articles.`);

  let liveInserted = 0;
  if (allowLive) {
    const live = await ingestLiveRss(db);
    liveInserted = live.inserted;
    warnings.push(...live.warnings);
    console.log(`Ingested ${liveInserted} live RSS articles.`);
  } else {
    warnings.push("Live RSS skipped (fixture mode).");
  }

  const clusterIds = await rebuildClusters(db);
  console.log(`Built ${clusterIds.length} clusters.`);
  const models = await analyzeClusters(db, clusterIds, prefs.depth);
  const modelInfo = models.join(",") || "heuristic-v1";
  const edition = await buildEdition(
    db,
    user.id,
    prefs,
    warnings,
    modelInfo,
    fixtureOnly || liveInserted === 0,
    liveInserted,
  );

  console.log(
    `Edition ${edition.editionDate} ready (${edition.id}). model=${modelInfo}`,
  );
  if (warnings.length) {
    console.log("Warnings:");
    for (const w of warnings.slice(0, 20)) console.log(` - ${w}`);
  }
  await closeDb();
  touchDbRefresh();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
