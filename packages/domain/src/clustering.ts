/** Pure clustering helpers — no I/O. */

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
  // Soft boost when multiple distinctive tokens overlap (helps paraphrase headlines)
  const setB = new Set(tb);
  const overlap = ta.filter((t) => setB.has(t));
  const boost = overlap.length >= 3 ? 0.12 : overlap.length >= 2 ? 0.06 : 0;
  return Math.min(1, base + boost);
}

export function canonicalizeUrl(url: string): string {
  try {
    const u = new URL(url);
    u.hash = "";
    // Drop common tracking params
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
    return `${u.protocol}//${u.host.toLowerCase()}${path}${u.search}`;
  } catch {
    return url.trim();
  }
}

export interface ClusterableArticle {
  id: string;
  title: string;
  url: string;
  publisher: string;
  publishedAt?: string | null;
}

export interface ArticleCluster {
  representativeId: string;
  articleIds: string[];
  scores: Record<string, number>;
  canonicalTitle: string;
}

/**
 * Greedy clustering by title Jaccard + same-canonical-URL forcing merge.
 */
export function clusterArticles(
  articles: ClusterableArticle[],
  threshold = 0.34,
): ArticleCluster[] {
  const byUrl = new Map<string, string>();
  const clusters: {
    ids: string[];
    scores: Record<string, number>;
    title: string;
    tokens: string[];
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
      }
      continue;
    }

    const tokens = tokenizeTitle(article.title);
    let bestIdx = -1;
    let bestScore = 0;
    for (let i = 0; i < clusters.length; i++) {
      const score = titleSimilarity(article.title, clusters[i]!.title);
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }

    if (bestIdx >= 0 && bestScore >= threshold) {
      const cluster = clusters[bestIdx]!;
      cluster.ids.push(article.id);
      cluster.scores[article.id] = bestScore;
      byUrl.set(canon, article.id);
    } else {
      clusters.push({
        ids: [article.id],
        scores: { [article.id]: 1 },
        title: article.title,
        tokens,
      });
      byUrl.set(canon, article.id);
    }
  }

  return clusters.map((c) => ({
    representativeId: c.ids[0]!,
    articleIds: c.ids,
    scores: c.scores,
    canonicalTitle: c.title,
  }));
}

export function contentHash(parts: string[]): string {
  // FNV-1a 64-bit-ish hex for deterministic content hashing without crypto deps
  let h = 0xcbf29ce484222325n;
  const text = parts.join("|");
  for (let i = 0; i < text.length; i++) {
    h ^= BigInt(text.charCodeAt(i));
    h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return h.toString(16).padStart(16, "0");
}
