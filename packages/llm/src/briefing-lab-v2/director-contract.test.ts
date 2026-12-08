/**
 * Offline Lab V2 director contract tests — no paid calls.
 * Covers all nine tools: valid args, tool/args mismatch, missing fields,
 * boundary violations, bounded recovery, and a mocked investigative workflow.
 */
import { describe, expect, it } from "vitest";
import type { AgentToolName } from "@signal/domain";
import { assertOpenAiStrictCompatible } from "../analysis-json-schema.js";
import type { LlmCallResult } from "../provider.js";
import {
  LAB_V2_DIRECTOR_CONSTRAINTS,
  LAB_V2_DIRECTOR_SCHEMA_VERSION,
} from "./constants.js";
import {
  assertLabV2DirectorFormatOpenAiCompatible,
  LAB_V2_DIRECTOR_FORMAT,
  LAB_V2_DIRECTOR_TOOL_CONTRACTS,
  LAB_V2_DIRECTOR_TOOL_NAMES,
  LabV2DirectorDecisionSchema,
  LabV2DirectorResponseSchema,
} from "./director-schema.js";
import {
  createLlmDirector,
  type DirectorUnavailableDetails,
  type LlmDirectorCompleteJson,
} from "./llm-director.js";
import { runInvestigativeAgent } from "./agent.js";
import { MockSemanticClaimAssessor } from "./semantic.js";
import { fixtureWorld } from "./fixtures.js";
import { FixtureResearchProvider } from "../research/providers/fixture.js";
import type { LabCandidateCard, LabSlateItem } from "@signal/domain";

const mockOk = (content: string): LlmCallResult => ({
  content,
  provider: "heuristic",
  model: "mock",
  latencyMs: 0,
  inputTokensEst: 0,
  outputTokensEst: 0,
  estimatedCostUsd: 0,
  degraded: false,
});

function decision(
  tool: AgentToolName,
  args: Record<string, unknown>,
  rationale = "test",
) {
  return { decision: { tool, args, rationale } };
}

/** Valid args fixtures for every director tool. */
const VALID_ARGS: Record<AgentToolName, Record<string, unknown>> = {
  propose_questions: {
    questions: [
      {
        id: "q1",
        text: "What primary document establishes the rate decision?",
        intent: "primary_document",
        successCriteria: "Retrieve the dated FOMC statement URL and text.",
        domainHints: ["federalreserve.gov"],
        weight: 1,
      },
    ],
  },
  search_web: {
    query: "FOMC federal funds rate March 2026",
    questionIds: ["q1"],
    includeDomains: ["federalreserve.gov"],
    excludeDomains: [],
    recencyDays: null,
    maxResults: 5,
  },
  discover_primary: {
    connectorId: "federal_reserve",
    questionIds: ["q1"],
    eventHints: {
      titles: ["FOMC statement"],
      entities: ["Federal Reserve"],
      tickers: [],
    },
  },
  extract_content: {
    url: "https://www.federalreserve.gov/newsevents/pressreleases/monetary20260315a.htm",
    questionIds: ["q1"],
    maxChars: 8000,
  },
  rank_and_intake: {
    candidateIds: ["c1"],
    slotPolicy: {
      reservePrimary: 1,
      reserveIndependent: 2,
      maxTotal: 8,
    },
  },
  evaluate_evidence: {
    questionId: "q1",
    status: "answered",
    supportingDocIds: ["doc1"],
    rationale: "primary establishes the fact",
    nextHint: null,
  },
  verify_claims: {
    claims: [
      {
        id: "c1",
        text: "The FOMC cut the funds rate by 50 basis points.",
        kind: "fact",
        consequential: true,
        sourceIds: ["doc1"],
        allowAuthoritativePrimary: true,
      },
    ],
  },
  write_narrative: {
    headline: "Fed cuts rates by 50 basis points",
    body: "The Federal Open Market Committee decided to lower the target range for the federal funds rate by 50 basis points.",
    claimLedger: [
      {
        id: "c1",
        text: "The Federal Open Market Committee decided to lower the target range for the federal funds rate by 50 basis points.",
        sourceIds: ["doc1"],
        epistemic: "fact",
      },
    ],
    uncertaintyNotes: [],
  },
  stop: {
    rationale: "investigation complete",
  },
};

/** Args shaped for a different tool — must fail discriminated Zod parse. */
const MISMATCHED_ARGS: Record<AgentToolName, Record<string, unknown>> = {
  propose_questions: VALID_ARGS.search_web,
  search_web: VALID_ARGS.propose_questions,
  discover_primary: VALID_ARGS.stop,
  extract_content: VALID_ARGS.rank_and_intake,
  rank_and_intake: VALID_ARGS.extract_content,
  evaluate_evidence: VALID_ARGS.verify_claims,
  verify_claims: VALID_ARGS.evaluate_evidence,
  write_narrative: VALID_ARGS.stop,
  stop: VALID_ARGS.write_narrative,
};

const BOUNDARY_VIOLATIONS: Array<{
  name: string;
  tool: AgentToolName;
  args: Record<string, unknown>;
  pathIncludes: string;
}> = [
  {
    name: "search_web query too short",
    tool: "search_web",
    args: { ...VALID_ARGS.search_web, query: "ab" },
    pathIncludes: "query",
  },
  {
    name: "search_web empty questionIds",
    tool: "search_web",
    args: { ...VALID_ARGS.search_web, questionIds: [] },
    pathIncludes: "questionIds",
  },
  {
    name: "search_web maxResults too high",
    tool: "search_web",
    args: { ...VALID_ARGS.search_web, maxResults: 10 },
    pathIncludes: "maxResults",
  },
  {
    name: "search_web recencyDays zero",
    tool: "search_web",
    args: { ...VALID_ARGS.search_web, recencyDays: 0 },
    pathIncludes: "recencyDays",
  },
  {
    name: "discover_primary empty questionIds",
    tool: "discover_primary",
    args: { ...VALID_ARGS.discover_primary, questionIds: [] },
    pathIncludes: "questionIds",
  },
  {
    name: "extract_content non-url",
    tool: "extract_content",
    args: { ...VALID_ARGS.extract_content, url: "not-a-url" },
    pathIncludes: "url",
  },
  {
    name: "rank_and_intake empty candidateIds",
    tool: "rank_and_intake",
    args: { ...VALID_ARGS.rank_and_intake, candidateIds: [] },
    pathIncludes: "candidateIds",
  },
  {
    name: "verify_claims empty claims",
    tool: "verify_claims",
    args: { claims: [] },
    pathIncludes: "claims",
  },
  {
    name: "write_narrative body too short",
    tool: "write_narrative",
    args: { ...VALID_ARGS.write_narrative, body: "too short" },
    pathIncludes: "body",
  },
  {
    name: "stop empty rationale",
    tool: "stop",
    args: { rationale: "" },
    pathIncludes: "rationale",
  },
];

describe("Lab V2 director contract — nine tools", () => {
  it("registry lists all nine tools once", () => {
    expect(LAB_V2_DIRECTOR_TOOL_NAMES).toHaveLength(9);
    expect(LAB_V2_DIRECTOR_TOOL_CONTRACTS.map((c) => c.tool).sort()).toEqual(
      [...LAB_V2_DIRECTOR_TOOL_NAMES].sort(),
    );
  });

  it("provider schema stays OpenAI-strict compatible", () => {
    expect(() =>
      assertLabV2DirectorFormatOpenAiCompatible(LAB_V2_DIRECTOR_FORMAT),
    ).not.toThrow();
    expect(() => assertOpenAiStrictCompatible(LAB_V2_DIRECTOR_FORMAT)).not.toThrow();
  });

  for (const tool of LAB_V2_DIRECTOR_TOOL_NAMES) {
    it(`accepts valid ${tool} args (envelope + flat)`, () => {
      const body = { tool, args: VALID_ARGS[tool], rationale: "ok" };
      expect(LabV2DirectorDecisionSchema.safeParse(body).success).toBe(true);
      expect(
        LabV2DirectorResponseSchema.safeParse({ decision: body }).success,
      ).toBe(true);
    });

    it(`rejects mismatched tool/args for ${tool}`, () => {
      const body = {
        tool,
        args: MISMATCHED_ARGS[tool],
        rationale: "mismatch",
      };
      expect(LabV2DirectorDecisionSchema.safeParse(body).success).toBe(false);
      expect(
        LabV2DirectorResponseSchema.safeParse({ decision: body }).success,
      ).toBe(false);
    });

    it(`rejects missing required fields for ${tool}`, () => {
      const body = { tool, args: {}, rationale: "missing" };
      const parsed = LabV2DirectorDecisionSchema.safeParse(body);
      expect(parsed.success).toBe(false);
    });
  }

  for (const fixture of BOUNDARY_VIOLATIONS) {
    it(`boundary: ${fixture.name}`, () => {
      const parsed = LabV2DirectorDecisionSchema.safeParse({
        tool: fixture.tool,
        args: fixture.args,
        rationale: "boundary",
      });
      expect(parsed.success).toBe(false);
      if (parsed.success) return;
      const paths = parsed.error.issues.map((i) => i.path.join("."));
      expect(paths.some((p) => p.includes(fixture.pathIncludes))).toBe(true);
    });
  }
});

describe("Lab V2 director bounded recovery", () => {
  it("repairs correctable Zod failure then returns valid turn", async () => {
    let calls = 0;
    const unavailable: DirectorUnavailableDetails[] = [];
    const director = createLlmDirector({
      maxSchemaRepairs: 1,
      onUnavailable: (_reason, details) => {
        if (details) unavailable.push(details);
      },
      completeJsonImpl: async ({ operation }) => {
        calls += 1;
        if (operation === "lab_v2_agent_director") {
          // Cross-branch mismatch: tool search_web + propose_questions args
          return mockOk(
            JSON.stringify(
              decision("search_web", VALID_ARGS.propose_questions),
            ),
          );
        }
        expect(operation).toBe("lab_v2_agent_director_schema_repair");
        return mockOk(JSON.stringify(decision("search_web", VALID_ARGS.search_web)));
      },
    });

    const turn = await director({
      turn: 1,
      stateSummary: "after questions",
      openQuestions: [
        {
          id: "q1",
          intent: "primary_document",
          status: "open",
          text: "primary?",
          domainHints: ["federalreserve.gov"],
        },
      ],
      availableDocuments: [],
      storyTitle: "Fed",
      storySummary: "rates",
    });

    expect(calls).toBe(2);
    expect(turn?.tool).toBe("search_web");
    expect((turn?.args as { query?: string }).query).toMatch(/FOMC/);
    expect(unavailable).toHaveLength(0);
  });

  it("never returns invalid args when repair also fails; captures diagnostics", async () => {
    const unavailable: DirectorUnavailableDetails[] = [];
    let executedTool: string | null = null;
    const director = createLlmDirector({
      onUnavailable: (_r, d) => {
        if (d) unavailable.push(d);
      },
      completeJsonImpl: async () =>
        mockOk(
          JSON.stringify(
            decision("search_web", {
              query: "ab",
              questionIds: [],
              includeDomains: [],
              excludeDomains: [],
              recencyDays: null,
              maxResults: 5,
            }),
          ),
        ),
    });

    const turn = await director({
      turn: 1,
      stateSummary: "bad",
      openQuestions: [],
      availableDocuments: [],
      storyTitle: "t",
      storySummary: "s",
    });

    expect(turn).toBeNull();
    expect(executedTool).toBeNull();
    expect(unavailable).toHaveLength(1);
    expect(unavailable[0]?.reason).toBe("llm_director_schema_invalid");
    expect(unavailable[0]?.tool).toBe("search_web");
    expect(unavailable[0]?.turn).toBe(1);
    expect(unavailable[0]?.repairAttempted).toBe(true);
    expect(unavailable[0]?.zodIssues?.length).toBeGreaterThan(0);
    expect(unavailable[0]?.redactedContent).toBeTruthy();
    expect(unavailable[0]?.redactedContent).toContain("search_web");
  });

  it("skips repair when maxSchemaRepairs is 0", async () => {
    let calls = 0;
    const director = createLlmDirector({
      maxSchemaRepairs: 0,
      completeJsonImpl: async () => {
        calls += 1;
        return mockOk(
          JSON.stringify(decision("search_web", VALID_ARGS.propose_questions)),
        );
      },
    });
    const turn = await director({
      turn: 0,
      stateSummary: "x",
      openQuestions: [],
      availableDocuments: [],
      storyTitle: "t",
      storySummary: "s",
    });
    expect(turn).toBeNull();
    expect(calls).toBe(1);
  });

  it("accepts legacy flat valid payloads without repair", async () => {
    let calls = 0;
    const director = createLlmDirector({
      completeJsonImpl: async () => {
        calls += 1;
        return mockOk(
          JSON.stringify({
            tool: "stop",
            args: { rationale: "done" },
            rationale: "done",
          }),
        );
      },
    });
    const turn = await director({
      turn: 2,
      stateSummary: "x",
      openQuestions: [],
      availableDocuments: [],
      storyTitle: "t",
      storySummary: "s",
    });
    expect(turn?.tool).toBe("stop");
    expect(calls).toBe(1);
  });
});

describe("Lab V2 mocked investigative workflow (director contract)", () => {
  it("runs question → retrieve → narrate → verify via mocked director envelope", async () => {
    expect(LAB_V2_DIRECTOR_SCHEMA_VERSION).toBe("lab-v2-director-tool-3");
    expect(LAB_V2_DIRECTOR_CONSTRAINTS.maxSchemaRepairs).toBe(1);

    const world = fixtureWorld("corroborated_primary");
    const card: LabCandidateCard = {
      id: world.story.id,
      title: world.story.title,
      topics: world.story.topics,
      publishers: [],
      sourceCount: 2,
      globalImportance: 0.9,
      discoveryScore: 0.5,
      snippet: world.story.snippet,
      previouslyReported: false,
      materialUpdate: false,
      inProductionBriefing: false,
      stratum: "importance",
    };
    const slateItem: LabSlateItem = {
      id: card.id,
      rank: 1,
      theme: "Economy",
      whySelected: "primary monetary policy",
      personalVsGlobal: "global",
      researchObjectives: ["primary_source", "development"],
    };

    let directorCalls = 0;
    const script: Array<{ tool: AgentToolName; args: Record<string, unknown> }> =
      [
        {
          tool: "propose_questions",
          args: VALID_ARGS.propose_questions,
        },
        {
          tool: "search_web",
          args: {
            ...VALID_ARGS.search_web,
            query:
              "FOMC federal funds rate March 15 2026 site:federalreserve.gov",
          },
        },
        {
          tool: "rank_and_intake",
          args: {
            candidateIds: ["__ALL__"],
            slotPolicy: {
              reservePrimary: 1,
              reserveIndependent: 2,
              maxTotal: 8,
            },
          },
        },
        {
          tool: "evaluate_evidence",
          args: {
            questionId: "q1",
            status: "answered",
            supportingDocIds: [],
            rationale: "primary retrieved",
            nextHint: null,
          },
        },
        {
          tool: "write_narrative",
          args: {
            headline: "Federal Reserve cuts rates by 50 basis points",
            body: "The Federal Open Market Committee decided to lower the target range for the federal funds rate by 50 basis points to 4.00–4.25 percent on March 15, 2026. Markets that had priced in a hold reacted as policymakers pointed to easing inflation.",
            claimLedger: [
              {
                id: "c1",
                text: "The Federal Open Market Committee decided to lower the target range for the federal funds rate by 50 basis points to 4.00–4.25 percent on March 15, 2026.",
                sourceIds: [],
                epistemic: "fact",
              },
            ],
            uncertaintyNotes: [],
          },
        },
        {
          tool: "verify_claims",
          args: {
            claims: [
              {
                id: "c1",
                text: "The Federal Open Market Committee decided to lower the target range for the federal funds rate by 50 basis points to 4.00–4.25 percent on March 15, 2026.",
                kind: "fact",
                consequential: true,
                sourceIds: [],
                allowAuthoritativePrimary: true,
              },
            ],
          },
        },
        {
          tool: "stop",
          args: { rationale: "verified" },
        },
      ];

    const completeJsonImpl: LlmDirectorCompleteJson = async ({
      formatSchema,
      operation,
    }) => {
      expect(operation).toMatch(/^lab_v2_agent_director/);
      expect(() => assertOpenAiStrictCompatible(formatSchema)).not.toThrow();
      const decisionNode = (
        formatSchema as {
          properties?: { decision?: { anyOf?: unknown[] } };
        }
      ).properties?.decision;
      expect(Array.isArray(decisionNode?.anyOf)).toBe(true);

      directorCalls += 1;
      const step = script[directorCalls - 1];
      if (!step) {
        return mockOk(JSON.stringify(decision("stop", { rationale: "fallback" })));
      }
      return mockOk(JSON.stringify(decision(step.tool, step.args)));
    };

    const director = createLlmDirector({
      storyTitle: card.title,
      storySummary: card.snippet,
      completeJsonImpl,
    });

    const wrapped = async (input: Parameters<typeof director>[0]) => {
      const d = await director(input);
      if (!d) return null;
      const docs = input.availableDocuments;
      const ids = docs.map((x) => x.id);
      if (d.tool === "evaluate_evidence" && ids.length > 0) {
        return {
          ...d,
          args: { ...d.args, supportingDocIds: ids.slice(0, 2) },
        };
      }
      if (d.tool === "write_narrative" && ids.length > 0) {
        const ledger = (
          d.args as {
            claimLedger: Array<{ sourceIds: string[] }>;
          }
        ).claimLedger.map((c) => ({ ...c, sourceIds: ids.slice(0, 2) }));
        return { ...d, args: { ...d.args, claimLedger: ledger } };
      }
      if (d.tool === "verify_claims" && ids.length > 0) {
        const claims = (
          d.args as {
            claims: Array<{ sourceIds: string[] }>;
          }
        ).claims.map((c) => ({ ...c, sourceIds: ids.slice(0, 2) }));
        return { ...d, args: { ...d.args, claims } };
      }
      return d;
    };

    const result = await runInvestigativeAgent({
      card,
      slateItem,
      provider: new FixtureResearchProvider({ documents: world.documents }),
      worldId: "corroborated_primary",
      director: wrapped,
      directorMode: "llm",
      allowPaidSearch: false,
      semanticAssessor: new MockSemanticClaimAssessor(() => "supported"),
      maxQueries: 4,
      totalCeilingUsd: 0.75,
      storyCountForBudget: 1,
    });

    expect(result.held).toBe(false);
    expect(result.story.evidenceStatus).not.toBe("held");
    expect((result.story.body ?? "").length).toBeGreaterThan(24);
    expect(directorCalls).toBeGreaterThanOrEqual(5);
    expect(
      result.diagnostics.toolTrace.some((t) => t.tool === "propose_questions"),
    ).toBe(true);
    expect(result.diagnostics.toolTrace.some((t) => t.tool === "search_web")).toBe(
      true,
    );
    expect(
      result.diagnostics.toolTrace.some((t) => t.tool === "write_narrative"),
    ).toBe(true);
    expect(
      result.diagnostics.toolTrace.some((t) => t.tool === "verify_claims"),
    ).toBe(true);
  });
});
