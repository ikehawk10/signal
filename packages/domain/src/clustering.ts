/** Pure clustering helpers — no I/O.
 * Phase 4: local free embeddings + entity/time/location signals.
 * Paid embedding APIs are never used.
 */

import type { RelationKind } from "./schemas.js";
import { embeddingSimilarity } from "./local-embeddings.js";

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
    path = path.replace(/^\/amp(?=\/)/, "");
    return `${u.protocol}//${u.host.toLowerCase()}${path}${u.search}`;
  } catch {
    return url.trim();
  }
}

/** Canonical aliases so “Fed” and “Federal Reserve” share an entity key. */
const ENTITY_ALIASES: Record<string, string> = {
  fed: "federal_reserve",
  "federal reserve": "federal_reserve",
  "u.s. federal reserve": "federal_reserve",
  "us federal reserve": "federal_reserve",
  "central bank": "central_bank",
  "central banks": "central_bank",
  ap: "associated_press",
  "associated press": "associated_press",
  "wall street journal": "wsj",
  wsj: "wsj",
  "new york times": "nyt",
  nyt: "nyt",
};

export function canonicalizeEntity(raw: string): string {
  const key = raw.trim().toLowerCase().replace(/\s+/g, " ");
  return ENTITY_ALIASES[key] ?? key;
}

/** Proper / named entities only — used to separate related-but-distinct events. */
export function extractNamedEntities(title: string): string[] {
  const entities = new Set<string>();
  const proper = title.match(
    /\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+)+|\b(?:UN|NATO|EU|Fed|WHO|IMF|AI|CDC|FDA|NASA|MIT|Japan|Germany|China|Ukraine|Israel)\b)/g,
  );
  for (const p of proper ?? []) entities.add(canonicalizeEntity(p));
  // Multi-word institutions often missed by the regex above.
  if (/\bfederal\s+reserve\b/i.test(title)) {
    entities.add(canonicalizeEntity("Federal Reserve"));
  }
  if (/\bcentral\s+banks?\b/i.test(title)) {
    entities.add(canonicalizeEntity("central bank"));
  }
  // Title-case single tokens often signal places/orgs in headlines.
  for (const raw of title.split(/\s+/)) {
    const cleaned = raw.replace(/[^A-Za-z]/g, "");
    if (
      cleaned.length > 3 &&
      /^[A-Z][a-z]+$/.test(cleaned) &&
      !STOP.has(cleaned.toLowerCase())
    ) {
      entities.add(canonicalizeEntity(cleaned));
    }
  }
  return [...entities];
}

/** Extract coarse entities (named + topical tokens) from titles. */
export function extractEntities(title: string): string[] {
  const entities = new Set<string>(extractNamedEntities(title));
  for (const t of tokenizeTitle(title)) {
    if (
      /bank|conflict|border|vaccine|climate|chip|hospital|reef|manuscript|trade|cyber|corridor|inflation|rate/.test(
        t,
      )
    ) {
      entities.add(canonicalizeEntity(t));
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
  /** Optional pre-extracted entities (Phase 4 ClusteringArticleInput). */
  entities?: string[];
  locationHints?: string[];
  contentFingerprint?: string;
  syndicateFingerprint?: string;
}

/** Roundup / multi-subject detector — Nvidia + Buffett style lists are not one event. */
const ROUNDUP_MARKERS =
  /\b(roundup|round-up|what to watch|markets wrap|morning brief|evening brief|top stories|also today|in other news|meanwhile)\b/i;

/** Proper nouns that count toward roundup detection (exclude common headline nouns). */
const ROUNDUP_ENTITY_NOISE = new Set([
  "interest",
  "rates",
  "rate",
  "policy",
  "prices",
  "price",
  "inflation",
  "steady",
  "further",
  "unchanged",
  "cooling",
  "officials",
  "benchmark",
  "consumer",
  "central",
  "bank",
  "federal",
  "reserve",
  "letter",
  "annual",
  "morning",
  "evening",
  "market",
  "markets",
]);

export function isMultiSubjectArticle(article: ClusterableArticle): boolean {
  const hay = `${article.title} ${article.snippet ?? ""}`;
  if (ROUNDUP_MARKERS.test(hay)) {
    return true;
  }
  // Distinct organization/person names only — not title-case topic nouns.
  const named = [
    ...extractNamedEntities(article.title),
    ...extractNamedEntities(article.snippet ?? ""),
  ]
    .map((e) => e.toLowerCase())
    .filter((e) => !ROUNDUP_ENTITY_NOISE.has(e) && e !== "federal_reserve");
  // Keep canonical orgs that are real multi-subject anchors.
  const orgish = [
    ...extractNamedEntities(article.title),
    ...extractNamedEntities(article.snippet ?? ""),
  ]
    .map((e) => e.toLowerCase())
    .filter(
      (e) =>
        e === "federal_reserve" ||
        e.length > 3 &&
          !ROUNDUP_ENTITY_NOISE.has(e) &&
          !/^(rate|rates|price|prices)$/.test(e),
    );
  const unique = [...new Set(orgish.length ? orgish : named)];
  // Many distinct proper nouns with list/conjunction structure → multi-subject.
  if (unique.length >= 3 && /\b(and|,|;)\b/.test(article.title)) {
    const eventish =
      /\b(announc|agre|pass(ed)?|vot|strike|attack|cut(?:s|ting)?\s+rates?|holds?\s+(?:interest\s+)?rates?|keep(?:s|ing)?\s+(?:policy\s+)?rates?|earnings|merger)\b/i.test(
        hay,
      );
    // Single coherent monetary/policy event with Fed + inflation tokens is NOT a roundup.
    if (eventish && unique.length <= 3) return false;
    if (!eventish) return true;
  }
  return false;
}

export function extractLocationHints(article: ClusterableArticle): string[] {
  const fromField = (article.locationHints ?? []).map((l) => l.toLowerCase());
  const hay = `${article.title} ${article.snippet ?? ""}`;
  const places =
    hay.match(
      /\b(Washington|Beijing|Moscow|Kyiv|Jerusalem|Tehran|Brussels|London|Paris|Berlin|Tokyo|Taipei|Seoul|New York|Geneva|The Hague|Ukraine|Israel|Gaza|Taiwan|Iran|China|Japan|Germany|France|India|Brazil)\b/gi,
    ) ?? [];
  return [...new Set([...fromField, ...places.map((p) => p.toLowerCase())])];
}

export interface ArticleCluster {
  representativeId: string;
  articleIds: string[];
  scores: Record<string, number>;
  relations: Record<string, RelationKind>;
  canonicalTitle: string;
  /**
   * Following / edition continuity key — enduring narrative identity
   * (entity+topic, day-independent). Prefer this for cross-edition links.
   */
  stableKey: string;
  /** Same as stableKey (narrative). Alias for Agent 4/5 consumers. */
  durableNarrativeKey: string;
  /**
   * Event/development identity within a narrative (paraphrase-stable,
   * day-independent). Distinct developments can diverge later via
   * developmentKey when relation is new_development.
   */
  durableEventKey: string;
  /**
   * Legacy day-scoped key — retained so migrations can alias prior
   * Following / edition relationships without destructive rewrites.
   */
  legacyDayScopedKey: string;
  entities: string[];
  /** Roundup / multi-subject clusters are not event-level synthesis candidates. */
  excludeFromEventSynthesis?: boolean;
}

const SYNDICATE_HINTS = [
  /associated press/i,
  /\bap\b/i,
  /reuters/i,
  /afp/i,
];

/**
 * Classify how a member relates to the cluster representative.
 * Distinguishes duplicate / syndicate / corroboration / new_development / related.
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

  if (
    member.syndicateFingerprint &&
    representative.syndicateFingerprint &&
    member.syndicateFingerprint === representative.syndicateFingerprint
  ) {
    return "syndicate";
  }

  const wireLike =
    SYNDICATE_HINTS.some((re) => re.test(member.publisher)) ||
    SYNDICATE_HINTS.some((re) => re.test(member.title)) ||
    SYNDICATE_HINTS.some((re) => re.test(representative.publisher));
  if (wireLike && similarity >= 0.45 && entityOverlap >= 0.3) {
    return "syndicate";
  }

  // Follow-up: shared entities, later in time, moderate lexical overlap.
  if (
    entityOverlap >= 0.45 &&
    hours != null &&
    hours > 6 &&
    similarity >= 0.28 &&
    similarity < 0.72
  ) {
    return "new_development";
  }

  if (similarity >= 0.55 && entityOverlap >= 0.4) {
    return "corroboration";
  }

  if (similarity >= 0.34 || entityOverlap >= 0.5) return "related";
  return "related";
}

/**
 * Related-but-distinct guard: high shared stopwordy vocab without entity/time
 * alignment should NOT merge into the same event cluster.
 * Soften threshold when embeddings + entities + time + location align (same event).
 * Refuse merge when either side is a multi-subject roundup without strong overlap.
 */
export function shouldMergeArticles(
  candidate: ClusterableArticle,
  representative: ClusterableArticle,
  combinedScore: number,
  threshold: number,
): boolean {
  const namedA = [
    ...extractNamedEntities(candidate.title),
    ...(candidate.entities ?? []).map((e) => canonicalizeEntity(e)),
  ];
  const namedB = [
    ...extractNamedEntities(representative.title),
    ...(representative.entities ?? []).map((e) => canonicalizeEntity(e)),
  ];
  const namedOverlap = jaccard(namedA, namedB);
  const topicalOverlap = jaccard(
    extractEntities(candidate.title),
    extractEntities(representative.title),
  );
  const hours = hoursBetween(candidate.publishedAt, representative.publishedAt);
  const titleScore = titleSimilarity(candidate.title, representative.title);
  const locA = extractLocationHints(candidate);
  const locB = extractLocationHints(representative);
  const locationOverlap = jaccard(locA, locB);
  const embed = embeddingSimilarity(
    {
      title: candidate.title,
      snippet: candidate.snippet,
      entities: namedA,
    },
    {
      title: representative.title,
      snippet: representative.snippet,
      entities: namedB,
    },
  );

  // Same syndicate / content fingerprint → always merge (reprint, not new event).
  if (
    candidate.syndicateFingerprint &&
    representative.syndicateFingerprint &&
    candidate.syndicateFingerprint === representative.syndicateFingerprint
  ) {
    return true;
  }
  if (
    candidate.contentFingerprint &&
    representative.contentFingerprint &&
    candidate.contentFingerprint === representative.contentFingerprint
  ) {
    return true;
  }

  // Multi-subject roundups should not absorb unrelated subjects.
  if (
    (isMultiSubjectArticle(candidate) || isMultiSubjectArticle(representative)) &&
    namedOverlap < 0.5 &&
    embed < 0.55
  ) {
    return false;
  }

  // Opposing event verbs with shared entities → adjacent but different developments.
  const actionA = `${candidate.title} ${candidate.snippet ?? ""}`.toLowerCase();
  const actionB = `${representative.title} ${representative.snippet ?? ""}`.toLowerCase();
  const holdish = /\b(hold|holds|held|unchanged|steady|pause|pauses)\b/;
  const cutish = /\b(cut|cuts|cutting|lower|lowers|reduce|reduces|hike|hikes|raise|raises)\b/;
  if (
    namedOverlap >= 0.3 &&
    ((holdish.test(actionA) && cutish.test(actionB)) ||
      (cutish.test(actionA) && holdish.test(actionB)))
  ) {
    return false;
  }

  // Soft threshold: strong entity+time+location+embed alignment = same event
  // even when titles diverge lexically (fixes over-fragmentation ~65/69).
  const temporalClose = hours == null || hours <= 36;
  const alignedSameEvent =
    namedOverlap >= 0.35 &&
    temporalClose &&
    embed >= 0.42 &&
    (locationOverlap > 0 || locA.length === 0 || locB.length === 0);
  const effectiveThreshold = alignedSameEvent
    ? Math.min(threshold, 0.28)
    : threshold;

  if (combinedScore < effectiveThreshold && !(alignedSameEvent && embed >= 0.5)) {
    return false;
  }

  // Non-empty, disjoint named entities → related-but-distinct (shared vocab only).
  if (namedA.length > 0 && namedB.length > 0 && namedOverlap === 0 && combinedScore < 0.75) {
    return false;
  }
  // Pure lexical collision across distant times with weak entities → distinct events.
  if (topicalOverlap < 0.2 && hours != null && hours > 72 && combinedScore < 0.6) {
    return false;
  }
  // Same generic topic words (e.g. "market", "rates") but different named entities.
  if (namedOverlap === 0 && combinedScore < 0.55 && titleScore < 0.5 && embed < 0.5) {
    return false;
  }
  return true;
}

/** Pairwise combined score used by greedy clustering + ClusteringEngine. */
export function pairSimilarityScore(
  a: ClusterableArticle,
  b: ClusterableArticle,
): number {
  const entitiesA = [
    ...extractEntities(a.title),
    ...(a.entities ?? []).map((e) => canonicalizeEntity(e)),
  ];
  const entitiesB = [
    ...extractEntities(b.title),
    ...(b.entities ?? []).map((e) => canonicalizeEntity(e)),
  ];
  const titleScore = titleSimilarity(a.title, b.title);
  const entityScore = jaccard(entitiesA, entitiesB);
  const topicBoost =
    a.topics?.length &&
    a.topics.some((t) => (b.topics ?? []).includes(t))
      ? 0.05
      : 0;
  let snippetBoost = 0;
  if (a.snippet && b.snippet) {
    const sa = tokenizeTitle(a.snippet).slice(0, 24);
    const sb = tokenizeTitle(b.snippet).slice(0, 24);
    snippetBoost = jaccard(sa, sb) * 0.08;
  }
  const embedBoost = embeddingSimilarity(
    { title: a.title, snippet: a.snippet, entities: entitiesA },
    { title: b.title, snippet: b.snippet, entities: entitiesB },
  ) * 0.22;
  const locBoost = jaccard(extractLocationHints(a), extractLocationHints(b)) * 0.06;
  const hours = hoursBetween(a.publishedAt, b.publishedAt);
  const timeBoost =
    hours != null && hours <= 12 ? 0.04 : hours != null && hours <= 36 ? 0.02 : 0;
  return Math.min(
    1,
    titleScore * 0.55 +
      entityScore * 0.2 +
      topicBoost +
      snippetBoost +
      embedBoost +
      locBoost +
      timeBoost,
  );
}

/** @deprecated Prefer durableNarrativeKey — kept for callers expecting title+entity hash only. */
export function stableClusterKey(title: string, entities: string[]): string {
  return durableNarrativeKey(title, entities);
}

/**
 * Enduring narrative identity — entity + coarse topic, paraphrase- and day-stable.
 * Use for Following / cross-edition continuity (Agent 4).
 */
export function durableNarrativeKey(
  title: string,
  entities: string[],
  article?: ClusterableArticle,
): string {
  const locs = article ? extractLocationHints(article) : [];
  const named = [
    ...entities.map((e) => canonicalizeEntity(e)),
    ...extractNamedEntities(title),
  ]
    .map((e) => e.toLowerCase())
    // Collapse Fed / Federal Reserve / federal / reserve noise into one key.
    .map((e) =>
      e === "federal" || e === "reserve" || e === "fed" ? "federal_reserve" : e,
    )
    .filter(
      (e) =>
        e === "federal_reserve" ||
        e === "inflation" ||
        (!ROUNDUP_ENTITY_NOISE.has(e) && e.length > 2),
    );
  // Topic families (normalized) — paraphrase-stable coarse themes only.
  const topicFamilies = new Set<string>();
  for (const t of tokenizeTitle(title)) {
    if (/^rates?$|^policy$/.test(t)) topicFamilies.add("rates_policy");
    else if (/^inflation$/.test(t)) topicFamilies.add("inflation");
    else if (/^border|conflict$/.test(t)) topicFamilies.add("conflict");
    else if (/^climate$/.test(t)) topicFamilies.add("climate");
    else if (/^cyber|chip|ai$/.test(t)) topicFamilies.add("tech");
    else if (/^election|vote$/.test(t)) topicFamilies.add("election");
    else if (/^trade|tariff$/.test(t)) topicFamilies.add("trade");
    else if (/^earnings$/.test(t)) topicFamilies.add("earnings");
  }
  const core = [
    ...new Set([...named, ...locs, ...topicFamilies]),
  ].sort();
  return contentHash(core.length ? core : [title.toLowerCase()]);
}

/**
 * Event/development identity within a narrative — paraphrase-stable, day-independent.
 * Does not include publication day so same-event coverage across days stays linked.
 */
export function durableEventKey(
  title: string,
  entities: string[],
  article?: ClusterableArticle,
): string {
  const narrative = durableNarrativeKey(title, entities, article);
  const locs = article ? extractLocationHints(article) : [];
  const eventTokens = tokenizeTitle(title).slice(0, 8);
  const core = [
    ...new Set([
      narrative,
      ...entities.map((e) => e.toLowerCase()),
      ...locs,
      ...eventTokens,
    ]),
  ].sort();
  return contentHash(core);
}

/**
 * Legacy day-scoped key (pre-fix identity). Retained for migration aliasing
 * so existing Following / edition relationships can be remapped without data loss.
 */
export function legacyDayScopedEventKey(
  title: string,
  entities: string[],
  article?: ClusterableArticle,
): string {
  const locs = article ? extractLocationHints(article) : [];
  const day =
    article?.publishedAt && !Number.isNaN(new Date(article.publishedAt).getTime())
      ? new Date(article.publishedAt).toISOString().slice(0, 10)
      : "";
  const core = [
    ...new Set([
      ...entities.map((e) => e.toLowerCase()),
      ...locs,
      ...tokenizeTitle(title).slice(0, 8),
    ]),
  ].sort();
  return contentHash(core.length ? [...core, day] : [title.toLowerCase(), day]);
}

function finishCluster(c: {
  ids: string[];
  scores: Record<string, number>;
  relations: Record<string, RelationKind>;
  title: string;
  entities: string[];
  representative: ClusterableArticle;
}): ArticleCluster {
  const narrative = durableNarrativeKey(c.title, c.entities, c.representative);
  const event = durableEventKey(c.title, c.entities, c.representative);
  const legacy = legacyDayScopedEventKey(c.title, c.entities, c.representative);
  const excludeFromEventSynthesis = isMultiSubjectArticle(c.representative);
  return {
    representativeId: c.ids[0]!,
    articleIds: c.ids,
    scores: c.scores,
    relations: c.relations,
    canonicalTitle: c.title,
    stableKey: narrative,
    durableNarrativeKey: narrative,
    durableEventKey: event,
    legacyDayScopedKey: legacy,
    entities: c.entities,
    excludeFromEventSynthesis,
  };
}

/**
 * Legacy greedy behavior: only attempt merge against the single highest-scoring
 * cluster. Kept for corpus A/B comparison — do not use in production path.
 */
export function clusterArticlesFirstBestOnly(
  articles: ClusterableArticle[],
  threshold = 0.34,
): ArticleCluster[] {
  return clusterArticlesInternal(articles, threshold, "first_best_only");
}

/**
 * Greedy clustering by title + entity + local embedding + time/location.
 * Tries eligible cluster representatives in descending similarity order so a
 * failed merge guard on the top score does not reject better-fitting clusters.
 * Also merges same-canonical-URL and shared syndicate/content fingerprints.
 */
export function clusterArticles(
  articles: ClusterableArticle[],
  threshold = 0.34,
): ArticleCluster[] {
  return clusterArticlesInternal(articles, threshold, "try_all_eligible");
}

function clusterArticlesInternal(
  articles: ClusterableArticle[],
  threshold: number,
  mode: "try_all_eligible" | "first_best_only",
): ArticleCluster[] {
  const byUrl = new Map<string, string>();
  const bySyndicate = new Map<string, number>();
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

    if (article.syndicateFingerprint) {
      const synIdx = bySyndicate.get(article.syndicateFingerprint);
      if (synIdx != null && clusters[synIdx]) {
        const cluster = clusters[synIdx]!;
        if (!cluster.ids.includes(article.id)) {
          cluster.ids.push(article.id);
          cluster.scores[article.id] = 0.99;
          cluster.relations[article.id] = "syndicate";
        }
        byUrl.set(canon, article.id);
        continue;
      }
    }

    // Roundups: keep as isolated non-synthesis clusters — never absorb
    // unrelated single-subject articles, and never invent split events.
    if (isMultiSubjectArticle(article)) {
      const idx = clusters.length;
      const entities = [
        ...extractEntities(article.title),
        ...(article.entities ?? []).map((e) => canonicalizeEntity(e)),
      ];
      clusters.push({
        ids: [article.id],
        scores: { [article.id]: 1 },
        relations: { [article.id]: "related" },
        title: article.title,
        tokens: tokenizeTitle(article.title),
        entities,
        representative: article,
      });
      byUrl.set(canon, article.id);
      if (article.syndicateFingerprint) {
        bySyndicate.set(article.syndicateFingerprint, idx);
      }
      continue;
    }

    const tokens = tokenizeTitle(article.title);
    const entities = [
      ...extractEntities(article.title),
      ...(article.entities ?? []).map((e) => canonicalizeEntity(e)),
    ];

    // Include near-threshold candidates so soft same-event merges (effective
  // threshold ~0.28) are still considered when the raw pair score is slightly low.
  const ranked = clusters
      .map((cluster, i) => ({
        i,
        score: pairSimilarityScore(article, cluster.representative),
      }))
      .filter((row) => row.score >= 0.22)
      .sort((a, b) => b.score - a.score);

    let mergedIdx = -1;
    let mergedScore = 0;
    const candidates =
      mode === "first_best_only" ? ranked.slice(0, 1) : ranked;

    for (const cand of candidates) {
      const rep = clusters[cand.i]!.representative;
      if (isMultiSubjectArticle(rep)) continue;
      if (shouldMergeArticles(article, rep, cand.score, threshold)) {
        mergedIdx = cand.i;
        mergedScore = cand.score;
        break;
      }
    }

    if (mergedIdx >= 0) {
      const cluster = clusters[mergedIdx]!;
      cluster.ids.push(article.id);
      cluster.scores[article.id] = mergedScore;
      cluster.relations[article.id] = classifyRelation(
        article,
        cluster.representative,
        mergedScore,
      );
      for (const e of entities) {
        if (!cluster.entities.includes(e)) cluster.entities.push(e);
      }
      byUrl.set(canon, article.id);
      if (article.syndicateFingerprint) {
        bySyndicate.set(article.syndicateFingerprint, mergedIdx);
      }
    } else {
      const idx = clusters.length;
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
      if (article.syndicateFingerprint) {
        bySyndicate.set(article.syndicateFingerprint, idx);
      }
    }
  }

  return clusters.map(finishCluster);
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

/** Pairwise labeled evaluation helper for clustering precision/recall tests. */
export function pairInSameCluster(
  clusters: ArticleCluster[],
  idA: string,
  idB: string,
): boolean {
  return clusters.some(
    (c) => c.articleIds.includes(idA) && c.articleIds.includes(idB),
  );
}
