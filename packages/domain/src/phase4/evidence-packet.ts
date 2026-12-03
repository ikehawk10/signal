import { z } from "zod";
import { ResearchProviderIdSchema } from "./research.js";

/**
 * Phase 4 — Evidence packet (Agent 2 produces; Agent 4 consumes; Agent 5 owns schema).
 * Analysis models must consume packets, not unstructured headline dumps.
 */

export const SourceClassSchema = z.enum([
  "primary",
  "secondary",
  "wire",
  "opinion",
  "dataset",
  "transcript",
  "unknown",
]);
export type SourceClass = z.infer<typeof SourceClassSchema>;

export const EvidenceExcerptSchema = z.object({
  id: z.string().min(1),
  sourceDocumentId: z.string().min(1),
  text: z.string().min(1),
  /** Character or paragraph locator within source when available. */
  location: z.string().optional(),
  retrievedAt: z.string(),
  supportsClaimIds: z.array(z.string()).default([]),
  conflictsClaimIds: z.array(z.string()).default([]),
});
export type EvidenceExcerpt = z.infer<typeof EvidenceExcerptSchema>;

export const EvidenceDocumentSchema = z.object({
  id: z.string().min(1),
  url: z.string().url(),
  title: z.string().default(""),
  publisher: z.string().default(""),
  publishedAt: z.string().optional(),
  retrievedAt: z.string(),
  sourceClass: SourceClassSchema.default("unknown"),
  independenceGroup: z.string().optional(),
  /** Syndicate fingerprint — shared value ⇒ not independent corroboration. */
  syndicateFingerprint: z.string().optional(),
  coverageMode: z
    .enum([
      "headline",
      "excerpt",
      "extended_excerpt",
      "full",
      "primary_document",
      "dataset",
      "transcript",
    ])
    .default("excerpt"),
  contentFingerprint: z.string().optional(),
  provider: ResearchProviderIdSchema.optional(),
  permissionNotes: z.string().optional(),
  /** True when the document came from a labeled fixture/demo connector corpus. */
  isFixture: z.boolean().optional(),
});
export type EvidenceDocument = z.infer<typeof EvidenceDocumentSchema>;

export const EvidenceSufficiencySchema = z.enum([
  "sufficient",
  "partial",
  "insufficient",
  "degraded",
]);
export type EvidenceSufficiency = z.infer<typeof EvidenceSufficiencySchema>;

export const EvidencePacketSchema = z.object({
  packetId: z.string().min(1),
  eventId: z.string().min(1),
  durableEventKey: z.string().optional(),
  researchObjectives: z.array(z.string()).default([]),
  queriesExecuted: z
    .array(
      z.object({
        id: z.string(),
        text: z.string(),
        objective: z.string(),
        resultCount: z.number().int().nonnegative().default(0),
      }),
    )
    .default([]),
  documents: z.array(EvidenceDocumentSchema).default([]),
  excerpts: z.array(EvidenceExcerptSchema).default([]),
  independenceNotes: z.array(z.string()).default([]),
  supportingEvidence: z.array(z.string()).default([]),
  conflictingEvidence: z.array(z.string()).default([]),
  historicalContext: z.array(z.string()).default([]),
  statistics: z
    .array(
      z.object({
        claim: z.string(),
        value: z.string(),
        asOf: z.string().optional(),
        sourceDocumentId: z.string().optional(),
        outdatedRisk: z.boolean().default(false),
      }),
    )
    .default([]),
  unresolvedQuestions: z.array(z.string()).default([]),
  sufficiency: EvidenceSufficiencySchema.default("insufficient"),
  primarySourceCoverage: z.boolean().default(false),
  independentSourceCount: z.number().int().nonnegative().default(0),
  researchCostUsd: z.number().nonnegative().default(0),
  researchLatencyMs: z.number().nonnegative().default(0),
  cacheHit: z.boolean().default(false),
  workflowVersion: z.string().default("phase4-v1"),
  createdAt: z.string(),
  /** Explicit degraded research vs fully researched intelligence. */
  coverageLabel: z
    .enum(["fully_researched", "partial_research", "discovery_only", "fixture"])
    .default("discovery_only"),
});
export type EvidencePacket = z.infer<typeof EvidencePacketSchema>;

/** Empty packet for discovery-only / failed research — never invent evidence. */
export function emptyEvidencePacket(input: {
  packetId: string;
  eventId: string;
  createdAt?: string;
  coverageLabel?: EvidencePacket["coverageLabel"];
}): EvidencePacket {
  return EvidencePacketSchema.parse({
    packetId: input.packetId,
    eventId: input.eventId,
    createdAt: input.createdAt ?? new Date().toISOString(),
    coverageLabel: input.coverageLabel ?? "discovery_only",
    sufficiency: "insufficient",
  });
}
