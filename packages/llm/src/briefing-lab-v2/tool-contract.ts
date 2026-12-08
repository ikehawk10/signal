/**
 * Single source of truth for Lab V2 director tool names, Zod arg schemas,
 * and OpenAI strict JSON Schema fragments (aligned constraints where supported).
 */
import {
  PrimaryConnectorIdSchema,
  SlotPolicySchema,
} from "@signal/domain";
import { z } from "zod";
import { LAB_V2_BOUNDS } from "./constants.js";

export const LAB_V2_TOOL_NAMES = [
  "propose_questions",
  "search_web",
  "discover_primary",
  "extract_content",
  "rank_and_intake",
  "evaluate_evidence",
  "verify_claims",
  "write_narrative",
  "stop",
] as const;

export type LabV2ToolName = (typeof LAB_V2_TOOL_NAMES)[number];

const QUESTION_INTENT_ENUM = [
  "primary_document",
  "dated_fact",
  "independent_corroboration",
  "counterevidence",
  "historical_analogue",
  "entity_clarify",
] as const;

const CONNECTOR_ENUM = [
  "federal_reserve",
  "sec_edgar",
  "arxiv",
  "congress_gov",
] as const;

/** Shared numeric/string bounds — mirrored into Zod + OpenAI JSON where supported. */
export const LAB_V2_TOOL_CONSTRAINTS = {
  propose_questions: {
    questionsMin: 1,
    questionsMax: LAB_V2_BOUNDS.maxQuestions,
    textMin: 8,
    successCriteriaMin: 8,
    idMin: 1,
    weightMin: 0,
    weightMax: 1,
  },
  search_web: {
    queryMin: 3,
    questionIdsMin: 1,
    maxResultsMin: 1,
    maxResultsMax: 5,
  },
  discover_primary: {
    questionIdsMin: 1,
  },
  extract_content: {
    questionIdsMin: 1,
    maxCharsMin: 1,
    maxCharsMax: LAB_V2_BOUNDS.maxExtractChars,
    /** format:uri not reliably in OpenAI strict subset — Zod enforces URL. */
    urlRuntimeOnly: true as const,
  },
  rank_and_intake: {
    candidateIdsMin: 1,
  },
  evaluate_evidence: {
    questionIdMin: 1,
  },
  verify_claims: {
    claimsMin: 1,
    claimIdMin: 1,
    claimTextMin: 1,
  },
  write_narrative: {
    headlineMin: 1,
    bodyMin: 24,
  },
  stop: {
    rationaleMin: 1,
  },
} as const;

const stringArrayJson = {
  type: "array",
  items: { type: "string" },
} as const;

function stringMin(minLength: number) {
  return { type: "string", minLength } as const;
}

function intRange(minimum: number, maximum?: number) {
  return maximum == null
    ? ({ type: "integer", minimum } as const)
    : ({ type: "integer", minimum, maximum } as const);
}

// --- Zod arg schemas (runtime source of truth for execution) ---

export const ProposeQuestionsArgsSchema = z.object({
  questions: z
    .array(
      z.object({
        id: z.string().min(LAB_V2_TOOL_CONSTRAINTS.propose_questions.idMin),
        text: z.string().min(LAB_V2_TOOL_CONSTRAINTS.propose_questions.textMin),
        intent: z.enum(QUESTION_INTENT_ENUM),
        successCriteria: z
          .string()
          .min(LAB_V2_TOOL_CONSTRAINTS.propose_questions.successCriteriaMin),
        domainHints: z.array(z.string()).default([]),
        weight: z
          .number()
          .min(LAB_V2_TOOL_CONSTRAINTS.propose_questions.weightMin)
          .max(LAB_V2_TOOL_CONSTRAINTS.propose_questions.weightMax)
          .default(0.5),
      }),
    )
    .min(LAB_V2_TOOL_CONSTRAINTS.propose_questions.questionsMin)
    .max(LAB_V2_TOOL_CONSTRAINTS.propose_questions.questionsMax),
});

export const SearchWebArgsSchema = z.object({
  query: z.string().min(LAB_V2_TOOL_CONSTRAINTS.search_web.queryMin),
  questionIds: z
    .array(z.string())
    .min(LAB_V2_TOOL_CONSTRAINTS.search_web.questionIdsMin),
  includeDomains: z.array(z.string()).default([]),
  excludeDomains: z.array(z.string()).default([]),
  recencyDays: z.number().int().positive().nullish(),
  maxResults: z
    .number()
    .int()
    .min(LAB_V2_TOOL_CONSTRAINTS.search_web.maxResultsMin)
    .max(LAB_V2_TOOL_CONSTRAINTS.search_web.maxResultsMax)
    .default(5),
});

export const DiscoverPrimaryArgsSchema = z.object({
  connectorId: PrimaryConnectorIdSchema,
  questionIds: z
    .array(z.string())
    .min(LAB_V2_TOOL_CONSTRAINTS.discover_primary.questionIdsMin),
  eventHints: z
    .object({
      titles: z.array(z.string()).default([]),
      entities: z.array(z.string()).default([]),
      tickers: z.array(z.string()).default([]),
    })
    .default({ titles: [], entities: [], tickers: [] }),
});

export const ExtractContentArgsSchema = z.object({
  url: z.string().url(),
  questionIds: z
    .array(z.string())
    .min(LAB_V2_TOOL_CONSTRAINTS.extract_content.questionIdsMin),
  maxChars: z
    .number()
    .int()
    .min(LAB_V2_TOOL_CONSTRAINTS.extract_content.maxCharsMin)
    .max(LAB_V2_TOOL_CONSTRAINTS.extract_content.maxCharsMax)
    .default(8000),
});

export const RankAndIntakeArgsSchema = z.object({
  candidateIds: z
    .array(z.string())
    .min(LAB_V2_TOOL_CONSTRAINTS.rank_and_intake.candidateIdsMin),
  slotPolicy: SlotPolicySchema.default({
    reservePrimary: 1,
    reserveIndependent: 2,
    maxTotal: 12,
  }),
});

export const EvaluateEvidenceArgsSchema = z.object({
  questionId: z
    .string()
    .min(LAB_V2_TOOL_CONSTRAINTS.evaluate_evidence.questionIdMin),
  status: z.enum(["answered", "partial", "blocked", "unanswerable"]),
  supportingDocIds: z.array(z.string()).default([]),
  rationale: z.string().default(""),
  nextHint: z
    .object({
      tool: z.string().default(""),
      domains: z.array(z.string()).default([]),
      queryFragment: z.string().default(""),
    })
    .nullish(),
});

export const VerifyClaimsArgsSchema = z.object({
  claims: z
    .array(
      z.object({
        id: z.string().min(LAB_V2_TOOL_CONSTRAINTS.verify_claims.claimIdMin),
        text: z.string().min(LAB_V2_TOOL_CONSTRAINTS.verify_claims.claimTextMin),
        kind: z
          .enum(["fact", "attribution", "interpretation", "forecast"])
          .default("fact"),
        consequential: z.boolean().default(true),
        sourceIds: z.array(z.string()).default([]),
        allowAuthoritativePrimary: z.boolean().default(true),
      }),
    )
    .min(LAB_V2_TOOL_CONSTRAINTS.verify_claims.claimsMin),
});

export const WriteNarrativeArgsSchema = z.object({
  headline: z.string().min(LAB_V2_TOOL_CONSTRAINTS.write_narrative.headlineMin),
  body: z.string().min(LAB_V2_TOOL_CONSTRAINTS.write_narrative.bodyMin),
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
  rationale: z.string().min(LAB_V2_TOOL_CONSTRAINTS.stop.rationaleMin),
});

// --- OpenAI JSON arg fragments (aligned mins/maxes; URL stays runtime-only) ---

const proposeQuestionsArgsJson = {
  type: "object",
  additionalProperties: false,
  required: ["questions"],
  properties: {
    questions: {
      type: "array",
      minItems: LAB_V2_TOOL_CONSTRAINTS.propose_questions.questionsMin,
      maxItems: LAB_V2_TOOL_CONSTRAINTS.propose_questions.questionsMax,
      items: {
        type: "object",
        additionalProperties: false,
        required: [
          "id",
          "text",
          "intent",
          "successCriteria",
          "domainHints",
          "weight",
        ],
        properties: {
          id: stringMin(LAB_V2_TOOL_CONSTRAINTS.propose_questions.idMin),
          text: stringMin(LAB_V2_TOOL_CONSTRAINTS.propose_questions.textMin),
          intent: { type: "string", enum: [...QUESTION_INTENT_ENUM] },
          successCriteria: stringMin(
            LAB_V2_TOOL_CONSTRAINTS.propose_questions.successCriteriaMin,
          ),
          domainHints: stringArrayJson,
          weight: {
            type: "number",
            minimum: LAB_V2_TOOL_CONSTRAINTS.propose_questions.weightMin,
            maximum: LAB_V2_TOOL_CONSTRAINTS.propose_questions.weightMax,
          },
        },
      },
    },
  },
} as const;

const searchWebArgsJson = {
  type: "object",
  additionalProperties: false,
  required: [
    "query",
    "questionIds",
    "includeDomains",
    "excludeDomains",
    "recencyDays",
    "maxResults",
  ],
  properties: {
    query: stringMin(LAB_V2_TOOL_CONSTRAINTS.search_web.queryMin),
    questionIds: {
      type: "array",
      minItems: LAB_V2_TOOL_CONSTRAINTS.search_web.questionIdsMin,
      items: { type: "string" },
    },
    includeDomains: stringArrayJson,
    excludeDomains: stringArrayJson,
    recencyDays: {
      anyOf: [{ type: "integer", minimum: 1 }, { type: "null" }],
    },
    maxResults: intRange(
      LAB_V2_TOOL_CONSTRAINTS.search_web.maxResultsMin,
      LAB_V2_TOOL_CONSTRAINTS.search_web.maxResultsMax,
    ),
  },
} as const;

const discoverPrimaryArgsJson = {
  type: "object",
  additionalProperties: false,
  required: ["connectorId", "questionIds", "eventHints"],
  properties: {
    connectorId: { type: "string", enum: [...CONNECTOR_ENUM] },
    questionIds: {
      type: "array",
      minItems: LAB_V2_TOOL_CONSTRAINTS.discover_primary.questionIdsMin,
      items: { type: "string" },
    },
    eventHints: {
      type: "object",
      additionalProperties: false,
      required: ["titles", "entities", "tickers"],
      properties: {
        titles: stringArrayJson,
        entities: stringArrayJson,
        tickers: stringArrayJson,
      },
    },
  },
} as const;

const extractContentArgsJson = {
  type: "object",
  additionalProperties: false,
  required: ["url", "questionIds", "maxChars"],
  properties: {
    // Runtime Zod .url() — OpenAI strict subset is unreliable for format:uri.
    url: stringMin(1),
    questionIds: {
      type: "array",
      minItems: LAB_V2_TOOL_CONSTRAINTS.extract_content.questionIdsMin,
      items: { type: "string" },
    },
    maxChars: intRange(
      LAB_V2_TOOL_CONSTRAINTS.extract_content.maxCharsMin,
      LAB_V2_TOOL_CONSTRAINTS.extract_content.maxCharsMax,
    ),
  },
} as const;

const rankAndIntakeArgsJson = {
  type: "object",
  additionalProperties: false,
  required: ["candidateIds", "slotPolicy"],
  properties: {
    candidateIds: {
      type: "array",
      minItems: LAB_V2_TOOL_CONSTRAINTS.rank_and_intake.candidateIdsMin,
      items: { type: "string" },
    },
    slotPolicy: {
      type: "object",
      additionalProperties: false,
      required: ["reservePrimary", "reserveIndependent", "maxTotal"],
      properties: {
        reservePrimary: { type: "integer", minimum: 0 },
        reserveIndependent: { type: "integer", minimum: 0 },
        maxTotal: { type: "integer", minimum: 1, maximum: 20 },
      },
    },
  },
} as const;

const evaluateEvidenceArgsJson = {
  type: "object",
  additionalProperties: false,
  required: [
    "questionId",
    "status",
    "supportingDocIds",
    "rationale",
    "nextHint",
  ],
  properties: {
    questionId: stringMin(
      LAB_V2_TOOL_CONSTRAINTS.evaluate_evidence.questionIdMin,
    ),
    status: {
      type: "string",
      enum: ["answered", "partial", "blocked", "unanswerable"],
    },
    supportingDocIds: stringArrayJson,
    rationale: { type: "string" },
    nextHint: {
      anyOf: [
        {
          type: "object",
          additionalProperties: false,
          required: ["tool", "domains", "queryFragment"],
          properties: {
            tool: { type: "string" },
            domains: stringArrayJson,
            queryFragment: { type: "string" },
          },
        },
        { type: "null" },
      ],
    },
  },
} as const;

const verifyClaimsArgsJson = {
  type: "object",
  additionalProperties: false,
  required: ["claims"],
  properties: {
    claims: {
      type: "array",
      minItems: LAB_V2_TOOL_CONSTRAINTS.verify_claims.claimsMin,
      items: {
        type: "object",
        additionalProperties: false,
        required: [
          "id",
          "text",
          "kind",
          "consequential",
          "sourceIds",
          "allowAuthoritativePrimary",
        ],
        properties: {
          id: stringMin(LAB_V2_TOOL_CONSTRAINTS.verify_claims.claimIdMin),
          text: stringMin(LAB_V2_TOOL_CONSTRAINTS.verify_claims.claimTextMin),
          kind: {
            type: "string",
            enum: ["fact", "attribution", "interpretation", "forecast"],
          },
          consequential: { type: "boolean" },
          sourceIds: stringArrayJson,
          allowAuthoritativePrimary: { type: "boolean" },
        },
      },
    },
  },
} as const;

const writeNarrativeArgsJson = {
  type: "object",
  additionalProperties: false,
  required: ["headline", "body", "claimLedger", "uncertaintyNotes"],
  properties: {
    headline: stringMin(LAB_V2_TOOL_CONSTRAINTS.write_narrative.headlineMin),
    body: stringMin(LAB_V2_TOOL_CONSTRAINTS.write_narrative.bodyMin),
    claimLedger: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "text", "sourceIds", "epistemic"],
        properties: {
          id: { type: "string" },
          text: { type: "string" },
          sourceIds: stringArrayJson,
          epistemic: {
            type: "string",
            enum: [
              "fact",
              "attribution",
              "interpretation",
              "forecast",
              "dispute",
            ],
          },
        },
      },
    },
    uncertaintyNotes: stringArrayJson,
  },
} as const;

const stopArgsJson = {
  type: "object",
  additionalProperties: false,
  required: ["rationale"],
  properties: {
    rationale: stringMin(LAB_V2_TOOL_CONSTRAINTS.stop.rationaleMin),
  },
} as const;

export type LabV2ToolContractEntry = {
  name: LabV2ToolName;
  zodArgs: z.ZodTypeAny;
  jsonArgs: Record<string, unknown>;
};

/** Registry — sole enumeration of tools for director schema + Zod union. */
export const LAB_V2_TOOL_CONTRACT: readonly LabV2ToolContractEntry[] = [
  {
    name: "propose_questions",
    zodArgs: ProposeQuestionsArgsSchema,
    jsonArgs: proposeQuestionsArgsJson as unknown as Record<string, unknown>,
  },
  {
    name: "search_web",
    zodArgs: SearchWebArgsSchema,
    jsonArgs: searchWebArgsJson as unknown as Record<string, unknown>,
  },
  {
    name: "discover_primary",
    zodArgs: DiscoverPrimaryArgsSchema,
    jsonArgs: discoverPrimaryArgsJson as unknown as Record<string, unknown>,
  },
  {
    name: "extract_content",
    zodArgs: ExtractContentArgsSchema,
    jsonArgs: extractContentArgsJson as unknown as Record<string, unknown>,
  },
  {
    name: "rank_and_intake",
    zodArgs: RankAndIntakeArgsSchema,
    jsonArgs: rankAndIntakeArgsJson as unknown as Record<string, unknown>,
  },
  {
    name: "evaluate_evidence",
    zodArgs: EvaluateEvidenceArgsSchema,
    jsonArgs: evaluateEvidenceArgsJson as unknown as Record<string, unknown>,
  },
  {
    name: "verify_claims",
    zodArgs: VerifyClaimsArgsSchema,
    jsonArgs: verifyClaimsArgsJson as unknown as Record<string, unknown>,
  },
  {
    name: "write_narrative",
    zodArgs: WriteNarrativeArgsSchema,
    jsonArgs: writeNarrativeArgsJson as unknown as Record<string, unknown>,
  },
  {
    name: "stop",
    zodArgs: StopArgsSchema,
    jsonArgs: stopArgsJson as unknown as Record<string, unknown>,
  },
] as const;

export function labV2ToolContractByName(
  name: string,
): LabV2ToolContractEntry | undefined {
  return LAB_V2_TOOL_CONTRACT.find((t) => t.name === name);
}
