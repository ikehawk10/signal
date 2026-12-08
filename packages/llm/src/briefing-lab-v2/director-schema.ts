/**
 * Lab V2 investigative director structured-output schemas.
 *
 * Single registry drives:
 * - OpenAI-strict provider schema (nested discriminated union: tool literal + args)
 * - Zod runtime decision schema (same tool↔args pairing)
 *
 * OpenAI Responses `strict:true` requires:
 * - root type object (not top-level anyOf)
 * - additionalProperties:false on every object
 * - every properties key listed in required
 * - nested anyOf for discriminated unions (not open dictionaries)
 */
import { AgentToolNameSchema, type AgentToolName } from "@signal/domain";
import { z } from "zod";
import {
  assertOpenAiStrictCompatible,
  toOpenAiStrictSchema,
} from "../analysis-json-schema.js";
import {
  LAB_V2_BOUNDS,
  LAB_V2_DIRECTOR_CONSTRAINTS as C,
} from "./constants.js";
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

const stringArrayMin = (minItems: number, maxItems?: number) => {
  const schema: Record<string, unknown> = {
    type: "array",
    items: { type: "string" },
    minItems,
  };
  if (maxItems != null) schema.maxItems = maxItems;
  return schema;
};

/** OpenAI-facing args formats — constraints aligned with Zod where supported. */
const proposeQuestionsArgsFormat = {
  type: "object",
  additionalProperties: false,
  required: ["questions"],
  properties: {
    questions: {
      type: "array",
      minItems: C.questionsMinItems,
      maxItems: LAB_V2_BOUNDS.maxQuestions,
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
          id: { type: "string", minLength: C.questionIdMinLength },
          text: { type: "string", minLength: C.questionTextMinLength },
          intent: { type: "string", enum: [...QUESTION_INTENT_ENUM] },
          successCriteria: {
            type: "string",
            minLength: C.successCriteriaMinLength,
          },
          domainHints: stringArray,
          weight: {
            type: "number",
            minimum: C.weightMin,
            maximum: C.weightMax,
          },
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
    query: { type: "string", minLength: C.queryMinLength },
    questionIds: stringArrayMin(C.questionIdsMinItems),
    includeDomains: stringArray,
    excludeDomains: stringArray,
    recencyDays: {
      anyOf: [
        {
          type: "integer",
          exclusiveMinimum: C.recencyDaysExclusiveMinimum,
        },
        { type: "null" },
      ],
    },
    maxResults: {
      type: "integer",
      minimum: C.maxResultsMin,
      maximum: C.maxResultsMax,
    },
  },
} as const;

const discoverPrimaryArgsFormat = {
  type: "object",
  additionalProperties: false,
  required: ["connectorId", "questionIds", "eventHints"],
  properties: {
    connectorId: { type: "string", enum: [...CONNECTOR_ENUM] },
    questionIds: stringArrayMin(C.questionIdsMinItems),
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
    // URL shape enforced at runtime (Zod .url()); OpenAI format enum has no uri.
    url: { type: "string", minLength: 1 },
    questionIds: stringArrayMin(C.questionIdsMinItems),
    maxChars: {
      type: "integer",
      exclusiveMinimum: C.maxCharsExclusiveMinimum,
      maximum: LAB_V2_BOUNDS.maxExtractChars,
    },
  },
} as const;

const rankAndIntakeArgsFormat = {
  type: "object",
  additionalProperties: false,
  required: ["candidateIds", "slotPolicy"],
  properties: {
    candidateIds: stringArrayMin(C.candidateIdsMinItems),
    slotPolicy: {
      type: "object",
      additionalProperties: false,
      required: ["reservePrimary", "reserveIndependent", "maxTotal"],
      properties: {
        reservePrimary: {
          type: "integer",
          minimum: C.slotReserveMin,
        },
        reserveIndependent: {
          type: "integer",
          minimum: C.slotReserveMin,
        },
        maxTotal: {
          type: "integer",
          minimum: C.slotMaxTotalMin,
          maximum: C.slotMaxTotalMax,
        },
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
    questionId: { type: "string", minLength: C.questionIdMinLength },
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
      minItems: C.claimsMinItems,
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
          id: { type: "string", minLength: C.claimIdMinLength },
          text: { type: "string", minLength: C.claimTextMinLength },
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
    headline: { type: "string", minLength: C.headlineMinLength },
    body: { type: "string", minLength: C.bodyMinLength },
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
  required: ["rationale", "decision", "unresolvedQuestionIds"],
  properties: {
    rationale: { type: "string", minLength: C.stopRationaleMinLength },
    decision: { type: "string", enum: ["hold", "complete"] },
    unresolvedQuestionIds: stringArray,
  },
} as const;

type DirectorToolContract = {
  tool: AgentToolName;
  argsFormat: Record<string, unknown>;
  argsZod: z.ZodTypeAny;
};

/**
 * Single registry: tool name ↔ OpenAI args format ↔ Zod args schema.
 * Provider schema and runtime parse both derive from this list.
 */
export const LAB_V2_DIRECTOR_TOOL_CONTRACTS: readonly DirectorToolContract[] = [
  {
    tool: "propose_questions",
    argsFormat: proposeQuestionsArgsFormat as unknown as Record<string, unknown>,
    argsZod: ProposeQuestionsArgsSchema,
  },
  {
    tool: "search_web",
    argsFormat: searchWebArgsFormat as unknown as Record<string, unknown>,
    argsZod: SearchWebArgsSchema,
  },
  {
    tool: "discover_primary",
    argsFormat: discoverPrimaryArgsFormat as unknown as Record<string, unknown>,
    argsZod: DiscoverPrimaryArgsSchema,
  },
  {
    tool: "extract_content",
    argsFormat: extractContentArgsFormat as unknown as Record<string, unknown>,
    argsZod: ExtractContentArgsSchema,
  },
  {
    tool: "rank_and_intake",
    argsFormat: rankAndIntakeArgsFormat as unknown as Record<string, unknown>,
    argsZod: RankAndIntakeArgsSchema,
  },
  {
    tool: "evaluate_evidence",
    argsFormat: evaluateEvidenceArgsFormat as unknown as Record<string, unknown>,
    argsZod: EvaluateEvidenceArgsSchema,
  },
  {
    tool: "verify_claims",
    argsFormat: verifyClaimsArgsFormat as unknown as Record<string, unknown>,
    argsZod: VerifyClaimsArgsSchema,
  },
  {
    tool: "write_narrative",
    argsFormat: writeNarrativeArgsFormat as unknown as Record<string, unknown>,
    argsZod: WriteNarrativeArgsSchema,
  },
  {
    tool: "stop",
    argsFormat: stopArgsFormat as unknown as Record<string, unknown>,
    argsZod: StopArgsSchema,
  },
] as const;

/** Per-tool args formats (OpenAI nested branches) — keyed for tests / diagnostics. */
export const LAB_V2_DIRECTOR_ARGS_FORMATS = Object.fromEntries(
  LAB_V2_DIRECTOR_TOOL_CONTRACTS.map((c) => [c.tool, c.argsFormat]),
) as Record<AgentToolName, Record<string, unknown>>;

const rationaleField = z.string().default("");

function decisionBranchFormat(contract: DirectorToolContract) {
  return {
    type: "object",
    additionalProperties: false,
    required: ["tool", "args", "rationale"],
    properties: {
      tool: { type: "string", enum: [contract.tool] },
      args: contract.argsFormat,
      rationale: { type: "string" },
    },
  };
}

/**
 * Provider envelope: root object with nested discriminated union.
 * OpenAI rejects top-level anyOf; each branch pairs tool literal with matching args.
 */
const DIRECTOR_FORMAT_BASE = {
  type: "object",
  additionalProperties: false,
  required: ["decision"],
  properties: {
    decision: {
      anyOf: LAB_V2_DIRECTOR_TOOL_CONTRACTS.map(decisionBranchFormat),
    },
  },
} as const;

/**
 * Provider-facing director schema (OpenAI strict-compatible).
 * Shape: `{ decision: { tool, args, rationale } }` with tool↔args correlated.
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
export const LabV2DirectorDecisionSchema = z.discriminatedUnion(
  "tool",
  LAB_V2_DIRECTOR_TOOL_CONTRACTS.map((contract) =>
    z.object({
      tool: z.literal(contract.tool),
      args: contract.argsZod,
      rationale: rationaleField,
    }),
  ) as [
    z.ZodObject<{
      tool: z.ZodLiteral<AgentToolName>;
      args: z.ZodTypeAny;
      rationale: z.ZodDefault<z.ZodString>;
    }>,
    ...z.ZodObject<{
      tool: z.ZodLiteral<AgentToolName>;
      args: z.ZodTypeAny;
      rationale: z.ZodDefault<z.ZodString>;
    }>[],
  ],
);

export type LabV2DirectorDecision = z.infer<typeof LabV2DirectorDecisionSchema>;

/** Provider envelope Zod — unwrap `.decision` after parse. */
export const LabV2DirectorResponseSchema = z.object({
  decision: LabV2DirectorDecisionSchema,
});

export type LabV2DirectorResponse = z.infer<typeof LabV2DirectorResponseSchema>;

export const LAB_V2_DIRECTOR_TOOL_NAMES = AgentToolNameSchema.options;

export function formatZodIssues(
  issues: z.ZodIssue[],
  maxChars = C.zodIssuesMaxChars,
): string[] {
  return issues.map((i) => {
    const path = i.path.length > 0 ? i.path.join(".") : "(root)";
    const line = `${path}: ${i.message}`;
    return line.length > maxChars ? `${line.slice(0, maxChars)}…` : line;
  });
}

/** Redact / bound invalid model JSON for diagnostics and repair prompts. */
export function redactDirectorPayload(
  content: string,
  maxChars = C.redactedContentMaxChars,
): string {
  const collapsed = content
    .replace(/sk-[A-Za-z0-9_-]{10,}/g, "[redacted-key]")
    .replace(/Bearer\s+[A-Za-z0-9._\-]+/gi, "Bearer [redacted]")
    .replace(/https?:\/\/[^\s"'\\]+/gi, (url) => {
      try {
        const u = new URL(url);
        return `${u.protocol}//${u.host}/[path-redacted]`;
      } catch {
        return "[redacted-url]";
      }
    });
  if (collapsed.length <= maxChars) return collapsed;
  return `${collapsed.slice(0, maxChars)}…[truncated]`;
}

/** Raw tool field from envelope or flat payload (may be invalid). */
export function peekDirectorToolRaw(parsed: unknown): string | undefined {
  if (!parsed || typeof parsed !== "object") return undefined;
  const root = parsed as Record<string, unknown>;
  const decision =
    root.decision && typeof root.decision === "object"
      ? (root.decision as Record<string, unknown>)
      : root;
  return typeof decision.tool === "string" ? decision.tool : undefined;
}

export function peekDirectorToolName(parsed: unknown): AgentToolName | undefined {
  const raw = peekDirectorToolRaw(parsed);
  const checked = AgentToolNameSchema.safeParse(raw);
  return checked.success ? checked.data : undefined;
}
