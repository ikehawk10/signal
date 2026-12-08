/**
 * Lab V2 investigative director structured-output schemas.
 *
 * OpenAI Responses `strict:true` requires:
 * - root type object (not top-level anyOf)
 * - additionalProperties:false on every object
 * - every properties key listed in required
 * - nested anyOf for tool-specific args (not open dictionaries)
 */
import { z } from "zod";
import {
  assertOpenAiStrictCompatible,
  toOpenAiStrictSchema,
} from "../analysis-json-schema.js";
import {
  DiscoverPrimaryArgsSchema,
  EvaluateEvidenceArgsSchema,
  ExtractContentArgsSchema,
  ProposeQuestionsArgsSchema,
  RankAndIntakeArgsSchema,
  SearchWebArgsSchema,
  StopArgsSchema,
  VerifyClaimsArgsSchema,
  WriteNarrativeArgsSchema,
} from "./tool-args.js";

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

const stringArray = { type: "array", items: { type: "string" } } as const;

const proposeQuestionsArgsFormat = {
  type: "object",
  additionalProperties: false,
  required: ["questions"],
  properties: {
    questions: {
      type: "array",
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
          id: { type: "string" },
          text: { type: "string" },
          intent: { type: "string", enum: [...QUESTION_INTENT_ENUM] },
          successCriteria: { type: "string" },
          domainHints: stringArray,
          weight: { type: "number" },
        },
      },
    },
  },
} as const;

const searchWebArgsFormat = {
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
    query: { type: "string" },
    questionIds: stringArray,
    includeDomains: stringArray,
    excludeDomains: stringArray,
    recencyDays: { type: ["integer", "null"] },
    maxResults: { type: "integer" },
  },
} as const;

const discoverPrimaryArgsFormat = {
  type: "object",
  additionalProperties: false,
  required: ["connectorId", "questionIds", "eventHints"],
  properties: {
    connectorId: { type: "string", enum: [...CONNECTOR_ENUM] },
    questionIds: stringArray,
    eventHints: {
      type: "object",
      additionalProperties: false,
      required: ["titles", "entities", "tickers"],
      properties: {
        titles: stringArray,
        entities: stringArray,
        tickers: stringArray,
      },
    },
  },
} as const;

const extractContentArgsFormat = {
  type: "object",
  additionalProperties: false,
  required: ["url", "questionIds", "maxChars"],
  properties: {
    url: { type: "string" },
    questionIds: stringArray,
    maxChars: { type: "integer" },
  },
} as const;

const rankAndIntakeArgsFormat = {
  type: "object",
  additionalProperties: false,
  required: ["candidateIds", "slotPolicy"],
  properties: {
    candidateIds: stringArray,
    slotPolicy: {
      type: "object",
      additionalProperties: false,
      required: ["reservePrimary", "reserveIndependent", "maxTotal"],
      properties: {
        reservePrimary: { type: "integer" },
        reserveIndependent: { type: "integer" },
        maxTotal: { type: "integer" },
      },
    },
  },
} as const;

const evaluateEvidenceArgsFormat = {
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
    questionId: { type: "string" },
    status: {
      type: "string",
      enum: ["answered", "partial", "blocked", "unanswerable"],
    },
    supportingDocIds: stringArray,
    rationale: { type: "string" },
    nextHint: {
      anyOf: [
        {
          type: "object",
          additionalProperties: false,
          required: ["tool", "domains", "queryFragment"],
          properties: {
            tool: { type: "string" },
            domains: stringArray,
            queryFragment: { type: "string" },
          },
        },
        { type: "null" },
      ],
    },
  },
} as const;

const verifyClaimsArgsFormat = {
  type: "object",
  additionalProperties: false,
  required: ["claims"],
  properties: {
    claims: {
      type: "array",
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
          id: { type: "string" },
          text: { type: "string" },
          kind: {
            type: "string",
            enum: ["fact", "attribution", "interpretation", "forecast"],
          },
          consequential: { type: "boolean" },
          sourceIds: stringArray,
          allowAuthoritativePrimary: { type: "boolean" },
        },
      },
    },
  },
} as const;

const writeNarrativeArgsFormat = {
  type: "object",
  additionalProperties: false,
  required: ["headline", "body", "claimLedger", "uncertaintyNotes"],
  properties: {
    headline: { type: "string" },
    body: { type: "string" },
    claimLedger: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "text", "sourceIds", "epistemic"],
        properties: {
          id: { type: "string" },
          text: { type: "string" },
          sourceIds: stringArray,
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
    uncertaintyNotes: stringArray,
  },
} as const;

const stopArgsFormat = {
  type: "object",
  additionalProperties: false,
  required: ["rationale"],
  properties: {
    rationale: { type: "string" },
  },
} as const;

/** Per-tool args formats (OpenAI nested anyOf branches). */
export const LAB_V2_DIRECTOR_ARGS_FORMATS = {
  propose_questions: proposeQuestionsArgsFormat,
  search_web: searchWebArgsFormat,
  discover_primary: discoverPrimaryArgsFormat,
  extract_content: extractContentArgsFormat,
  rank_and_intake: rankAndIntakeArgsFormat,
  evaluate_evidence: evaluateEvidenceArgsFormat,
  verify_claims: verifyClaimsArgsFormat,
  write_narrative: writeNarrativeArgsFormat,
  stop: stopArgsFormat,
} as const;

const DIRECTOR_FORMAT_BASE = {
  type: "object",
  additionalProperties: false,
  required: ["tool", "args", "rationale"],
  properties: {
    tool: {
      type: "string",
      enum: [
        "propose_questions",
        "search_web",
        "discover_primary",
        "extract_content",
        "rank_and_intake",
        "evaluate_evidence",
        "verify_claims",
        "write_narrative",
        "stop",
      ],
    },
    args: {
      anyOf: Object.values(LAB_V2_DIRECTOR_ARGS_FORMATS),
    },
    rationale: { type: "string" },
  },
} as const;

/**
 * Provider-facing director schema (OpenAI strict-compatible).
 * Root remains an object; tool-specific args use nested anyOf.
 */
export const LAB_V2_DIRECTOR_FORMAT = toOpenAiStrictSchema(
  DIRECTOR_FORMAT_BASE as unknown as Record<string, unknown>,
);

/** Fail closed before any paid director call if schema drifts from OpenAI rules. */
export function assertLabV2DirectorFormatOpenAiCompatible(
  schema: Record<string, unknown> = LAB_V2_DIRECTOR_FORMAT,
): void {
  assertOpenAiStrictCompatible(schema);
}

/** Typed director decision — args validated per tool (not open records). */
const rationaleField = z.string().default("");

export const LabV2DirectorDecisionSchema = z.discriminatedUnion("tool", [
  z.object({
    tool: z.literal("propose_questions"),
    args: ProposeQuestionsArgsSchema,
    rationale: rationaleField,
  }),
  z.object({
    tool: z.literal("search_web"),
    args: SearchWebArgsSchema,
    rationale: rationaleField,
  }),
  z.object({
    tool: z.literal("discover_primary"),
    args: DiscoverPrimaryArgsSchema,
    rationale: rationaleField,
  }),
  z.object({
    tool: z.literal("extract_content"),
    args: ExtractContentArgsSchema,
    rationale: rationaleField,
  }),
  z.object({
    tool: z.literal("rank_and_intake"),
    args: RankAndIntakeArgsSchema,
    rationale: rationaleField,
  }),
  z.object({
    tool: z.literal("evaluate_evidence"),
    args: EvaluateEvidenceArgsSchema,
    rationale: rationaleField,
  }),
  z.object({
    tool: z.literal("verify_claims"),
    args: VerifyClaimsArgsSchema,
    rationale: rationaleField,
  }),
  z.object({
    tool: z.literal("write_narrative"),
    args: WriteNarrativeArgsSchema,
    rationale: rationaleField,
  }),
  z.object({
    tool: z.literal("stop"),
    args: StopArgsSchema,
    rationale: rationaleField,
  }),
]);

export type LabV2DirectorDecision = z.infer<typeof LabV2DirectorDecisionSchema>;
