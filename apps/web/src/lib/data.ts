import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@signal/db";
import {
  PreferencesSchema,
  type Preferences,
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
  const editions = await db
    .select()
    .from(schema.editions)
    .where(eq(schema.editions.userId, user.id))
    .orderBy(desc(schema.editions.generatedAt))
    .limit(1);
  return editions[0] ?? null;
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
  const clusterIds = items.map((i) => i.clusterId);
  const clusters = await db
    .select()
    .from(schema.storyClusters)
    .where(inArray(schema.storyClusters.id, clusterIds));
  const clusterMap = new Map(clusters.map((c) => [c.id, c]));

  const links = await db
    .select()
    .from(schema.clusterArticles)
    .where(inArray(schema.clusterArticles.clusterId, clusterIds));
  const articleIds = [...new Set(links.map((l) => l.articleId))];
  const articles = articleIds.length
    ? await db
        .select()
        .from(schema.rawArticles)
        .where(inArray(schema.rawArticles.id, articleIds))
    : [];
  const articleMap = new Map(articles.map((a) => [a.id, a]));
  const articlesByCluster = new Map<string, typeof articles>();
  for (const link of links) {
    const list = articlesByCluster.get(link.clusterId) ?? [];
    const article = articleMap.get(link.articleId);
    if (article) list.push(article);
    articlesByCluster.set(link.clusterId, list);
  }

  return items.map((item) => ({
    ...item,
    cluster: clusterMap.get(item.clusterId)!,
    articles: articlesByCluster.get(item.clusterId) ?? [],
    analysis: item.analysisJson as StoryAnalysis,
  }));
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
    analysis: (analysisRow?.analysisJson as StoryAnalysis) ?? null,
    modelInfo: analysisRow?.modelInfo ?? "unknown",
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

export async function savePreferences(prefs: Preferences) {
  const user = await getOwner();
  if (!user) throw new Error("No user");
  const db = await getDb();
  await db
    .update(schema.users)
    .set({ settingsJson: prefs })
    .where(eq(schema.users.id, user.id));
}
