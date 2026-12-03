import { z } from "zod";
import { CoverageModeSchema, EditorialLeanSchema } from "../schemas.js";

/**
 * Phase 4 — Global discovery adapter contracts (Agent 1 implements; Agent 5 owns shape).
 * Adapters normalize into NormalizedArticle / discovery candidates — never fabricate fills.
 */

export const DiscoverySourceKindSchema = z.enum([
  "rss",
  "gdelt",
  "news_api",
  "primary_connector",
  "fixture",
]);
export type DiscoverySourceKind = z.infer<typeof DiscoverySourceKindSchema>;

export const RetrievalPermissionSchema = z.enum([
  "unknown",
  "headline_only",
  "rss_excerpt",
  "extended_excerpt",
  "permitted_full_article",
  "prohibited",
]);
export type RetrievalPermission = z.infer<typeof RetrievalPermissionSchema>;

export const AiProcessingPermissionSchema = z.enum([
  "unknown",
  "permitted",
  "prohibited",
  "restricted",
]);
export type AiProcessingPermission = z.infer<typeof AiProcessingPermissionSchema>;

export const RetentionPolicySchema = z.enum([
  "unknown",
  "metadata_only",
  "snippet_retained",
  "full_text_ephemeral",
  "full_text_retained",
  "prohibited",
]);
export type RetentionPolicy = z.infer<typeof RetentionPolicySchema>;

/** Registry entry fields Agent 1 must populate before enabling a source. */
export const PublisherRegistryEntrySchema = z.object({
  sourceId: z.string().min(1),
  publisher: z.string().min(1),
  ownership: z.string().optional(),
  geographicFocus: z.array(z.string()).default([]),
  language: z.string().default("en"),
  categories: z.array(z.string()).default([]),
  sourceType: z
    .enum([
      "wire",
      "newspaper",
      "broadcast",
      "magazine",
      "trade",
      "ngo",
      "government",
      "academic",
      "dataset",
      "other",
    ])
    .default("other"),
  accessMethod: DiscoverySourceKindSchema,
  retrievalPermission: RetrievalPermissionSchema.default("unknown"),
  aiProcessingPermission: AiProcessingPermissionSchema.default("unknown"),
  retentionPolicy: RetentionPolicySchema.default("unknown"),
  documentedOrientation: EditorialLeanSchema.default("unknown"),
  orientationEvidence: z.array(z.string()).default([]),
  orientationAssessedAt: z.string().optional(),
  enabled: z.boolean().default(false),
  disabledReason: z.string().optional(),
  feedUrl: z.string().url().optional(),
  licenseNotes: z.string().default(""),
});
export type PublisherRegistryEntry = z.infer<typeof PublisherRegistryEntrySchema>;

export const DiscoveryCandidateSchema = z.object({
  externalId: z.string().min(1),
  url: z.string().url(),
  canonicalUrl: z.string().url().optional(),
  title: z.string().min(1),
  snippet: z.string().default(""),
  publisher: z.string().min(1),
  sourceId: z.string().min(1),
  publishedAt: z.string().optional(),
  retrievedAt: z.string(),
  language: z.string().default("en"),
  coverageMode: CoverageModeSchema.default("excerpt"),
  topics: z.array(z.string()).default([]),
  geographicHints: z.array(z.string()).default([]),
  isFixture: z.boolean().default(false),
  provenance: z
    .object({
      adapter: DiscoverySourceKindSchema,
      rawRef: z.string().optional(),
      attribution: z.string().optional(),
    })
    .optional(),
});
export type DiscoveryCandidate = z.infer<typeof DiscoveryCandidateSchema>;

export const DiscoveryAdapterHealthSchema = z.object({
  adapterId: z.string(),
  ok: z.boolean(),
  latencyMs: z.number().nonnegative().optional(),
  error: z.string().optional(),
  articlesReturned: z.number().int().nonnegative().default(0),
  rateLimited: z.boolean().default(false),
  checkedAt: z.string(),
});
export type DiscoveryAdapterHealth = z.infer<typeof DiscoveryAdapterHealthSchema>;

/**
 * Adapter interface — Agent 1 implements concrete RSS / GDELT / API adapters.
 * Agents must not call paid discovery APIs without founder authorization.
 */
export interface DiscoveryAdapter {
  readonly id: string;
  readonly kind: DiscoverySourceKind;
  health(): Promise<DiscoveryAdapterHealth>;
  discover(input: {
    since?: string;
    until?: string;
    limit?: number;
    /** Explicit opt-in for any paid path; default false. */
    allowPaid?: boolean;
  }): Promise<{
    candidates: DiscoveryCandidate[];
    warnings: string[];
    costUsd?: number;
  }>;
}

/** Hook Agent 1 fills; Agent 3/5 consume for funnel metrics. */
export interface DiscoveryFunnelSnapshot {
  sourcesEnabled: number;
  sourcesHealthy: number;
  articlesDiscovered: number;
  articlesAccepted: number;
  articlesRejected: number;
  articlesDeduped: number;
}
