import { z } from "zod";
import { StageSpendSnapshotSchema } from "./cost-accounting.js";
import { EvidenceSufficiencySchema } from "./evidence-packet.js";

/**
 * Phase 4 — Diagnostics funnel metrics for DevPanel (Agent 5 contracts; siblings fill data).
 */

export const DiagnosticsFunnelSchema = z.object({
  sourcesEnabled: z.number().int().nonnegative().default(0),
  sourcesHealthy: z.number().int().nonnegative().default(0),
  articlesDiscovered: z.number().int().nonnegative().default(0),
  articlesAccepted: z.number().int().nonnegative().default(0),
  eventsIdentified: z.number().int().nonnegative().default(0),
  clustering: z
    .object({
      inputArticles: z.number().int().nonnegative().default(0),
      clustersBuilt: z.number().int().nonnegative().default(0),
      syndicateMerged: z.number().int().nonnegative().default(0),
      multiSubjectSplit: z.number().int().nonnegative().default(0),
      avgArticlesPerCluster: z.number().nonnegative().optional(),
    })
    .default({}),
  eventsShortlisted: z.number().int().nonnegative().default(0),
  researchQueriesExecuted: z.number().int().nonnegative().default(0),
  documentsRetrieved: z.number().int().nonnegative().default(0),
  independentSourcesPerEventAvg: z.number().nonnegative().optional(),
  primarySourceCoverageCount: z.number().int().nonnegative().default(0),
  evidenceSufficiency: z
    .array(
      z.object({
        eventId: z.string(),
        sufficiency: EvidenceSufficiencySchema,
      }),
    )
    .default([]),
  verificationFailures: z.number().int().nonnegative().default(0),
  modelUsage: z
    .object({
      provider: z.string().optional(),
      model: z.string().optional(),
      calls: z.number().int().nonnegative().default(0),
      cacheHitRate: z.number().min(0).max(1).optional(),
    })
    .optional(),
  searchUsage: z
    .object({
      provider: z.string().optional(),
      queries: z.number().int().nonnegative().default(0),
      cacheHits: z.number().int().nonnegative().default(0),
    })
    .optional(),
  costByStage: z.array(StageSpendSnapshotSchema).default([]),
  cacheHitRates: z
    .object({
      llm: z.number().min(0).max(1).optional(),
      research: z.number().min(0).max(1).optional(),
      embeddings: z.number().min(0).max(1).optional(),
    })
    .default({}),
  stageLatencyMs: z
    .object({
      discovery: z.number().nonnegative().optional(),
      normalize: z.number().nonnegative().optional(),
      cluster: z.number().nonnegative().optional(),
      rank: z.number().nonnegative().optional(),
      research: z.number().nonnegative().optional(),
      analyze: z.number().nonnegative().optional(),
      verify: z.number().nonnegative().optional(),
      select: z.number().nonnegative().optional(),
      total: z.number().nonnegative().optional(),
    })
    .default({}),
  editionCompletion: z
    .enum(["pending", "running", "ok", "degraded", "failed"])
    .default("pending"),
});
export type DiagnosticsFunnel = z.infer<typeof DiagnosticsFunnelSchema>;

export function emptyDiagnosticsFunnel(
  partial?: Partial<DiagnosticsFunnel>,
): DiagnosticsFunnel {
  return DiagnosticsFunnelSchema.parse(partial ?? {});
}
