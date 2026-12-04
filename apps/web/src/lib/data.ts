import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@signal/db";
import {
  HorizonEntrySchema,
  isReaderVisibleHorizonStatus,
  PreferencesSchema,
  type HorizonEntry,
  type Preferences,
  type PipelineMetrics,
  type StoryAnalysis,
} from "@signal/domain";

export async function getOwner() {
  const db = await getDb();
  const users = await db.select().from(schema.users).limit(1);
  return users[0] ?? null;
}

export async function getPreferences(): Promise<Preferences> {
  const user = await getOwner();
  return PreferencesSchema.parse(user?.settingsJson ?? {});
}

export async function getLatestEdition() {
  const user = await getOwner();
  if (!user) return null;
  const db = await getDb();
  const current = await db
    .select()
    .from(schema.editions)
    .where(
      and(eq(schema.editions.userId, user.id), eq(schema.editions.isCurrent, true)),
    )
    .orderBy(desc(schema.editions.generatedAt))
    .limit(1);
  if (current[0]) return current[0];
  const editions = await db
    .select()
    .from(schema.editions)
    .where(eq(schema.editions.userId, user.id))
    .orderBy(desc(schema.editions.generatedAt))
    .limit(1);
  return editions[0] ?? null;
}

export async function getEditionHistory(limit = 10) {
  const user = await getOwner();
  if (!user) return [];
  const db = await getDb();
  return db
    .select()
    .from(schema.editions)
    .where(eq(schema.editions.userId, user.id))
    .orderBy(desc(schema.editions.generatedAt))
    .limit(limit);
}

export async function getEditionItems(
  experience: "briefing" | "horizon" | "discovery" | "following",
) {
  const edition = await getLatestEdition();
  if (!edition) return { edition: null, items: [] as Awaited<ReturnType<typeof hydrateItems>> };
  const db = await getDb();
  const items = await db
    .select()
    .from(schema.editionItems)
    .where(
      and(
        eq(schema.editionItems.editionId, edition.id),
        eq(schema.editionItems.experience, experience),
      ),
    )
    .orderBy(asc(schema.editionItems.rank));
  return { edition, items: await hydrateItems(items) };
}

async function hydrateItems(
  items: Array<typeof schema.editionItems.$inferSelect>,
) {
  if (!items.length) return [];
  const db = await getDb();
  const clusterIds = items
    .map((i) => i.clusterId)
    .filter((id): id is string => Boolean(id));
  const clusters = clusterIds.length
    ? await db
        .select()
        .from(schema.storyClusters)
        .where(inArray(schema.storyClusters.id, clusterIds))
    : [];
  const clusterMap = new Map(clusters.map((c) => [c.id, c]));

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
  const articleMap = new Map(articles.map((a) => [a.id, a]));
  const articlesByCluster = new Map<string, typeof articles>();
  const relationsByCluster = new Map<
    string,
    Array<{ articleId: string; relationKind: string }>
  >();
  for (const link of links) {
    const list = articlesByCluster.get(link.clusterId) ?? [];
    const article = articleMap.get(link.articleId);
    if (article) list.push(article);
    articlesByCluster.set(link.clusterId, list);
    const rels = relationsByCluster.get(link.clusterId) ?? [];
    rels.push({ articleId: link.articleId, relationKind: link.relationKind });
    relationsByCluster.set(link.clusterId, rels);
  }

  return items.map((item) => {
    const analysis = item.analysisJson as StoryAnalysis;
    const cluster = item.clusterId ? clusterMap.get(item.clusterId) : undefined;
    return {
      ...item,
      cluster: cluster ?? {
        id: item.clusterId ?? item.id,
        canonicalTitle: (() => {
          const raw =
            (analysis as { whatHappened?: string })?.whatHappened?.trim() ||
            "Archived story";
          // Prefer word-boundary truncation over a hard mid-sentence cut.
          if (raw.length <= 180) return raw;
          const slice = raw.slice(0, 180);
          const sp = slice.lastIndexOf(" ");
          return `${(sp > 100 ? slice.slice(0, sp) : slice).trim()}…`;
        })(),
        primaryTopics: [] as string[],
        stableKey: "",
        globalImportance: 0.5,
        discoveryScore: 0.3,
      },
      articles: item.clusterId
        ? (articlesByCluster.get(item.clusterId) ?? [])
        : [],
      relations: item.clusterId
        ? (relationsByCluster.get(item.clusterId) ?? [])
        : [],
      analysis,
      archivedSnapshot: !item.clusterId,
    };
  });
}

export async function getStory(clusterId: string) {
  const db = await getDb();
  const cluster = (
    await db
      .select()
      .from(schema.storyClusters)
      .where(eq(schema.storyClusters.id, clusterId))
  )[0];
  if (!cluster) return null;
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
  const analysisRow = (
    await db
      .select()
      .from(schema.storyAnalyses)
      .where(eq(schema.storyAnalyses.clusterId, clusterId))
      .orderBy(desc(schema.storyAnalyses.createdAt))
      .limit(1)
  )[0];
  return {
    cluster,
    articles,
    links,
    analysis: (analysisRow?.analysisJson as StoryAnalysis) ?? null,
    modelInfo: analysisRow?.modelInfo ?? "unknown",
    stages: (analysisRow?.stagesJson as unknown[]) ?? [],
  };
}

export async function getNarratives() {
  const user = await getOwner();
  if (!user) return [];
  const db = await getDb();
  const narratives = await db
    .select()
    .from(schema.narratives)
    .where(eq(schema.narratives.userId, user.id));
  const result = [];
  for (const n of narratives) {
    const events = await db
      .select()
      .from(schema.narrativeEvents)
      .where(eq(schema.narrativeEvents.narrativeId, n.id))
      .orderBy(desc(schema.narrativeEvents.createdAt));
    result.push({ ...n, events });
  }
  return result;
}

export async function getNotifications() {
  const user = await getOwner();
  if (!user) return [];
  const db = await getDb();
  return db
    .select()
    .from(schema.notifications)
    .where(eq(schema.notifications.userId, user.id))
    .orderBy(desc(schema.notifications.createdAt))
    .limit(20);
}

export async function getForecasts(limit = 20) {
  const db = await getDb();
  return db
    .select()
    .from(schema.forecasts)
    .orderBy(desc(schema.forecasts.createdAt))
    .limit(limit);
}

export async function getHorizonTrends(limit = 8) {
  const user = await getOwner();
  if (!user) return [] as Array<{
    id: string;
    stableKey: string;
    title: string;
    status: string;
    entry: HorizonEntry | null;
    lastSeenAt: Date;
    firstSeenAt: Date;
  }>;
  const db = await getDb();
  // Fetch a wider window then filter — retired / ineligible rows stay in the DB
  // for history but must not appear on the reader Horizon surface.
  const rows = await db
    .select()
    .from(schema.horizonTrends)
    .where(eq(schema.horizonTrends.userId, user.id))
    .orderBy(desc(schema.horizonTrends.lastSeenAt))
    .limit(Math.max(limit * 4, 24));
  return rows
    .filter((r) => isReaderVisibleHorizonStatus(r.status))
    .slice(0, limit)
    .map((r) => {
      const parsed = HorizonEntrySchema.safeParse(r.entryJson);
      return {
        id: r.id,
        stableKey: r.stableKey,
        title: r.title,
        status: r.status,
        entry: parsed.success ? parsed.data : null,
        lastSeenAt: r.lastSeenAt,
        firstSeenAt: r.firstSeenAt,
      };
    });
}

export async function getHorizonTrendEvents(limit = 24) {
  const trends = await getHorizonTrends(12);
  if (!trends.length) return [];
  const db = await getDb();
  const trendIds = trends.map((t) => t.id);
  const events = await db
    .select()
    .from(schema.horizonTrendEvents)
    .where(inArray(schema.horizonTrendEvents.trendId, trendIds))
    .orderBy(desc(schema.horizonTrendEvents.createdAt))
    .limit(limit);
  const titleById = new Map(trends.map((t) => [t.id, t.title]));
  return events.map((e) => ({
    ...e,
    trendTitle: titleById.get(e.trendId) ?? "Trend",
  }));
}

export async function getPipelineMetrics(): Promise<PipelineMetrics | null> {
  const edition = await getLatestEdition();
  if (!edition) return null;
  const metrics = edition.metricsJson as PipelineMetrics | Record<string, unknown>;
  if (metrics && typeof metrics === "object" && "runId" in metrics) {
    return metrics as PipelineMetrics;
  }
  const db = await getDb();
  const runs = await db
    .select()
    .from(schema.pipelineRuns)
    .orderBy(desc(schema.pipelineRuns.startedAt))
    .limit(1);
  return (runs[0]?.metricsJson as PipelineMetrics) ?? null;
}

export async function getSourceHealth() {
  const db = await getDb();
  return db.select().from(schema.sourceFeeds);
}

/**
 * Durable story chat — prefer narrative_id / stable_story_key so history
 * survives cluster rebuilds; fall back to cluster_id for legacy rows.
 */
export async function getOrCreateStoryChat(
  clusterId: string,
  opts?: { narrativeId?: string | null; stableStoryKey?: string | null },
) {
  const user = await getOwner();
  if (!user) throw new Error("No user");
  const db = await getDb();
  const narrativeId = opts?.narrativeId ?? null;
  const stableStoryKey = opts?.stableStoryKey?.trim() || "";

  if (narrativeId) {
    const byNarrative = await db
      .select()
      .from(schema.storyChats)
      .where(
        and(
          eq(schema.storyChats.userId, user.id),
          eq(schema.storyChats.narrativeId, narrativeId),
        ),
      )
      .limit(1);
    if (byNarrative[0]) {
      if (clusterId && byNarrative[0].clusterId !== clusterId) {
        await db
          .update(schema.storyChats)
          .set({ clusterId, updatedAt: new Date() })
          .where(eq(schema.storyChats.id, byNarrative[0].id));
      }
      return byNarrative[0];
    }
  }

  if (stableStoryKey) {
    const byKey = await db
      .select()
      .from(schema.storyChats)
      .where(
        and(
          eq(schema.storyChats.userId, user.id),
          eq(schema.storyChats.stableStoryKey, stableStoryKey),
        ),
      )
      .limit(1);
    if (byKey[0]) {
      await db
        .update(schema.storyChats)
        .set({
          clusterId,
          narrativeId: narrativeId ?? byKey[0].narrativeId,
          updatedAt: new Date(),
        })
        .where(eq(schema.storyChats.id, byKey[0].id));
      return byKey[0];
    }
  }

  const existing = await db
    .select()
    .from(schema.storyChats)
    .where(
      and(
        eq(schema.storyChats.userId, user.id),
        eq(schema.storyChats.clusterId, clusterId),
      ),
    )
    .limit(1);
  if (existing[0]) {
    if (narrativeId || stableStoryKey) {
      await db
        .update(schema.storyChats)
        .set({
          narrativeId: narrativeId ?? existing[0].narrativeId,
          stableStoryKey: stableStoryKey || existing[0].stableStoryKey,
          updatedAt: new Date(),
        })
        .where(eq(schema.storyChats.id, existing[0].id));
    }
    return existing[0];
  }

  const [row] = await db
    .insert(schema.storyChats)
    .values({
      userId: user.id,
      clusterId,
      narrativeId: narrativeId ?? undefined,
      stableStoryKey,
    })
    .returning();
  return row!;
}

export async function clearStoryChatHistory(chatId: string) {
  const db = await getDb();
  await db
    .delete(schema.chatMessages)
    .where(eq(schema.chatMessages.chatId, chatId));
}

export async function getChatMessages(chatId: string) {
  const db = await getDb();
  return db
    .select()
    .from(schema.chatMessages)
    .where(eq(schema.chatMessages.chatId, chatId))
    .orderBy(asc(schema.chatMessages.createdAt));
}

export async function savePreferences(prefs: Preferences) {
  const user = await getOwner();
  if (!user) throw new Error("No user");
  const db = await getDb();
  await db
    .update(schema.users)
    .set({ settingsJson: prefs })
    .where(eq(schema.users.id, user.id));
}
