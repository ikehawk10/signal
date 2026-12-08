/**
 * Unpaid regression: Lab V2 director schema must satisfy OpenAI strict rules,
 * correlate tool↔args, and align shared constraints.
 */
import { describe, expect, it } from "vitest";
import {
  assertOpenAiStrictCompatible,
  toOpenAiStrictSchema,
} from "../analysis-json-schema.js";
import {
  LAB_V2_DIRECTOR_CONSTRAINTS,
  LAB_V2_DIRECTOR_SCHEMA_VERSION,
} from "./constants.js";
import {
  assertLabV2DirectorFormatOpenAiCompatible,
  formatZodIssues,
  LAB_V2_DIRECTOR_ARGS_FORMATS,
  LAB_V2_DIRECTOR_FORMAT,
  LAB_V2_DIRECTOR_TOOL_CONTRACTS,
  LAB_V2_DIRECTOR_TOOL_NAMES,
  LabV2DirectorDecisionSchema,
  LabV2DirectorResponseSchema,
  peekDirectorToolName,
  redactDirectorPayload,
} from "./director-schema.js";
import { createLlmDirector } from "./llm-director.js";

function envelope(decision: Record<string, unknown>) {
  return { decision };
}

describe("Lab V2 director OpenAI strict schema", () => {
  it("LAB_V2_DIRECTOR_FORMAT passes OpenAI strict compatibility", () => {
    expect(() =>
      assertLabV2DirectorFormatOpenAiCompatible(LAB_V2_DIRECTOR_FORMAT),
    ).not.toThrow();
    expect(LAB_V2_DIRECTOR_FORMAT.type).toBe("object");
    expect(LAB_V2_DIRECTOR_FORMAT.additionalProperties).toBe(false);
    const props = LAB_V2_DIRECTOR_FORMAT.properties as Record<string, unknown>;
    expect(props).toHaveProperty("decision");
    expect(LAB_V2_DIRECTOR_FORMAT.required).toEqual(
      expect.arrayContaining(["decision"]),
    );
  });

  it("rejects open dictionaries on args (live-3 root cause)", () => {
    const broken = {
      type: "object",
      additionalProperties: false,
      required: ["tool", "args"],
      properties: {
        tool: { type: "string", enum: ["stop"] },
        args: { type: "object", additionalProperties: true },
      },
    };
    expect(() => assertOpenAiStrictCompatible(broken)).toThrow(
      /args.*additionalProperties:false/i,
    );
  });

  it("toOpenAiStrictSchema still cannot invent typed args from an open object", () => {
    const naive = toOpenAiStrictSchema({
      type: "object",
      properties: {
        tool: { type: "string" },
        args: { type: "object", additionalProperties: true },
      },
      additionalProperties: false,
    });
    const args = (naive.properties as { args: Record<string, unknown> }).args;
    expect(args.additionalProperties).toBe(false);
    expect(args.properties).toEqual({});
  });

  it("nested decision.anyOf correlates tool literal with matching args", () => {
    const decision = (
      LAB_V2_DIRECTOR_FORMAT.properties as {
        decision: { anyOf: Array<Record<string, unknown>> };
      }
    ).decision;
    expect(Array.isArray(decision.anyOf)).toBe(true);
    expect(decision.anyOf.length).toBe(LAB_V2_DIRECTOR_TOOL_CONTRACTS.length);
    expect(decision.anyOf.length).toBe(9);

    for (const branch of decision.anyOf) {
      expect(() =>
        assertOpenAiStrictCompatible(branch, "$.decision.branch"),
      ).not.toThrow();
      expect(branch.additionalProperties).toBe(false);
      const props = branch.properties as {
        tool: { enum: string[] };
        args: Record<string, unknown>;
        rationale: Record<string, unknown>;
      };
      expect(props.tool.enum).toHaveLength(1);
      const toolName = props.tool.enum[0]!;
      expect(LAB_V2_DIRECTOR_TOOL_NAMES).toContain(toolName);
      expect(props.args.type).toBe("object");
      expect(props.args.additionalProperties).toBe(false);
      const expectedKeys = Object.keys(
        (
          LAB_V2_DIRECTOR_ARGS_FORMATS[
            toolName as keyof typeof LAB_V2_DIRECTOR_ARGS_FORMATS
          ] as { properties: Record<string, unknown> }
        ).properties,
      );
      expect(
        Object.keys(
          (props.args.properties ?? {}) as Record<string, unknown>,
        ).sort(),
      ).toEqual(expectedKeys.sort());
    }
  });

  it("provider args encode shared minItems / bounds from the contract registry", () => {
    const search = LAB_V2_DIRECTOR_ARGS_FORMATS.search_web as {
      properties: {
        query: { minLength?: number };
        questionIds: { minItems?: number };
        maxResults: { minimum?: number; maximum?: number };
      };
    };
    expect(search.properties.query.minLength).toBe(
      LAB_V2_DIRECTOR_CONSTRAINTS.queryMinLength,
    );
    expect(search.properties.questionIds.minItems).toBe(
      LAB_V2_DIRECTOR_CONSTRAINTS.questionIdsMinItems,
    );
    expect(search.properties.maxResults.minimum).toBe(
      LAB_V2_DIRECTOR_CONSTRAINTS.maxResultsMin,
    );
    expect(search.properties.maxResults.maximum).toBe(
      LAB_V2_DIRECTOR_CONSTRAINTS.maxResultsMax,
    );
  });

  it("Zod decision schema validates typed args and rejects wrong tool args", () => {
    const ok = LabV2DirectorDecisionSchema.safeParse({
      tool: "search_web",
      rationale: "need primary coverage",
      args: {
        query: "NSA post-quantum encryption guidance",
        questionIds: ["q1"],
        includeDomains: ["nsa.gov"],
        excludeDomains: [],
        recencyDays: null,
        maxResults: 5,
      },
    });
    expect(ok.success).toBe(true);

    const mismatch = LabV2DirectorDecisionSchema.safeParse({
      tool: "search_web",
      rationale: "",
      args: {
        questions: [
          {
            id: "q1",
            text: "What did the NSA say?",
            intent: "primary_document",
            successCriteria: "primary doc URL",
            domainHints: [],
            weight: 1,
          },
        ],
      },
    });
    expect(mismatch.success).toBe(false);
  });

  it("response envelope unwraps decision", () => {
    const parsed = LabV2DirectorResponseSchema.safeParse(
      envelope({
        tool: "stop",
        rationale: "done",
        args: { rationale: "done" },
      }),
    );
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.decision.tool).toBe("stop");
  });

  it("createLlmDirector ships the correlated strict schema on every completeJson call", async () => {
    let seen: Record<string, unknown> | undefined;
    const director = createLlmDirector({
      completeJsonImpl: async ({ formatSchema, schemaName }) => {
        seen = formatSchema;
        expect(schemaName).toBe("lab_v2_agent_director");
        return {
          content: JSON.stringify(
            envelope({
              tool: "stop",
              rationale: "done",
              args: { rationale: "done" },
            }),
          ),
          provider: "heuristic",
          model: "mock",
          latencyMs: 0,
          inputTokensEst: 0,
          outputTokensEst: 0,
          estimatedCostUsd: 0,
          degraded: false,
        };
      },
    });
    const turn = await director({
      turn: 1,
      stateSummary: "test",
      openQuestions: [],
      availableDocuments: [],
      storyTitle: "t",
      storySummary: "s",
    });
    expect(turn?.tool).toBe("stop");
    expect(seen).toBeTruthy();
    expect(() => assertOpenAiStrictCompatible(seen)).not.toThrow();
    const decision = (
      seen!.properties as {
        decision: { anyOf?: unknown[]; additionalProperties?: unknown };
      }
    ).decision;
    expect(Array.isArray(decision.anyOf)).toBe(true);
    expect(JSON.stringify(seen)).not.toMatch(
      /"args":\{"type":"object","additionalProperties":true\}/,
    );
  });

  it("bumps director schema version for cache isolation", () => {
    expect(LAB_V2_DIRECTOR_SCHEMA_VERSION).toBe("lab-v2-director-tool-4");
  });

  it("redacts secrets and bounds invalid payloads", () => {
    const redacted = redactDirectorPayload(
      'Bearer sk-abcdefghijklmnopqrstuvwxyz {"url":"https://example.com/secret/path"}',
    );
    expect(redacted).not.toMatch(/sk-abcdef/);
    expect(redacted).toMatch(/\[redacted/);
    expect(redacted).toMatch(/example\.com\/\[path-redacted\]/);
  });

  it("formatZodIssues and peekDirectorToolName support diagnostics", () => {
    const failed = LabV2DirectorDecisionSchema.safeParse({
      tool: "search_web",
      args: { query: "ab", questionIds: [] },
      rationale: "",
    });
    expect(failed.success).toBe(false);
    if (failed.success) return;
    const issues = formatZodIssues(failed.error.issues);
    expect(issues.some((i) => i.includes("query") || i.includes("questionIds"))).toBe(
      true,
    );
    expect(
      peekDirectorToolName(
        envelope({ tool: "search_web", args: {}, rationale: "" }),
      ),
    ).toBe("search_web");
  });
});
