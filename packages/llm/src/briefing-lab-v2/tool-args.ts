/**
 * Shared Lab V2 tool argument Zod schemas (host enforcement + director parse).
 */
import {
  PrimaryConnectorIdSchema,
  SlotPolicySchema,
} from "@signal/domain";
import { z } from "zod";
import { LAB_V2_BOUNDS } from "./constants.js";

export const ProposeQuestionsArgsSchema = z.object({
  questions: z
    .array(
      z.object({
        id: z.string().min(1),
        text: z.string().min(8),
        intent: z.enum([
          "primary_document",
          "dated_fact",
          "independent_corroboration",
          "counterevidence",
          "historical_analogue",
          "entity_clarify",
        ]),
        successCriteria: z.string().min(8),
        domainHints: z.array(z.string()).default([]),
        weight: z.number().min(0).max(1).default(0.5),
      }),
    )
    .min(1)
    .max(LAB_V2_BOUNDS.maxQuestions),
});

export const SearchWebArgsSchema = z.object({
  query: z.string().min(3),
  questionIds: z.array(z.string()).min(1),
  includeDomains: z.array(z.string()).default([]),
  excludeDomains: z.array(z.string()).default([]),
  /** OpenAI strict schemas emit null for unused optionals. */
  recencyDays: z.number().int().positive().nullish(),
  maxResults: z.number().int().min(1).max(5).default(5),
});

export const DiscoverPrimaryArgsSchema = z.object({
  connectorId: PrimaryConnectorIdSchema,
  questionIds: z.array(z.string()).min(1),
  eventHints: z
    .object({
      titles: z.array(z.string()).optional(),
      entities: z.array(z.string()).optional(),
      tickers: z.array(z.string()).optional(),
    })
    .default({}),
});

export const ExtractContentArgsSchema = z.object({
  url: z.string().url(),
  questionIds: z.array(z.string()).min(1),
  maxChars: z
    .number()
    .int()
    .positive()
    .max(LAB_V2_BOUNDS.maxExtractChars)
    .default(8000),
});

export const RankAndIntakeArgsSchema = z.object({
  candidateIds: z.array(z.string()).min(1),
  slotPolicy: SlotPolicySchema.default({
    reservePrimary: 1,
    reserveIndependent: 2,
    maxTotal: 12,
  }),
});

export const EvaluateEvidenceArgsSchema = z.object({
  questionId: z.string().min(1),
  status: z.enum(["answered", "partial", "blocked", "unanswerable"]),
  supportingDocIds: z.array(z.string()).default([]),
  rationale: z.string().default(""),
  nextHint: z
    .object({
      tool: z.string().optional(),
      domains: z.array(z.string()).optional(),
      queryFragment: z.string().optional(),
    })
    .nullish(),
});

export const VerifyClaimsArgsSchema = z.object({
  claims: z
    .array(
      z.object({
        id: z.string().min(1),
        text: z.string().min(1),
        kind: z
          .enum(["fact", "attribution", "interpretation", "forecast"])
          .default("fact"),
        consequential: z.boolean().default(true),
        sourceIds: z.array(z.string()).default([]),
        allowAuthoritativePrimary: z.boolean().default(true),
      }),
    )
    .min(1),
});

export const WriteNarrativeArgsSchema = z.object({
  headline: z.string().min(1),
  body: z.string().min(24),
  claimLedger: z
    .array(
      z.object({
        id: z.string(),
        text: z.string(),
        sourceIds: z.array(z.string()).default([]),
        epistemic: z
          .enum(["fact", "attribution", "interpretation", "forecast", "dispute"])
          .default("fact"),
      }),
    )
    .default([]),
  uncertaintyNotes: z.array(z.string()).default([]),
});

export const StopArgsSchema = z.object({
  rationale: z.string().min(1),
});
