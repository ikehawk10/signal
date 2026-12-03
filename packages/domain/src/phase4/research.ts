import { z } from "zod";

/**
 * Phase 4 — Research provider + orchestration contracts (Agent 2 implements).
 * Paid search requires explicit opt-in + independent budget (not the $10 inference cap).
 */

export const ResearchProviderIdSchema = z.enum([
  "fixture",
  "tavily",
  "exa",
  "manual",
  "none",
]);
export type ResearchProviderId = z.infer<typeof ResearchProviderIdSchema>;

export const ResearchQuerySchema = z.object({
  id: z.string().min(1),
  text: z.string().min(1),
  objective: z.string().min(1),
  domainAllowlist: z.array(z.string()).default([]),
  domainBlocklist: z.array(z.string()).default([]),
  publishedAfter: z.string().optional(),
  publishedBefore: z.string().optional(),
  maxResults: z.number().int().positive().default(5),
});
export type ResearchQuery = z.infer<typeof ResearchQuerySchema>;

export const ResearchResultSchema = z.object({
  id: z.string().min(1),
  queryId: z.string().min(1),
  url: z.string().url(),
  title: z.string().default(""),
  snippet: z.string().default(""),
  publisher: z.string().optional(),
  publishedAt: z.string().optional(),
  retrievedAt: z.string(),
  score: z.number().optional(),
  provider: ResearchProviderIdSchema,
  /** Content fingerprint for cache keys. */
  contentFingerprint: z.string().optional(),
});
export type ResearchResult = z.infer<typeof ResearchResultSchema>;

export const ResearchPlanSchema = z.object({
  eventId: z.string().min(1),
  objectives: z.array(z.string().min(1)).min(1),
  queries: z.array(ResearchQuerySchema).default([]),
  seekCounterevidence: z.boolean().default(true),
  maxIterations: z.number().int().positive().default(2),
  maxQueries: z.number().int().positive().default(8),
  maxDocuments: z.number().int().positive().default(20),
  maxDurationMs: z.number().int().positive().default(120_000),
  workflowVersion: z.string().default("phase4-v1"),
});
export type ResearchPlan = z.infer<typeof ResearchPlanSchema>;

export const ResearchJobStatusSchema = z.enum([
  "pending",
  "running",
  "completed",
  "degraded",
  "failed",
  "cancelled",
]);
export type ResearchJobStatus = z.infer<typeof ResearchJobStatusSchema>;

export const ResearchJobSchema = z.object({
  jobKey: z.string().min(1),
  eventId: z.string().min(1),
  status: ResearchJobStatusSchema.default("pending"),
  plan: ResearchPlanSchema,
  iteration: z.number().int().nonnegative().default(0),
  idempotencyKey: z.string().min(1),
  startedAt: z.string().optional(),
  finishedAt: z.string().optional(),
  error: z.string().optional(),
  cacheHit: z.boolean().default(false),
  costUsd: z.number().nonnegative().default(0),
  latencyMs: z.number().nonnegative().default(0),
});
export type ResearchJob = z.infer<typeof ResearchJobSchema>;

export const ResearchProviderHealthSchema = z.object({
  provider: ResearchProviderIdSchema,
  ok: z.boolean(),
  latencyMs: z.number().nonnegative().optional(),
  error: z.string().optional(),
  creditsExhausted: z.boolean().default(false),
  rateLimited: z.boolean().default(false),
  checkedAt: z.string(),
});
export type ResearchProviderHealth = z.infer<typeof ResearchProviderHealthSchema>;

/**
 * Provider-independent search interface.
 * Implementations: fixture (CI), optional Tavily/Exa (founder-authorized paid).
 */
export interface ResearchProvider {
  readonly id: ResearchProviderId;
  health(): Promise<ResearchProviderHealth>;
  search(query: ResearchQuery, opts?: {
    allowPaid?: boolean;
    timeoutMs?: number;
  }): Promise<{
    results: ResearchResult[];
    costUsd: number;
    warnings: string[];
  }>;
}

/** Configurable orchestration bounds — Agent 2 must enforce termination. */
export const ResearchBoundsSchema = z.object({
  queriesPerStory: z.number().int().positive().default(8),
  resultsPerQuery: z.number().int().positive().default(5),
  documentsRetrieved: z.number().int().positive().default(20),
  researchIterations: z.number().int().positive().default(2),
  researchDurationMs: z.number().int().positive().default(120_000),
  contextChars: z.number().int().positive().default(48_000),
  providerSpendingUsd: z.number().nonnegative().default(0),
  editionResearchSpendingUsd: z.number().nonnegative().default(0),
  concurrency: z.number().int().positive().default(2),
});
export type ResearchBounds = z.infer<typeof ResearchBoundsSchema>;

export const DEFAULT_RESEARCH_BOUNDS: ResearchBounds = ResearchBoundsSchema.parse(
  {},
);
