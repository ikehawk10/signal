/**
 * Briefing Lab V3 — staged Scope → Research → Dossier → Journalism → Verify.
 * Lab-only additive contracts. Does not change V1/V2 behavior.
 */
import { z } from "zod";
import { QuestionIntentSchema, QuestionStatusSchema } from "./briefing-lab-v2.js";

export const LabV3StageNameSchema = z.enum([
  "scope",
  "research",
  "dossier",
  "journalism",
  "verification",
  "edition",
]);
export type LabV3StageName = z.infer<typeof LabV3StageNameSchema>;

/** Per-stage capacity fences (host-enforced). */
export const LabV3StageBudgetSchema = z.object({
  maxToolCalls: z.number().int().nonnegative(),
  maxQueries: z.number().int().nonnegative(),
  maxExtracts: z.number().int().nonnegative(),
  maxDurationMs: z.number().int().nonnegative(),
  maxInferenceUsd: z.number().nonnegative(),
  reservedUsd: z.number().nonnegative().default(0),
});
export type LabV3StageBudget = z.infer<typeof LabV3StageBudgetSchema>;

export const LAB_V3_DEFAULT_STAGE_BUDGETS = {
  scope: {
    maxToolCalls: 0,
    maxQueries: 0,
    maxExtracts: 0,
    maxDurationMs: 15_000,
    maxInferenceUsd: 0.02,
    reservedUsd: 0.02,
  },
  research: {
    maxToolCalls: 8,
    maxQueries: 4,
    maxExtracts: 3,
    // Duration reallocated toward verification (many per-call assesses).
    maxDurationMs: 60_000,
    // Inference headroom moved to verification for ~26 semantic assesses.
    maxInferenceUsd: 0.16,
    reservedUsd: 0,
  },
  dossier: {
    maxToolCalls: 0,
    maxQueries: 0,
    maxExtracts: 0,
    maxDurationMs: 10_000,
    maxInferenceUsd: 0.02,
    reservedUsd: 0.02,
  },
  journalism: {
    maxToolCalls: 0,
    maxQueries: 0,
    maxExtracts: 0,
    maxDurationMs: 30_000,
    maxInferenceUsd: 0.05,
    reservedUsd: 0.05,
  },
  verification: {
    // One assess() ≈ one tool-shaped call; 7 claims + narrative + chunks +
    // per-source corroboration ≈ 26 calls, with headroom for retries refused by policy.
    maxToolCalls: 40,
    maxQueries: 0,
    maxExtracts: 0,
    maxDurationMs: 90_000,
    // Covers projected ~$0.104 actuals plus one conservative content-based
    // reserve so the final assess is not blocked by estimate > rem.
    maxInferenceUsd: 0.14,
    reservedUsd: 0.14,
  },
  edition: {
    maxToolCalls: 0,
    maxQueries: 0,
    maxExtracts: 0,
    maxDurationMs: 20_000,
    maxInferenceUsd: 0.05,
    reservedUsd: 0.05,
  },
} as const satisfies Record<string, LabV3StageBudget>;

export const LabV3RetrievalObjectiveSchema = z.object({
  questionId: z.string().min(1),
  intent: QuestionIntentSchema,
  text: z.string().min(8),
  successCriteria: z.string().min(8),
  domainHints: z.array(z.string()).default([]),
  /** Minimum distinct independence groups / domain families required before research may exit. */
  minIndependenceGroups: z.number().int().nonnegative().default(1),
  /** At least one paid/unpaid search attempt must target this question before exit when still open. */
  requireSearchAttempt: z.boolean().default(true),
  weight: z.number().min(0).max(1).default(0.5),
});
export type LabV3RetrievalObjective = z.infer<
  typeof LabV3RetrievalObjectiveSchema
>;

export const LabV3DiversityObligationSchema = z.object({
  /** Require a non-senate (or non-primary-only) family attempt when corr intent is open. */
  requireSecondaryOrIndependentFamily: z.boolean().default(true),
  minDistinctDomainFamilies: z.number().int().positive().default(2),
  /** Host refuses research-complete while remQ>0 and these intents remain open without a diversity attempt. */
  blockExitIntents: z
    .array(QuestionIntentSchema)
    .default(["primary_document", "independent_corroboration"]),
});
export type LabV3DiversityObligation = z.infer<
  typeof LabV3DiversityObligationSchema
>;

export const LabV3ResearchBriefSchema = z.object({
  storyId: z.string().min(1),
  headlineSeed: z.string().min(1),
  summarySeed: z.string().default(""),
  objectives: z.array(LabV3RetrievalObjectiveSchema).min(1).max(8),
  diversity: LabV3DiversityObligationSchema.default({}),
  stopRules: z.object({
    /** Research may complete only when diversity obligations are satisfied OR resources exhausted. */
    requireDiversityBeforeExit: z.boolean().default(true),
    allowHoldWhenUnusable: z.boolean().default(true),
  }),
  createdAt: z.string().datetime().optional(),
});
export type LabV3ResearchBrief = z.infer<typeof LabV3ResearchBriefSchema>;

export const LabV3DossierDocumentSchema = z.object({
  id: z.string().min(1),
  url: z.string().min(1),
  title: z.string().default(""),
  publisher: z.string().default(""),
  sourceClass: z.string().default("secondary"),
  independenceGroup: z.string().default("unknown"),
  domainFamily: z.string().default("unknown"),
  excerpt: z.string().default(""),
  quotations: z.array(z.string()).default([]),
  /** How the doc entered the dossier. */
  provenance: z.enum([
    "packet_intake",
    "extracted_retained",
    "candidate_snippet",
    "fixture",
  ]),
  questionIds: z.array(z.string()).default([]),
});
export type LabV3DossierDocument = z.infer<typeof LabV3DossierDocumentSchema>;

export const LabV3EvidenceDossierSchema = z.object({
  storyId: z.string().min(1),
  briefFingerprint: z.string().min(1),
  documents: z.array(LabV3DossierDocumentSchema).default([]),
  unresolvedQuestions: z
    .array(
      z.object({
        id: z.string(),
        intent: QuestionIntentSchema,
        status: QuestionStatusSchema,
        text: z.string(),
        rationale: z.string().optional(),
      }),
    )
    .default([]),
  contradictions: z.array(z.string()).default([]),
  gaps: z.array(z.string()).default([]),
  usableEvidence: z.boolean(),
  meaningfulSupportedEvidence: z.boolean(),
  diversitySatisfied: z.boolean(),
  domainFamilies: z.array(z.string()).default([]),
  independenceGroups: z.array(z.string()).default([]),
  researchNotes: z.array(z.string()).default([]),
});
export type LabV3EvidenceDossier = z.infer<typeof LabV3EvidenceDossierSchema>;

export const LabV3StoryDraftClaimSchema = z.object({
  id: z.string().min(1),
  text: z.string().min(1),
  consequential: z.boolean().default(true),
  /** Must reference dossier document ids — never invented. */
  sourceIds: z.array(z.string()).min(1),
  uncertain: z.boolean().default(false),
});
export type LabV3StoryDraftClaim = z.infer<typeof LabV3StoryDraftClaimSchema>;

export const LabV3StoryDraftSchema = z.object({
  headline: z.string().min(1),
  /** True when journalist rewrote the card headline because framing was unsubstantiated. */
  headlineRewritten: z.boolean().default(false),
  body: z.string().min(24),
  uncertaintyNotes: z.array(z.string()).default([]),
  claims: z.array(LabV3StoryDraftClaimSchema).default([]),
  /** Attribution-honest narrower scope vs original card framing. */
  narrowedScope: z.boolean().default(false),
});
export type LabV3StoryDraft = z.infer<typeof LabV3StoryDraftSchema>;

export const LabV3StageTraceSchema = z.object({
  stage: LabV3StageNameSchema,
  ok: z.boolean(),
  durationMs: z.number().nonnegative().default(0),
  notes: z.array(z.string()).default([]),
  spentUsd: z.number().nonnegative().default(0),
});
export type LabV3StageTrace = z.infer<typeof LabV3StageTraceSchema>;

export function domainFamilyFromUrl(url: string): string {
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
    if (host.endsWith("senate.gov") || host.includes(".senate.gov")) {
      return "us_senate";
    }
    if (host.endsWith("congress.gov")) return "us_congress";
    if (host.endsWith("reuters.com")) return "reuters";
    if (host.endsWith("apnews.com")) return "ap";
    if (host.endsWith("nytimes.com")) return "nyt";
    if (host.endsWith("cnbc.com")) return "cnbc";
    if (host.endsWith("nvidia.com")) return "nvidia";
    const parts = host.split(".");
    return parts.slice(-2).join(".");
  } catch {
    return "unknown";
  }
}
