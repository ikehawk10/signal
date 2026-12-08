/**
 * Unpaid regression: Lab V2 director schema must satisfy OpenAI strict rules.
 * Live failure (2026-12-08): args.additionalProperties:true → HTTP 400.
 */
import { describe, expect, it } from "vitest";
import {
  assertOpenAiStrictCompatible,
  toOpenAiStrictSchema,
} from "../analysis-json-schema.js";
import {
  assertLabV2DirectorFormatOpenAiCompatible,
  LAB_V2_DIRECTOR_ARGS_FORMATS,
  LAB_V2_DIRECTOR_FORMAT,
  LabV2DirectorDecisionSchema,
} from "./director-schema.js";
import { createLlmDirector } from "./llm-director.js";

describe("Lab V2 director OpenAI strict schema", () => {
  it("LAB_V2_DIRECTOR_FORMAT passes OpenAI strict compatibility", () => {
    expect(() =>
      assertLabV2DirectorFormatOpenAiCompatible(LAB_V2_DIRECTOR_FORMAT),
    ).not.toThrow();
    expect(LAB_V2_DIRECTOR_FORMAT.type).toBe("object");
    expect(LAB_V2_DIRECTOR_FORMAT.additionalProperties).toBe(false);
    const props = LAB_V2_DIRECTOR_FORMAT.properties as Record<string, unknown>;
    expect(props).toHaveProperty("tool");
    expect(props).toHaveProperty("args");
    expect(props).toHaveProperty("rationale");
    expect(LAB_V2_DIRECTOR_FORMAT.required).toEqual(
      expect.arrayContaining(["tool", "args", "rationale"]),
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
    // Documents why a naive strictify of the old schema was insufficient:
    // without properties, open args stay free-form unless additionalProperties
    // is forced false — and false with empty properties forbids all tool args.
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

  it("each tool args branch is strict and present in args.anyOf", () => {
    const argsSchema = (
      LAB_V2_DIRECTOR_FORMAT.properties as {
        args: { anyOf: Record<string, unknown>[] };
      }
    ).args;
    expect(Array.isArray(argsSchema.anyOf)).toBe(true);
    expect(argsSchema.anyOf.length).toBe(
      Object.keys(LAB_V2_DIRECTOR_ARGS_FORMATS).length,
    );
    for (const branch of argsSchema.anyOf) {
      expect(() =>
        assertOpenAiStrictCompatible(branch, "$.args.branch"),
      ).not.toThrow();
      expect(branch.additionalProperties).toBe(false);
    }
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
        // propose_questions shape — must not validate as search_web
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

  it("createLlmDirector ships the strict schema on every completeJson call", async () => {
    let seen: Record<string, unknown> | undefined;
    const director = createLlmDirector({
      completeJsonImpl: async ({ formatSchema, schemaName }) => {
        seen = formatSchema;
        expect(schemaName).toBe("lab_v2_agent_director");
        return {
          content: JSON.stringify({
            tool: "stop",
            rationale: "done",
            args: { rationale: "done" },
          }),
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
    const args = (
      seen!.properties as {
        args: { additionalProperties?: unknown; anyOf?: unknown[] };
      }
    ).args;
    // Must not be an open dictionary (the live-3 failure mode).
    expect(JSON.stringify(seen)).not.toMatch(
      /"args":\{"type":"object","additionalProperties":true\}/,
    );
    expect(Array.isArray(args.anyOf)).toBe(true);
  });
});
