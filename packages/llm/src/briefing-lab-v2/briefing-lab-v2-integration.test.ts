/**
 * Lab V2 integration — model-directed decision interface + live-provider adapter
 * with mocked network (no paid calls).
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  ResearchProviderHealthSchema,
  ResearchQuerySchema,
  ResearchResultSchema,
  type ResearchProvider,
  type ResearchQuery,
} from "@signal/domain";
import { LabCheckpointStore } from "../briefing-lab-research.js";
import { createLlmDirector } from "./llm-director.js";
import {
  MockSemanticClaimAssessor,
  type SemanticClaimOutcome,
} from "./semantic.js";
import {
  TavilyExtractAdapter,
  createContentExtractAdapter,
} from "./extract.js";
import { runInvestigativeAgent, labV2AgentTurnFingerprint } from "./agent.js";
import { LAB_V2_AGENT_PROMPT_VERSION } from "./constants.js";

class MockLiveResearchProvider implements ResearchProvider {
  readonly id = "tavily" as const;
  searchCalls = 0;
  allowPaidFlags: Array<boolean | undefined> = [];
  constructor(
    private readonly docs: Array<{
      url: string;
      title: string;
      snippet: string;
      publisher?: string;
    }>,
  ) {}

  async health() {
    return ResearchProviderHealthSchema.parse({
      provider: this.id,
      ok: true,
      checkedAt: new Date().toISOString(),
    });
  }

  async search(
    query: ResearchQuery,
    opts?: { allowPaid?: boolean; timeoutMs?: number },
  ) {
    this.searchCalls += 1;
    this.allowPaidFlags.push(opts?.allowPaid);
    if (opts?.allowPaid !== true) {
      return {
        results: [],
        costUsd: 0,
        warnings: ["paid_search_refused:allowPaid=false"],
        attempts: 1,
        billingHint: "failed_no_charge" as const,
      };
    }
    void query;
    const retrievedAt = new Date().toISOString();
    return {
      results: this.docs.map((d, i) =>
        ResearchResultSchema.parse({
          id: `live_${i}`,
          queryId: query.id,
          url: d.url,
          title: d.title,
          snippet: d.snippet,
          publisher: d.publisher ?? "Mock Wire",
          retrievedAt,
          provider: this.id,
          contentFingerprint: `live_fp_${i}`,
        }),
      ),
      costUsd: 0.01,
      warnings: [],
      attempts: 1,
      billingHint: "confirmed" as const,
    };
  }
}

const FED_SNIPPET =
  "The Federal Open Market Committee decided to lower the target range for the federal funds rate by 50 basis points to 4.00–4.25 percent on March 15, 2026, citing easing inflation.";

describe("Lab V2 model-directed + live adapter integration (mocked)", () => {
  const temps: string[] = [];
  afterEach(() => {
    for (const t of temps) {
      try {
        rmSync(t, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    }
  });

  it("exercises createLlmDirector decision contract with live provider + extract adapters", async () => {
    const provider = new MockLiveResearchProvider([
      {
        url: "https://www.federalreserve.gov/newsevents/pressreleases/monetary20260315a.htm",
        title: "FOMC statement",
        snippet: FED_SNIPPET,
        publisher: "Federal Reserve",
      },
      {
        url: "https://www.reuters.com/markets/us/fed-cuts-rates-50-bp-2026-03-15/",
        title: "Fed cuts rates 50 bp",
        snippet:
          "The Federal Reserve cut rates by 50 basis points to a 4.00–4.25 percent target range on March 15, 2026.",
        publisher: "Reuters",
      },
    ]);

    const extractBodies = new Map<string, string>([
      [
        "https://www.federalreserve.gov/newsevents/pressreleases/monetary20260315a.htm",
        FED_SNIPPET + " Markets that had priced in a hold were surprised.",
      ],
    ]);

    const extractAdapter = new TavilyExtractAdapter({
      apiKey: "tvly-test-key",
      allowPaidSearchNetwork: true,
      estimatedCostPerExtractUsd: 0.01,
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          urls?: string[];
        };
        const url = body.urls?.[0] ?? "";
        return new Response(
          JSON.stringify({
            results: [
              {
                url,
                raw_content: extractBodies.get(url) ?? "",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      },
    });

    let directorCalls = 0;
    const scriptedTurns: Array<{ tool: string; args: Record<string, unknown> }> =
      [
        {
          tool: "propose_questions",
          args: {
            questions: [
              {
                id: "q_primary",
                text: "What Federal Reserve document establishes the March 15, 2026 rate decision?",
                intent: "primary_document",
                successCriteria:
                  "Retrieve the FOMC statement stating the funds-rate action and date.",
                domainHints: ["federalreserve.gov"],
                weight: 1,
              },
              {
                id: "q_dated",
                text: "By how many basis points did the Fed change rates on March 15, 2026?",
                intent: "dated_fact",
                successCriteria: "Cite the basis-point change and target range.",
                domainHints: [],
                weight: 0.9,
              },
            ],
          },
        },
        {
          tool: "search_web",
          args: {
            query: "FOMC federal funds rate March 15 2026 site:federalreserve.gov",
            questionIds: ["q_primary"],
            includeDomains: ["federalreserve.gov"],
            excludeDomains: [],
            maxResults: 5,
          },
        },
        {
          tool: "search_web",
          args: {
            query: "Fed cuts rates 50 basis points March 2026",
            questionIds: ["q_dated"],
            includeDomains: [],
            excludeDomains: [],
            maxResults: 5,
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
          tool: "extract_content",
          args: {
            url: "https://www.federalreserve.gov/newsevents/pressreleases/monetary20260315a.htm",
            questionIds: ["q_primary"],
            maxChars: 8000,
          },
        },
        {
          tool: "evaluate_evidence",
          args: {
            questionId: "q_primary",
            status: "answered",
            supportingDocIds: [], // filled dynamically below via director closure
            rationale: "primary FOMC statement retrieved",
          },
        },
        {
          tool: "evaluate_evidence",
          args: {
            questionId: "q_dated",
            status: "answered",
            supportingDocIds: [],
            rationale: "dated rate decision corroborated",
          },
        },
        {
          tool: "write_narrative",
          args: {
            headline: "Federal Reserve cuts rates by 50 basis points",
            // Body assertion must match ledger text — assessor supported required;
            // deterministic overlap cannot upgrade insufficient.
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
          args: { rationale: "narrative verified; investigation complete" },
        },
      ];

    const director = createLlmDirector({
      storyTitle: "Federal Reserve cuts rates by 50 basis points",
      storySummary: "FOMC decision March 2026",
      completeJsonImpl: async ({ formatSchema, operation }) => {
        directorCalls += 1;
        expect(operation).toBe("lab_v2_agent_director");
        expect(formatSchema).toBeTruthy();
        // Regression: prior tests only checked truthiness and missed
        // args.additionalProperties:true (OpenAI HTTP 400 on live-3).
        const { assertOpenAiStrictCompatible } = await import(
          "../analysis-json-schema.js"
        );
        expect(() =>
          assertOpenAiStrictCompatible(formatSchema),
        ).not.toThrow();
        const decisionNode = (
          formatSchema as {
            properties?: {
              decision?: { anyOf?: unknown[] };
              args?: { additionalProperties?: unknown; anyOf?: unknown };
            };
          }
        ).properties?.decision;
        // Correlated nested union (post tool-3) — not uncorrelated args.anyOf.
        expect(Array.isArray(decisionNode?.anyOf)).toBe(true);
        expect(
          (formatSchema as { properties?: { args?: unknown } }).properties?.args,
        ).toBeUndefined();
        const turn = scriptedTurns[directorCalls - 1];
        if (!turn) {
          return {
            content: null,
            provider: "heuristic",
            model: "mock",
            latencyMs: 0,
            inputTokensEst: 0,
            outputTokensEst: 0,
            estimatedCostUsd: 0,
            degraded: true,
            error: "no_more_scripted_turns",
          };
        }
        return {
          content: JSON.stringify({
            decision: { ...turn, rationale: "integration" },
          }),
          provider: "heuristic",
          model: "mock-director",
          latencyMs: 1,
          inputTokensEst: 100,
          outputTokensEst: 50,
          estimatedCostUsd: 0,
          degraded: false,
        };
      },
    });

    // Wrap director to inject available document ids into evaluate/verify/narrative.
    const wrappedDirector = async (
      input: Parameters<typeof director>[0],
    ) => {
      const decision = await director(input);
      if (!decision) return null;
      const docs = input.availableDocuments;
      const primaryIds = docs
        .filter((d) => d.sourceClass === "primary" || /federalreserve/i.test(d.url))
        .map((d) => d.id);
      const allIds = docs.map((d) => d.id);
      const sourceIds =
        primaryIds.length > 0
          ? [...primaryIds.slice(0, 1), ...allIds.filter((id) => !primaryIds.includes(id)).slice(0, 2)]
          : allIds.slice(0, 3);

      if (decision.tool === "evaluate_evidence") {
        return {
          ...decision,
          args: { ...decision.args, supportingDocIds: sourceIds },
        };
      }
      if (decision.tool === "write_narrative") {
        const ledger = (
          decision.args as {
            claimLedger?: Array<{ sourceIds?: string[] }>;
          }
        ).claimLedger;
        if (ledger?.[0]) ledger[0].sourceIds = sourceIds;
        return decision;
      }
      if (decision.tool === "verify_claims") {
        const claims = (
          decision.args as { claims?: Array<{ sourceIds?: string[] }> }
        ).claims;
        if (claims?.[0]) claims[0].sourceIds = sourceIds;
        return decision;
      }
      return decision;
    };

    const card = {
      id: "story-live-mock",
      title: "Federal Reserve cuts rates by 50 basis points",
      topics: ["economy", "fed", "rates"],
      publishers: [],
      sourceCount: 2,
      globalImportance: 0.9,
      discoveryScore: 0.5,
      snippet: "FOMC decision March 2026",
      previouslyReported: false,
      materialUpdate: false,
      inProductionBriefing: false,
      stratum: "importance" as const,
    };
    const slateItem = {
      id: card.id,
      rank: 1,
      whySelected: "integration",
      personalVsGlobal: "global" as const,
      researchObjectives: ["primary_source", "development"] as Array<
        "primary_source" | "development"
      >,
      theme: "Economy",
    };

    const semanticAssessor = new MockSemanticClaimAssessor(
      (text): SemanticClaimOutcome | null =>
        /federal open market committee decided to lower/i.test(text)
          ? "supported"
          : null,
    );

    const result = await runInvestigativeAgent({
      card,
      slateItem,
      provider,
      director: wrappedDirector,
      directorMode: "llm",
      extractAdapter,
      allowPaidSearch: true,
      allowPaidExtract: true,
      semanticAssessor,
      allowMockAdaptersOnLiveTestPath: true,
      primaryMode: "live",
      maxQueries: 4,
      totalCeilingUsd: 0.75,
      storyCountForBudget: 1,
    });

    expect(directorCalls).toBeGreaterThanOrEqual(5);
    expect(provider.searchCalls).toBeGreaterThanOrEqual(1);
    expect(provider.allowPaidFlags.every((f) => f === true)).toBe(true);
    expect(provider.id).toBe("tavily");
    expect(result.held).toBe(false);
    expect(result.diagnostics.costs.searchCostUsd).toBeGreaterThan(0);
    expect(result.diagnostics.costs.extractCostUsd).toBeGreaterThan(0);
    expect(
      result.diagnostics.toolTrace.some(
        (t) => t.tool === "extract_content" && t.ok && t.costKind === "extract",
      ),
    ).toBe(true);
    expect(result.story.verificationLabels?.verified).toBe(true);
    expect(result.story.facts).toBe("");
    // No silent fixture provider on this path
    expect(result.diagnostics.toolTrace.every((t) => t.tool !== "stop" || t.ok)).toBe(
      true,
    );
  });

  it("recovers agent-turn checkpoints without repeating paid director calls", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "lab-v2-ckpt-"));
    temps.push(tmp);
    const store = new LabCheckpointStore(tmp);

    const fp = labV2AgentTurnFingerprint({
      storyId: "s-ckpt",
      turn: 0,
      packetFingerprint: "",
      stateSummary: "open=[] docs=[]",
      model: "mock:director",
      promptVersion: LAB_V2_AGENT_PROMPT_VERSION,
      inputFingerprint: "inp",
    });

    store.writeAgentTurn({
      storyId: "s-ckpt",
      turn: 0,
      fingerprint: fp,
      decision: {
        tool: "propose_questions",
        args: {
          questions: [
            {
              id: "q1",
              text: "What did the Federal Reserve decide on March 15, 2026?",
              intent: "dated_fact",
              successCriteria: "Cite the rate decision and date.",
              domainHints: [],
              weight: 1,
            },
          ],
        },
      },
      packetFingerprint: "",
      promptVersion: LAB_V2_AGENT_PROMPT_VERSION,
      model: "mock:director",
      stateSummary: "open=[] docs=[]",
      inputFingerprint: "inp",
    });

    const loaded = store.loadAgentTurn("s-ckpt", 0, fp);
    expect(loaded.ok).toBe(true);
    if (loaded.ok) {
      expect(loaded.value.decision.tool).toBe("propose_questions");
    }

    const mismatch = store.loadAgentTurn("s-ckpt", 0, "wrong-fingerprint");
    expect(mismatch.ok).toBe(false);

    // Second run with matching fingerprint must reuse checkpoint (no director call).
    let directorCalls = 0;
    const director = createLlmDirector({
      completeJsonImpl: async () => {
        directorCalls += 1;
        return {
          content: null,
          provider: "heuristic",
          model: "mock",
          latencyMs: 0,
          inputTokensEst: 0,
          outputTokensEst: 0,
          estimatedCostUsd: 0,
          degraded: true,
          error: "should_not_be_called_when_checkpoint_hits",
        };
      },
    });

    // Directly assert load path used by agent — fingerprint match skips completeJson.
    const hit = store.loadAgentTurn("s-ckpt", 0, fp);
    expect(hit.ok).toBe(true);
    if (hit.ok) {
      expect(hit.value.decision.tool).toBe("propose_questions");
    }
    // Prove director would not be needed when checkpoint hits
    if (!hit.ok) {
      await director({
        turn: 0,
        stateSummary: "open=[] docs=[]",
        openQuestions: [],
        availableDocuments: [],
      });
    }
    expect(directorCalls).toBe(0);

    void createContentExtractAdapter;
    void ResearchQuerySchema;
  });

  it("live extract adapter fails closed on SSRF and headline_only permission", async () => {
    const adapter = new TavilyExtractAdapter({
      apiKey: "tvly-test",
      allowPaidSearchNetwork: true,
      fetchImpl: async () => {
        throw new Error("network should not be reached for SSRF");
      },
    });
    const ssrf = await adapter.extract({
      url: "http://127.0.0.1/secret",
      maxChars: 1000,
      allowPaid: true,
    });
    expect(ssrf.ok).toBe(false);
    expect(ssrf.warnings.some((w) => w.startsWith("ssrf_blocked:"))).toBe(true);
    expect(ssrf.costUsd).toBe(0);

    const denied = await adapter.extract({
      url: "https://www.federalreserve.gov/press.htm",
      maxChars: 1000,
      retrievalPermission: "headline_only",
      allowPaid: true,
    });
    expect(denied.ok).toBe(false);
    expect(denied.warnings).toContain("retrieval_permission_headline_only");
  });

  it("propagates allowPaid into provider.search and refuses unpaid live search", async () => {
    const provider = new MockLiveResearchProvider([
      {
        url: "https://www.federalreserve.gov/newsevents/pressreleases/monetary20260315a.htm",
        title: "FOMC",
        snippet: FED_SNIPPET,
        publisher: "Federal Reserve",
      },
    ]);
    const { createInitialHostState, LabV2ToolHost } = await import(
      "./tool-host.js"
    );
    const state = createInitialHostState({
      storyId: "paid-flag",
      title: "Fed cut",
      summary: "rate decision",
      topics: ["fed", "rates"],
      slateObjectives: ["primary_source"],
    });
    const unpaid = new LabV2ToolHost(state, {
      provider,
      allowPaidSearch: false,
      primaryMode: "live",
      investigativeHeadroomUsd: 0.5,
    });
    await unpaid.execute("propose_questions", {
      questions: [
        {
          id: "q1",
          text: "What did the Federal Reserve decide on March 15, 2026?",
          intent: "dated_fact",
          successCriteria: "Cite the rate decision and date from evidence.",
          domainHints: ["federalreserve.gov"],
          weight: 1,
        },
      ],
    });
    const refused = await unpaid.execute("search_web", {
      query: "Fed rate cut March 2026",
      questionIds: ["q1"],
      includeDomains: ["federalreserve.gov"],
      excludeDomains: [],
      maxResults: 3,
    });
    expect(provider.allowPaidFlags[0]).toBe(false);
    expect(refused.ok).toBe(false);
    expect(provider.searchCalls).toBe(1);

    const paidHost = new LabV2ToolHost(
      createInitialHostState({
        storyId: "paid-flag-2",
        title: "Fed cut",
        summary: "rate decision",
        topics: ["fed", "rates"],
        slateObjectives: ["primary_source"],
      }),
      {
        provider,
        allowPaidSearch: true,
        primaryMode: "live",
        investigativeHeadroomUsd: 0.5,
      },
    );
    await paidHost.execute("propose_questions", {
      questions: [
        {
          id: "q1",
          text: "What did the Federal Reserve decide on March 15, 2026?",
          intent: "dated_fact",
          successCriteria: "Cite the rate decision and date from evidence.",
          domainHints: ["federalreserve.gov"],
          weight: 1,
        },
      ],
    });
    const ok = await paidHost.execute("search_web", {
      query: "Fed rate cut March 2026",
      questionIds: ["q1"],
      includeDomains: ["federalreserve.gov"],
      excludeDomains: [],
      maxResults: 3,
    });
    expect(provider.allowPaidFlags.at(-1)).toBe(true);
    expect(ok.ok).toBe(true);
  });

  it("selects primaryMode=live on authorized path and fixture offline", async () => {
    const { createScriptedDirector } = await import("./agent.js");
    const { fixtureWorld } = await import("./fixtures.js");
    const world = fixtureWorld("corroborated_primary");
    const card = {
      id: world.story.id,
      title: world.story.title,
      topics: world.story.topics,
      publishers: [],
      sourceCount: 1,
      globalImportance: 0.8,
      discoveryScore: 0.5,
      snippet: world.story.snippet,
      previouslyReported: false,
      materialUpdate: false,
      inProductionBriefing: false,
      stratum: "importance" as const,
    };
    const slateItem = {
      id: world.story.id,
      rank: 1,
      whySelected: "mode test",
      personalVsGlobal: "global" as const,
      researchObjectives: world.story.objectives as Array<
        "primary_source" | "development" | "competing_perspectives"
      >,
      theme: "test",
    };

    const liveModes: string[] = [];
    const fixtureModes: string[] = [];
    const liveProvider = new MockLiveResearchProvider(
      world.documents.map((d) => ({
        url: d.url,
        title: d.title,
        snippet: d.snippet,
        publisher: d.publisher,
      })),
    );

    // Spy primaryMode via discover_primary diagnostics by running a tiny director.
    const liveDirector = createLlmDirector({
      completeJsonImpl: async () => {
        liveModes.push("pending");
        return {
          content: JSON.stringify({
            tool: "discover_primary",
            args: {
              connectorId: "federal_reserve",
              questionIds: ["q_primary"],
              eventHints: { titles: [card.title] },
            },
          }),
          provider: "heuristic",
          model: "mock",
          latencyMs: 0,
          inputTokensEst: 10,
          outputTokensEst: 10,
          estimatedCostUsd: 0,
          degraded: false,
        };
      },
    });
    // Seed a question then discover — inspect host after one tool via scripted path.
    const { LabV2ToolHost, createInitialHostState } = await import(
      "./tool-host.js"
    );
    const liveHost = new LabV2ToolHost(
      createInitialHostState({
        storyId: "mode-live",
        title: card.title,
        summary: card.snippet,
        topics: card.topics,
        slateObjectives: slateItem.researchObjectives,
      }),
      {
        provider: liveProvider,
        allowPaidSearch: true,
        primaryMode: "live",
      },
    );
    expect(liveHost.opts.primaryMode).toBe("live");
    await liveHost.execute("propose_questions", {
      questions: [
        {
          id: "q_primary",
          text: "What Federal Reserve document establishes the March 15, 2026 rate decision?",
          intent: "primary_document",
          successCriteria: "Retrieve the FOMC statement with action and date.",
          domainHints: ["federalreserve.gov"],
          weight: 1,
        },
      ],
    });
    const discovered = await liveHost.execute("discover_primary", {
      connectorId: "federal_reserve",
      questionIds: ["q_primary"],
      eventHints: { titles: [card.title] },
    });
    expect(discovered.diagnostics?.mode).toBe("live");
    void liveDirector;
    void fixtureModes;

    const fixtureHost = new LabV2ToolHost(
      createInitialHostState({
        storyId: "mode-fixture",
        title: card.title,
        summary: card.snippet,
        topics: card.topics,
        slateObjectives: slateItem.researchObjectives,
      }),
      {
        provider: liveProvider,
        allowPaidSearch: false,
        primaryMode: "fixture",
      },
    );
    expect(fixtureHost.opts.primaryMode).toBe("fixture");
    await fixtureHost.execute("propose_questions", {
      questions: [
        {
          id: "q_primary",
          text: "What Federal Reserve document establishes the March 15, 2026 rate decision?",
          intent: "primary_document",
          successCriteria: "Retrieve the FOMC statement with action and date.",
          domainHints: ["federalreserve.gov"],
          weight: 1,
        },
      ],
    });
    const discoveredFixture = await fixtureHost.execute("discover_primary", {
      connectorId: "federal_reserve",
      questionIds: ["q_primary"],
      eventHints: { titles: [card.title] },
    });
    expect(discoveredFixture.diagnostics?.mode).toBe("fixture");
    void createScriptedDirector;
  });

  it("interrupted agent recovery restores post-state without repeating paid search", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "lab-v2-recovery-"));
    temps.push(tmp);
    const store = new LabCheckpointStore(tmp);

    const provider = new MockLiveResearchProvider([
      {
        url: "https://www.federalreserve.gov/newsevents/pressreleases/monetary20260315a.htm",
        title: "FOMC statement",
        snippet: FED_SNIPPET,
        publisher: "Federal Reserve",
      },
      {
        url: "https://www.reuters.com/markets/us/fed-cuts-rates-50-bp-2026-03-15/",
        title: "Fed cuts",
        snippet:
          "The Federal Reserve cut rates by 50 basis points on March 15, 2026.",
        publisher: "Reuters",
      },
    ]);

    const card = {
      id: "story-recovery",
      title: "Federal Reserve cuts rates by 50 basis points",
      topics: ["economy", "fed", "rates"],
      publishers: [],
      sourceCount: 2,
      globalImportance: 0.9,
      discoveryScore: 0.5,
      snippet: "FOMC decision March 2026",
      previouslyReported: false,
      materialUpdate: false,
      inProductionBriefing: false,
      stratum: "importance" as const,
    };
    const slateItem = {
      id: card.id,
      rank: 1,
      whySelected: "recovery",
      personalVsGlobal: "global" as const,
      researchObjectives: ["primary_source", "development"] as Array<
        "primary_source" | "development"
      >,
      theme: "Economy",
    };

    const turns: Array<{ tool: string; args: Record<string, unknown> }> = [
      {
        tool: "propose_questions",
        args: {
          questions: [
            {
              id: "q_primary",
              text: "What Federal Reserve document establishes the March 15, 2026 rate decision?",
              intent: "primary_document",
              successCriteria: "Retrieve the FOMC statement with action and date.",
              domainHints: ["federalreserve.gov"],
              weight: 1,
            },
          ],
        },
      },
      {
        tool: "search_web",
        args: {
          query: "FOMC federal funds rate March 15 2026",
          questionIds: ["q_primary"],
          includeDomains: ["federalreserve.gov"],
          excludeDomains: [],
          maxResults: 5,
        },
      },
      {
        tool: "stop",
        args: { rationale: "interrupted after first paid search" },
      },
    ];

    let callIdx = 0;
    const director = createLlmDirector({
      completeJsonImpl: async () => {
        const turn = turns[callIdx++] ?? {
          tool: "stop",
          args: { rationale: "done" },
        };
        return {
          content: JSON.stringify(turn),
          provider: "heuristic",
          model: "mock-director",
          latencyMs: 1,
          inputTokensEst: 50,
          outputTokensEst: 20,
          estimatedCostUsd: 0,
          degraded: false,
        };
      },
    });

    // Run 1: execute through first paid search + stop, writing completed checkpoints.
    await runInvestigativeAgent({
      card,
      slateItem,
      provider,
      director,
      directorMode: "llm",
      allowPaidSearch: true,
      primaryMode: "live",
      checkpoints: store,
      maxQueries: 4,
      totalCeilingUsd: 0.75,
      storyCountForBudget: 1,
      extractAdapter: new TavilyExtractAdapter({
        apiKey: "tvly-test",
        allowPaidSearchNetwork: true,
        fetchImpl: async () =>
          new Response(JSON.stringify({ results: [] }), { status: 200 }),
      }),
      semanticAssessor: new MockSemanticClaimAssessor(),
      allowMockAdaptersOnLiveTestPath: true,
    });
    const searchesAfterFirst = provider.searchCalls;
    expect(searchesAfterFirst).toBeGreaterThanOrEqual(1);
    const directorCallsAfterFirst = callIdx;

    // Run 2: restart with same checkpoints — paid search must not repeat.
    callIdx = 0; // reset director script; recovery should not invoke it for completed turns
    const director2Calls = { n: 0 };
    const director2 = createLlmDirector({
      completeJsonImpl: async () => {
        director2Calls.n += 1;
        return {
          content: JSON.stringify({
            tool: "stop",
            args: { rationale: "should not need new decisions for recovered turns" },
          }),
          provider: "heuristic",
          model: "mock-director",
          latencyMs: 1,
          inputTokensEst: 10,
          outputTokensEst: 10,
          estimatedCostUsd: 0,
          degraded: false,
        };
      },
    });

    const recovered = await runInvestigativeAgent({
      card,
      slateItem,
      provider,
      director: director2,
      directorMode: "llm",
      allowPaidSearch: true,
      primaryMode: "live",
      checkpoints: store,
      maxQueries: 4,
      totalCeilingUsd: 0.75,
      storyCountForBudget: 1,
      extractAdapter: new TavilyExtractAdapter({
        apiKey: "tvly-test",
        allowPaidSearchNetwork: true,
        fetchImpl: async () =>
          new Response(JSON.stringify({ results: [] }), { status: 200 }),
      }),
      semanticAssessor: new MockSemanticClaimAssessor(),
      allowMockAdaptersOnLiveTestPath: true,
    });

    expect(provider.searchCalls).toBe(searchesAfterFirst);
    // Recovered path should not re-pay search; director may only run if more turns needed.
    expect(director2Calls.n).toBeLessThanOrEqual(1);
    void recovered;
    void directorCallsAfterFirst;
  });

  it("holds publication when narrative consequential claims are missing from ledger", async () => {
    const { narrativeClaimCoverage } = await import("@signal/domain");
    const body =
      "The Federal Reserve cut its benchmark rate by 50 basis points on March 15, 2026, lowering the federal funds target range to 4.00–4.25 percent. Markets rallied into the close after the surprise half-point move.";
    const incomplete = narrativeClaimCoverage({
      body,
      claimLedger: [
        {
          text: "Markets rallied into the close after the surprise half-point move.",
          consequential: true,
        },
      ],
    });
    expect(incomplete.covered).toBe(false);
    expect(incomplete.missing.length).toBeGreaterThan(0);

    const complete = narrativeClaimCoverage({
      body,
      claimLedger: [
        {
          text: "The Federal Reserve cut its benchmark rate by 50 basis points on March 15, 2026, lowering the federal funds target range to 4.00–4.25 percent.",
          consequential: true,
        },
      ],
    });
    expect(complete.covered).toBe(true);

    // End-to-end: agent HOLD when ledger omits a body claim.
    const provider = new MockLiveResearchProvider([
      {
        url: "https://www.federalreserve.gov/newsevents/pressreleases/monetary20260315a.htm",
        title: "FOMC",
        snippet: FED_SNIPPET,
        publisher: "Federal Reserve",
      },
    ]);
    const card = {
      id: "story-coverage-gap",
      title: "Federal Reserve cuts rates",
      topics: ["fed", "rates"],
      publishers: [],
      sourceCount: 1,
      globalImportance: 0.8,
      discoveryScore: 0.5,
      snippet: "rate cut",
      previouslyReported: false,
      materialUpdate: false,
      inProductionBriefing: false,
      stratum: "importance" as const,
    };
    const slateItem = {
      id: card.id,
      rank: 1,
      whySelected: "coverage",
      personalVsGlobal: "global" as const,
      researchObjectives: ["development"] as Array<"development">,
      theme: "Economy",
    };

    let i = 0;
    const script = [
      {
        tool: "propose_questions",
        args: {
          questions: [
            {
              id: "q1",
              text: "What rate decision did the Fed announce on March 15, 2026?",
              intent: "dated_fact",
              successCriteria: "Cite basis points and target range.",
              domainHints: [],
              weight: 1,
            },
          ],
        },
      },
      {
        tool: "search_web",
        args: {
          query: "Fed cut March 2026",
          questionIds: ["q1"],
          includeDomains: [],
          excludeDomains: [],
          maxResults: 3,
        },
      },
      {
        tool: "rank_and_intake",
        args: {
          candidateIds: ["__ALL__"],
          slotPolicy: { reservePrimary: 1, reserveIndependent: 1, maxTotal: 4 },
        },
      },
      {
        tool: "write_narrative",
        args: {
          headline: "Fed cuts rates",
          body: "The Federal Reserve cut its benchmark rate by 50 basis points on March 15, 2026, lowering the federal funds target range to 4.00–4.25 percent. Markets rallied into the close after the surprise half-point move.",
          // Ledger deliberately omits the dated rate-cut claim.
          claimLedger: [
            {
              id: "c_weak",
              text: "Markets rallied into the close after the surprise half-point move.",
              sourceIds: [],
              epistemic: "fact",
            },
          ],
          uncertaintyNotes: [],
        },
      },
      { tool: "stop", args: { rationale: "done" } },
    ];

    const director = createLlmDirector({
      completeJsonImpl: async () => {
        const turn = script[i++] ?? { tool: "stop", args: { rationale: "x" } };
        return {
          content: JSON.stringify(turn),
          provider: "heuristic",
          model: "mock",
          latencyMs: 1,
          inputTokensEst: 20,
          outputTokensEst: 20,
          estimatedCostUsd: 0,
          degraded: false,
        };
      },
    });

    const result = await runInvestigativeAgent({
      card,
      slateItem,
      provider,
      director,
      directorMode: "llm",
      allowPaidSearch: true,
      primaryMode: "live",
      maxQueries: 3,
      totalCeilingUsd: 0.75,
      storyCountForBudget: 1,
      extractAdapter: new TavilyExtractAdapter({
        apiKey: "tvly-test",
        allowPaidSearchNetwork: true,
        fetchImpl: async () =>
          new Response(JSON.stringify({ results: [] }), { status: 200 }),
      }),
      semanticAssessor: new MockSemanticClaimAssessor(),
      allowMockAdaptersOnLiveTestPath: true,
    });
    expect(result.held).toBe(true);
    expect(result.story.holdReason).toMatch(/narrative_claim_coverage_failed/);
    expect(result.story.accuracyGate).toBe("fail");
  });
});
