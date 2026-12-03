/**
 * Phase 4 ClusteringEngine — implements domain phase4/clustering-hooks.
 * Distinguishes same-event vs narrative development vs multi-subject vs syndicate.
 */

import {
  classifyRelation,
  clusterArticles,
  durableEventKey,
  durableNarrativeKey,
  isMultiSubjectArticle,
  legacyDayScopedEventKey,
  pairSimilarityScore,
  shouldMergeArticles,
  type ClusterableArticle,
} from "./clustering.js";
import type {
  ClusteringArticleInput,
  ClusteringEdge,
  ClusteringEngine,
  ClusteringResult,
  ClusterRelationHint,
} from "./phase4/clustering-hooks.js";
import {
  ClusteringArticleInputSchema,
  ClusteringResultSchema,
} from "./phase4/clustering-hooks.js";
import type { RelationKind } from "./schemas.js";

function normalizeArticle(
  a: ClusteringArticleInput | Record<string, unknown>,
): ClusteringArticleInput {
  return ClusteringArticleInputSchema.parse(a);
}

function toClusterable(a: ClusteringArticleInput): ClusterableArticle {
  return {
    id: a.articleId,
    title: a.title,
    url: a.url ?? `https://signal.local/article/${encodeURIComponent(a.articleId)}`,
    publisher: a.publisher,
    publishedAt: a.publishedAt,
    topics: a.topics,
    snippet: a.snippet,
    entities: a.entities,
    locationHints: a.locationHints,
    contentFingerprint: a.contentFingerprint,
    syndicateFingerprint: a.syndicateFingerprint,
  };
}

function relationKindToHint(
  kind: RelationKind,
  multiSubject: boolean,
): ClusterRelationHint {
  if (multiSubject) return "unrelated_multi_subject";
  switch (kind) {
    case "duplicate":
    case "syndicate":
      return "syndicate_reprint";
    case "new_development":
      return "narrative_development";
    case "corroboration":
      return "same_event";
    case "related":
      return "narrative_development";
    default:
      return "unknown";
  }
}

function clusterHint(
  articles: ClusteringArticleInput[],
  relations: Record<string, RelationKind>,
  excludeFromEventSynthesis: boolean,
): ClusterRelationHint {
  if (excludeFromEventSynthesis) return "unrelated_multi_subject";
  const members = articles;
  if (members.some((m) => isMultiSubjectArticle(toClusterable(m)))) {
    const entitySets = members.map((m) => new Set(m.entities.map((e) => e.toLowerCase())));
    if (entitySets.length >= 2) {
      const [a, b] = entitySets;
      let inter = 0;
      for (const e of a!) if (b!.has(e)) inter += 1;
      if (inter === 0) return "unrelated_multi_subject";
    }
  }
  const kinds = Object.values(relations);
  if (kinds.some((k) => k === "syndicate" || k === "duplicate")) {
    if (kinds.every((k) => k === "syndicate" || k === "duplicate" || k === "corroboration")) {
      return kinds.includes("syndicate") ? "syndicate_reprint" : "same_event";
    }
  }
  if (kinds.includes("new_development")) return "narrative_development";
  if (kinds.includes("corroboration") || kinds.length <= 1) return "same_event";
  return "unknown";
}

export class HeuristicClusteringEngine implements ClusteringEngine {
  constructor(private readonly threshold = 0.34) {}

  cluster(articles: ClusteringArticleInput[]): ClusteringResult {
    const normalized = articles.map((a) => normalizeArticle(a));
    const mapped = normalized.map(toClusterable);
    const byId = new Map(normalized.map((a) => [a.articleId, a]));
    const raw = clusterArticles(mapped, this.threshold);

    let syndicateMerged = 0;
    let multiSubjectSplit = 0;
    let excludedFromSynthesis = 0;
    const edges: ClusteringEdge[] = [];
    const clusters = raw.map((c) => {
      const members = c.articleIds
        .map((id) => byId.get(id))
        .filter((x): x is ClusteringArticleInput => Boolean(x));
      for (const id of c.articleIds) {
        if (c.relations[id] === "syndicate") syndicateMerged += 1;
      }
      const exclude = Boolean(c.excludeFromEventSynthesis);
      if (exclude) excludedFromSynthesis += 1;
      const hint = clusterHint(members, c.relations, exclude);
      if (hint === "unrelated_multi_subject") multiSubjectSplit += 1;

      for (let i = 0; i < c.articleIds.length; i++) {
        for (let j = i + 1; j < c.articleIds.length; j++) {
          const left = mapped.find((m) => m.id === c.articleIds[i]!);
          const right = mapped.find((m) => m.id === c.articleIds[j]!);
          if (!left || !right) continue;
          const score = pairSimilarityScore(left, right);
          const kind = classifyRelation(right, left, score);
          edges.push({
            leftArticleId: left.id,
            rightArticleId: right.id,
            relationKind: kind,
            relationHint: relationKindToHint(
              kind,
              isMultiSubjectArticle(left) || isMultiSubjectArticle(right),
            ),
            score,
            notes: shouldMergeArticles(left, right, score, this.threshold)
              ? ["merged into same event cluster"]
              : ["scored but kept distinct"],
          });
        }
      }

      const rep = mapped.find((m) => m.id === c.representativeId);
      const narrative =
        c.durableNarrativeKey ||
        durableNarrativeKey(c.canonicalTitle, c.entities, rep);
      const event =
        c.durableEventKey || durableEventKey(c.canonicalTitle, c.entities, rep);
      const legacy =
        c.legacyDayScopedKey ||
        legacyDayScopedEventKey(c.canonicalTitle, c.entities, rep);

      return {
        clusterKey: narrative,
        durableNarrativeKey: narrative,
        durableEventKey: event,
        legacyDayScopedKey: legacy,
        articleIds: c.articleIds,
        canonicalTitle: c.canonicalTitle,
        relationHint: hint,
        excludeFromEventSynthesis: exclude,
      };
    });

    return ClusteringResultSchema.parse({
      clusters,
      edges,
      stats: {
        inputArticles: articles.length,
        clustersBuilt: clusters.length,
        syndicateMerged,
        multiSubjectSplit,
        excludedFromSynthesis,
      },
    });
  }
}

export function createClusteringEngine(threshold?: number): ClusteringEngine {
  return new HeuristicClusteringEngine(threshold);
}
