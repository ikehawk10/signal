/**
 * Lab V2 investigative director structured-output schemas.
 *
 * OpenAI Responses `strict:true` requires:
 * - root type object (not top-level anyOf)
 * - additionalProperties:false on every object
 * - every properties key listed in required
 * - nested discriminated anyOf (tool const correlated with args)
 */
import { z } from "zod";
import {
  assertOpenAiStrictCompatible,
  toOpenAiStrictSchema,
} from "../analysis-json-schema.js";
import {
  LAB_V2_TOOL_CONTRACT,
  LAB_V2_TOOL_NAMES,
  type LabV2ToolName,
} from "./tool-contract.js";

/** Per-tool args JSON (from contract registry). */
export const LAB_V2_DIRECTOR_ARGS_FORMATS: Record<
  LabV2ToolName,
  Record<string, unknown>
> = Object.fromEntries(
  LAB_V2_TOOL_CONTRACT.map((t) => [t.name, t.jsonArgs]),
) as Record<LabV2ToolName, Record<string, unknown>>;

/**
 * Nested discriminated union branches: each binds `tool` const → typed args.
 * Root wraps these under `decision` (OpenAI rejects top-level anyOf).
 */
export const LAB_V2_DIRECTOR_DECISION_BRANCHES = LAB_V2_TOOL_CONTRACT.map(
  (tool) => ({
    type: "object",
    additionalProperties: false,
    required: ["tool", "args", "rationale"],
    properties: {
      tool: { type: "string", const: tool.name, enum: [tool.name] },
      args: tool.jsonArgs,
      rationale: { type: "string" },
    },
  }),
);

const DIRECTOR_FORMAT_BASE = {
  type: "object",
  additionalProperties: false,
  required: ["decision"],
  properties: {
    decision: {
      anyOf: LAB_V2_DIRECTOR_DECISION_BRANCHES,
    },
  },
} as const;

/**
 * Provider-facing director schema (OpenAI strict-compatible).
 * Wire shape: `{ decision: { tool, args, rationale } }`.
 */
export const LAB_V2_DIRECTOR_FORMAT = toOpenAiStrictSchema(
  DIRECTOR_FORMAT_BASE as unknown as Record<string, unknown>,
);

export function assertLabV2DirectorFormatOpenAiCompatible(
  schema: Record<string, unknown> = LAB_V2_DIRECTOR_FORMAT,
): void {
  assertOpenAiStrictCompatible(schema);
  const decision = (schema.properties as { decision?: { anyOf?: unknown[] } })
    ?.decision;
  if (!Array.isArray(decision?.anyOf) || decision.anyOf.length !== 9) {
    throw new Error(
      `OpenAI director schema must nest 9 tool-discriminated decision branches (got ${decision?.anyOf?.length ?? 0})`,
    );
  }
  for (const branch of decision.anyOf) {
    const b = branch as {
      properties?: { tool?: { const?: string; enum?: string[] } };
    };
    const toolConst = b.properties?.tool?.const ?? b.properties?.tool?.enum?.[0];
    if (!toolConst || !LAB_V2_TOOL_NAMES.includes(toolConst as LabV2ToolName)) {
      throw new Error(
        `Director decision branch missing tool const (got ${String(toolConst)})`,
      );
    }
  }
}

const rationaleField = z.string().default("");

/** Typed director decision — args validated per tool (discriminated). */
export const LabV2DirectorDecisionSchema = z.discriminatedUnion(
  "tool",
  LAB_V2_TOOL_CONTRACT.map((tool) =>
    z.object({
      tool: z.literal(tool.name),
      args: tool.zodArgs,
      rationale: rationaleField,
    }),
  ) as [
    z.ZodObject<{
      tool: z.ZodLiteral<LabV2ToolName>;
      args: z.ZodTypeAny;
      rationale: z.ZodDefault<z.ZodString>;
    }>,
    ...z.ZodObject<{
      tool: z.ZodLiteral<LabV2ToolName>;
      args: z.ZodTypeAny;
      rationale: z.ZodDefault<z.ZodString>;
    }>[],
  ],
);

export type LabV2DirectorDecision = z.infer<typeof LabV2DirectorDecisionSchema>;

/** Envelope returned by the model / OpenAI schema. */
export const LabV2DirectorEnvelopeSchema = z.object({
  decision: LabV2DirectorDecisionSchema,
});

export type LabV2DirectorEnvelope = z.infer<typeof LabV2DirectorEnvelopeSchema>;

/**
 * Normalize model JSON into a decision object.
 * Accepts `{ decision: {...} }` (provider contract) or legacy flat `{ tool, args }`.
 */
export function unwrapDirectorDecisionPayload(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const obj = raw as Record<string, unknown>;
  if (obj.decision && typeof obj.decision === "object") return obj.decision;
  if (typeof obj.tool === "string") return obj;
  return raw;
}
