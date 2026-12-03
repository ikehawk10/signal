import { z } from "zod";
import { RelationKindSchema } from "../schemas.js";

/**
 * Phase 4 — Clustering / ranking hooks (Agent 3 implements; Agent 5 owns interface).
 * Distinguish same-event coverage vs narrative developments vs multi-subject articles
 * vs syndicated reprints.
 */

export const ClusterRelationHintSchema = z.enum([
  "same_event",
  "narrative_development",
  "unrelated_multi_subject",
  "syndicate_reprint",
  "unknown",
]);
export type ClusterRelationHint = z.infer<typeof ClusterRelationHintSchema>;

export const ClusteringArticleInputSchema = z.object({
  articleId: z.string().min(1),
  title: z.string(),
  snippet: z.string().default(""),
  publisher: z.string(),
  url: z.string().url().optional(),
  publishedAt: z.string().optional(),
  entities: z.array(z.string()).default([]),
  topics: z.array(z.string()).default([]),
  locationHints: z.array(z.string()).default([]),
  contentFingerprint: z.string().optional(),
  syndicateFingerprint: z.string().optional(),
  embeddingRef: z.string().optional(),
});
export type ClusteringArticleInput = z.infer<
  typeof ClusteringArticleInputSchema
>;

export const ClusteringEdgeSchema = z.object({
  leftArticleId: z.string(),
  rightArticleId: z.string(),
  relationKind: RelationKindSchema,
  relationHint: ClusterRelationHintSchema.default("unknown"),
  score: z.number().min(0).max(1),
  notes: z.array(z.string()).default([]),
});
export type ClusteringEdge = z.infer<typeof ClusteringEdgeSchema>;

export const ClusteringResultSchema = z.object({
  clusters: z.array(
    z.object({
      clusterKey: z.string(),
      /** Enduring narrative identity (day/paraphrase stable) — Agent 4 Following. */
      durableNarrativeKey: z.string().optional(),
      /** Event/development identity within a narrative. */
      durableEventKey: z.string().optional(),
      /** Pre-fix day-scoped key for migration aliasing — do not use for new links. */
      legacyDayScopedKey: z.string().optional(),
      articleIds: z.array(z.string()).min(1),
      canonicalTitle: z.string(),
      relationHint: ClusterRelationHintSchema.default("unknown"),
      /** Roundups / unsupported multi-subject — exclude from event synthesis. */
      excludeFromEventSynthesis: z.boolean().default(false),
    }),
  ),
  edges: z.array(ClusteringEdgeSchema).default([]),
  stats: z.object({
    inputArticles: z.number().int().nonnegative(),
    clustersBuilt: z.number().int().nonnegative(),
    syndicateMerged: z.number().int().nonnegative().default(0),
    multiSubjectSplit: z.number().int().nonnegative().default(0),
    excludedFromSynthesis: z.number().int().nonnegative().default(0),
  }),
});
export type ClusteringResult = z.infer<typeof ClusteringResultSchema>;

/** Agent 3 clustering engine contract. */
export interface ClusteringEngine {
  cluster(articles: ClusteringArticleInput[]): ClusteringResult;
}

export const PreliminaryRankInputSchema = z.object({
  clusterKey: z.string(),
  durableEventKey: z.string().optional(),
  title: z.string(),
  topics: z.array(z.string()).default([]),
  publishers: z.array(z.string()).default([]),
  independentSourceCount: z.number().int().nonnegative().default(1),
  evidenceQualityHint: z.number().min(0).max(1).optional(),
  personalRelevance: z.number().min(0).max(1).optional(),
});
export type PreliminaryRankInput = z.infer<typeof PreliminaryRankInputSchema>;

export const PreliminaryRankResultSchema = z.object({
  clusterKey: z.string(),
  score: z.number().min(0).max(1),
  shortlist: z.boolean(),
  reasons: z.array(z.string()).default([]),
});
export type PreliminaryRankResult = z.infer<typeof PreliminaryRankResultSchema>;

/** Pre-research ranking — cheap filters before Agent 2 spends research budget. */
export interface PreliminaryRanker {
  rank(inputs: PreliminaryRankInput[]): PreliminaryRankResult[];
}
