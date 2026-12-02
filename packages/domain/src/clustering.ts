/** Pure clustering helpers — no I/O. No vector DB: title/entity/time/topic heuristics suffice at Phase 2 scale. */

import type { RelationKind } from "./schemas.js";

const STOP = new Set([
  "a",
  "an",
  "the",
  "and",
  "or",
  "of",
  "to",
  "in",
  "on",
  "for",
  "with",
  "at",
  "by",
  "from",
  "as",
  "is",
  "are",
  "was",
  "were",
  "be",
  "been",
  "that",
  "this",
  "it",
  "its",
  "after",
  "over",
  "into",
  "about",
  "says",
  "say",
  "said",
]);

export function tokenizeTitle(title: string): string[] {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 2 && !STOP.has(t));
}

export function jaccard(a: string[], b: string[]): number {
  if (a.length === 0 && b.length === 0) return 1;
  const setA = new Set(a);
  const setB = new Set(b);
  let inter = 0;
  for (const t of setA) if (setB.has(t)) inter += 1;
  const union = setA.size + setB.size - inter;
  return union === 0 ? 0 : inter / union;
}

export function titleSimilarity(a: string, b: string): number {
  const ta = tokenizeTitle(a);
  const tb = tokenizeTitle(b);
  const base = jaccard(ta, tb);
  const setB = new Set(tb);
  const overlap = ta.filter((t) => setB.has(t));
  const boost = overlap.length >= 3 ? 0.12 : overlap.length >= 2 ? 0.06 : 0;
  return Math.min(1, base + boost);
}

export function canonicalizeUrl(url: string): string {
  try {
    const u = new URL(url);
    u.hash = "";
    for (const key of [...u.searchParams.keys()]) {
      if (
        key.startsWith("utm_") ||
        key === "fbclid" ||
        key === "gclid" ||
        key === "ref"
      ) {
        u.searchParams.delete(key);
      }
    }
    let path = u.pathname.replace(/\/+$/, "");
    if (path === "") path = "/";
    // Strip common mobile / amp prefixes that create duplicate URLs
    path = path.replace(/^\/amp(?=\/)/, "");
    return `${u.protocol}//${u.host.toLowerCase()}${path}${u.search}`;
  } catch {
    return url.trim();
  }
}

/** Extract coarse entities (capitalized multi-word + known tokens) from titles. */
export function extractEntities(title: string): string[] {
  const entities = new Set<string>();
  const proper = title.match(
    /\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+)+|\b(?:UN|NATO|EU|Fed|WHO|IMF|AI)\b)/g,
  );
  for (const p of proper ?? []) entities.add(p.toLowerCase());
  for (const t of tokenizeTitle(title)) {
    if (
      /bank|conflict|border|vaccine|climate|chip|hospital|reef|manuscript|trade|cyber/.test(
        t,
      )
    ) {
      entities.add(t);
    }
  }
  return [...entities];
}

export function hoursBetween(a?: string | null, b?: string | null): number | null {
  if (!a || !b) return null;
  const da = new Date(a).getTime();
  const db = new Date(b).getTime();
  if (Number.isNaN(da) || Number.isNaN(db)) return null;
  return Math.abs(da - db) / 3_600_000;
}

export interface ClusterableArticle {
  id: string;
  title: string;
  url: string;
  publisher: string;
  publishedAt?: string | null;
  topics?: string[];
  snippet?: string;
}

export interface ArticleCluster {
  representativeId: string;
  articleIds: string[];
  scores: Record<string, number>;
  relations: Record<string, RelationKind>;
  canonicalTitle: string;
  stableKey: string;
  entities: string[];
}

const SYNDICATE_HINTS = [
  /associated press/i,
  /\bap\b/i,
  /reuters/i,
  /afp/i,
];

/**
 * Classify how a member relates to the cluster representative.
 */
export function classifyRelation(
  member: ClusterableArticle,
  representative: ClusterableArticle,
  similarity: number,
): RelationKind {
  const canonA = canonicalizeUrl(member.url);
  const canonB = canonicalizeUrl(representative.url);
  if (canonA === canonB) return "duplicate";

  const samePublisher =
    member.publisher.trim().toLowerCase() ===
    representative.publisher.trim().toLowerCase();
  if (samePublisher && similarity >= 0.55) return "duplicate";

  const hours = hoursBetween(member.publishedAt, representative.publishedAt);
  const entityOverlap = jaccard(
    extractEntities(member.title),
    extractEntities(representative.title),
  );

  const wireLike =
    SYNDICATE_HINTS.some((re) => re.test(member.publisher)) ||
    SYNDICATE_HINTS.some((re) => re.test(member.title));
  if (wireLike && similarity >= 0.45 && entityOverlap >= 0.3) {
    return "syndicate";
  }

  if (similarity >= 0.55 && entityOverlap >= 0.4) {
    return "corroboration";
  }

  if (
    entityOverlap >= 0.45 &&
    hours != null &&
    hours > 6 &&
    similarity >= 0.28
  ) {
    return "new_development";
  }

  if (similarity >= 0.34 || entityOverlap >= 0.5) return "related";
  return "related";
}

function stableClusterKey(title: string, entities: string[]): string {
  const tokens = [...new Set([...tokenizeTitle(title), ...entities])].sort();
  return contentHash(tokens.length ? tokens : [title.toLowerCase()]);
}

/**
 * Greedy clustering by title Jaccard + entity overlap + same-canonical-URL merge.
 * Embeddings deferred: no measured need vs title/entity heuristics at current corpus size.
 */
export function clusterArticles(
  articles: ClusterableArticle[],
  threshold = 0.34,
): ArticleCluster[] {
  const byUrl = new Map<string, string>();
  const clusters: {
    ids: string[];
    scores: Record<string, number>;
    relations: Record<string, RelationKind>;
    title: string;
    tokens: string[];
    entities: string[];
    representative: ClusterableArticle;
  }[] = [];

  const sorted = [...articles].sort((a, b) =>
    (a.publishedAt ?? "").localeCompare(b.publishedAt ?? ""),
  );

  for (const article of sorted) {
    const canon = canonicalizeUrl(article.url);
    const existingUrlOwner = byUrl.get(canon);
    if (existingUrlOwner) {
      const cluster = clusters.find((c) => c.ids.includes(existingUrlOwner));
      if (cluster && !cluster.ids.includes(article.id)) {
        cluster.ids.push(article.id);
        cluster.scores[article.id] = 1;
        cluster.relations[article.id] = "duplicate";
      }
      continue;
    }

    const tokens = tokenizeTitle(article.title);
    const entities = extractEntities(article.title);
    let bestIdx = -1;
    let bestScore = 0;
    for (let i = 0; i < clusters.length; i++) {
      const titleScore = titleSimilarity(article.title, clusters[i]!.title);
      const entityScore = jaccard(entities, clusters[i]!.entities);
      const topicBoost =
        article.topics?.length &&
        article.topics.some((t) =>
          (clusters[i]!.representative.topics ?? []).includes(t),
        )
          ? 0.05
          : 0;
      const score = Math.min(1, titleScore * 0.75 + entityScore * 0.25 + topicBoost);
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }

    if (bestIdx >= 0 && bestScore >= threshold) {
      const cluster = clusters[bestIdx]!;
      cluster.ids.push(article.id);
      cluster.scores[article.id] = bestScore;
      cluster.relations[article.id] = classifyRelation(
        article,
        cluster.representative,
        bestScore,
      );
      for (const e of entities) {
        if (!cluster.entities.includes(e)) cluster.entities.push(e);
      }
      byUrl.set(canon, article.id);
    } else {
      clusters.push({
        ids: [article.id],
        scores: { [article.id]: 1 },
        relations: { [article.id]: "corroboration" },
        title: article.title,
        tokens,
        entities,
        representative: article,
      });
      byUrl.set(canon, article.id);
    }
  }

  return clusters.map((c) => ({
    representativeId: c.ids[0]!,
    articleIds: c.ids,
    scores: c.scores,
    relations: c.relations,
    canonicalTitle: c.title,
    stableKey: stableClusterKey(c.title, c.entities),
    entities: c.entities,
  }));
}

export function contentHash(parts: string[]): string {
  let h = 0xcbf29ce484222325n;
  const text = parts.join("|");
  for (let i = 0; i < text.length; i++) {
    h ^= BigInt(text.charCodeAt(i));
    h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return h.toString(16).padStart(16, "0");
}
