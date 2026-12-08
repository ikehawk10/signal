/**
 * Shared Lab V2 tool argument Zod schemas (host enforcement + director parse).
 * Constraints come from LAB_V2_DIRECTOR_CONSTRAINTS / LAB_V2_BOUNDS — keep in sync
 * with OpenAI formats in director-schema.ts.
 */
import {
  PrimaryConnectorIdSchema,
  SlotPolicySchema,
} from "@signal/domain";
import { z } from "zod";
import {
  LAB_V2_BOUNDS,
  LAB_V2_DIRECTOR_CONSTRAINTS as C,
} from "./constants.js";

export const ProposeQuestionsArgsSchema = z.object({
  questions: z
    .array(
      z.object({
        id: z.string().min(C.questionIdMinLength),
        text: z.string().min(C.questionTextMinLength),
        intent: z.enum([
          "primary_document",
          "dated_fact",
          "independent_corroboration",
          "counterevidence",
          "historical_analogue",
          "entity_clarify",
        ]),
        successCriteria: z.string().min(C.successCriteriaMinLength),
        domainHints: z.array(z.string()).default([]),
        weight: z.number().min(C.weightMin).max(C.weightMax).default(0.5),
      }),
    )
    .min(C.questionsMinItems)
    .max(LAB_V2_BOUNDS.maxQuestions),
});

export const SearchWebArgsSchema = z.object({
  query: z.string().min(C.queryMinLength),
  questionIds: z.array(z.string()).min(C.questionIdsMinItems),
  includeDomains: z.array(z.string()).default([]),
  excludeDomains: z.array(z.string()).default([]),
  /** OpenAI strict schemas emit null for unused optionals. */
  recencyDays: z
    .number()
    .int()
    .positive()
    .nullish(),
  maxResults: z
    .number()
    .int()
    .min(C.maxResultsMin)
    .max(C.maxResultsMax)
    .default(5),
});

export const DiscoverPrimaryArgsSchema = z.object({
  connectorId: PrimaryConnectorIdSchema,
  questionIds: z.array(z.string()).min(C.questionIdsMinItems),
  eventHints: z
    .object({
      titles: z.array(z.string()).optional(),
      entities: z.array(z.string()).optional(),
      tickers: z.array(z.string()).optional(),
    })
    .default({}),
});

export const ExtractContentArgsSchema = z.object({
  /** Runtime URL check — OpenAI strict format list has no `uri`/`url`. */
  url: z.string().url(),
  questionIds: z.array(z.string()).min(C.questionIdsMinItems),
  maxChars: z
    .number()
    .int()
    .positive()
    .max(LAB_V2_BOUNDS.maxExtractChars)
    .default(8000),
});

export const RankAndIntakeArgsSchema = z.object({
  candidateIds: z.array(z.string()).min(C.candidateIdsMinItems),
  slotPolicy: SlotPolicySchema.default({
    reservePrimary: 1,
    reserveIndependent: 2,
    maxTotal: 12,
  }),
});

export const EvaluateEvidenceArgsSchema = z.object({
  questionId: z.string().min(C.questionIdMinLength),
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
        id: z.string().min(C.claimIdMinLength),
        text: z.string().min(C.claimTextMinLength),
        kind: z
          .enum(["fact", "attribution", "interpretation", "forecast"])
          .default("fact"),
        consequential: z.boolean().default(true),
        sourceIds: z.array(z.string()).default([]),
        allowAuthoritativePrimary: z.boolean().default(true),
      }),
    )
    .min(C.claimsMinItems),
});

export const WriteNarrativeArgsSchema = z.object({
  headline: z.string().min(C.headlineMinLength),
  body: z.string().min(C.bodyMinLength),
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
  rationale: z.string().min(C.stopRationaleMinLength),
  /**
   * hold — explicit editorial HOLD; allowed with open/partial mandatory intents.
   * complete — investigation finished; primary + corroboration intents must be terminal.
   */
  decision: z.enum(["hold", "complete"]).default("complete"),
  /** Question ids left unresolved when decision=hold (preserved in diagnostics). */
  unresolvedQuestionIds: z.array(z.string()).default([]),
});
