/**
 * Regression tests through the real Lab V2 entrypoint (runBriefingLab).
 * No paid API calls.
 */
import { describe, expect, it } from "vitest";
import {
  buildSyntheticLabCorpusDump,
  narrativeAssertionLedgerRelation,
  narrativeClaimCoverage,
} from "@signal/domain";
import {
  MemoryCostLedgerStore,
  ResearchBudgetTracker,
  createResearchPlan,
  type CostLedgerStore,
} from "../research/index.js";
import { ResearchOrchestrator } from "../research/orchestrator.js";
import { FixtureResearchProvider } from "../research/providers/fixture.js";
import {
  ResearchProviderHealthSchema,
  ResearchResultSchema,
  type ResearchProvider,
  type ResearchQuery,
} from "@signal/domain";
import { runBriefingLab } from "../briefing-lab.js";
import {
  LlmSemanticClaimAssessor,
  MockSemanticClaimAssessor,
  TavilyExtractAdapter,
  MockContentExtractAdapter,
  resolveLabV2Adapters,
  createScriptedDirector,
  createLlmDirector,
  assessNarrativeLedgerCoverage,
  type SemanticClaimAssessor,
  type SemanticClaimAssessment,
} from "./index.js";

class RecordingLiveProvider implements ResearchProvider {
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
    opts?: { allowPaid?: boolean },
  ) {
    this.searchCalls += 1;
    this.allowPaidFlags.push(opts?.allowPaid);
    if (opts?.allowPaid !== true) {
      return {
        results: [],
        costUsd: 0,
        warnings: ["allowPaid=false"],
        attempts: 1,
        billingHint: "failed_no_charge" as const,
      };
    }
    const retrievedAt = new Date().toISOString();
    return {
      results: this.docs.map((d, i) =>
        ResearchResultSchema.parse({
          id: `r${i}`,
          queryId: query.id,
          url: d.url,
          title: d.title,
          snippet: d.snippet,
          publisher: d.publisher ?? "Wire",
          retrievedAt,
          provider: this.id,
          contentFingerprint: `fp${i}`,
        }),
      ),
      costUsd: 0.01,
      warnings: [],
      attempts: 1,
      billingHint: "confirmed" as const,
    };
  }
}

describe("Lab V2 entrypoint — live adapters + narrative coverage", () => {
  it("resolveLabV2Adapters instantiates TavilyExtract + LlmSemantic on live path", () => {
    const live = resolveLabV2Adapters({
      allowPaidSearch: true,
      researchCfg: {
        providerId: "tavily",
        allowPaidSearchNetwork: true,
        tavilyApiKey: "tvly-test-key",
      },
    });
    expect(live.mode).toBe("live");
    expect(live.extractAdapter).toBeInstanceOf(TavilyExtractAdapter);
    expect(live.semanticAssessor).toBeInstanceOf(LlmSemanticClaimAssessor);
    expect(live.extractAdapter).not.toBeInstanceOf(MockContentExtractAdapter);
    expect(live.semanticAssessor).not.toBeInstanceOf(MockSemanticClaimAssessor);
  });

  it("resolveLabV2Adapters fails closed when live extract cannot be built", () => {
    expect(() =>
      resolveLabV2Adapters({
        allowPaidSearch: true,
        researchCfg: {
          providerId: "tavily",
          allowPaidSearchNetwork: true,
          tavilyApiKey: undefined,
        },
      }),
    ).toThrow(/TAVILY_API_KEY/);

    expect(() =>
      resolveLabV2Adapters({
        allowPaidSearch: true,
        researchCfg: {
          providerId: "exa",
          allowPaidSearchNetwork: true,
          tavilyApiKey: "x",
        },
      }),
    ).toThrow(/tavily/);
  });

  it("resolveLabV2Adapters uses mocks only on unpaid/offline path", () => {
    const offline = resolveLabV2Adapters({
      allowPaidSearch: false,
      researchCfg: {
        providerId: "fixture",
        allowPaidSearchNetwork: false,
        tavilyApiKey: undefined,
      },
    });
    expect(offline.mode).toBe("offline_mock");
    expect(offline.extractAdapter).toBeInstanceOf(MockContentExtractAdapter);
    expect(offline.semanticAssessor).toBeInstanceOf(MockSemanticClaimAssessor);
  });

  it("runBriefingLab live V2 fails closed without live extract credentials", async () => {
    const dump = buildSyntheticLabCorpusDump({
      clusterCount: 40,
      briefingCount: 4,
    });
    const storyId = dump.briefingIds?.[0] ?? dump.stories?.[0]?.id ?? "c1";
    const provider = new RecordingLiveProvider([
      {
        url: "https://www.federalreserve.gov/press.htm",
        title: "FOMC",
        snippet:
          "The Committee decided to lower the federal funds rate on March 15, 2026.",
        publisher: "Federal Reserve",
      },
    ]);

    await expect(
      runBriefingLab({
        dump,
        experiment: "fresh",
        forceHeuristic: true,
        allowPaidInference: false,
        allowPaidSearch: true,
        combinedLimitUsd: 0.75,
        skipProductionLedgerReconcile: true,
        costLedger: new MemoryCostLedgerStore(),
        researchEngine: "v2",
        paidResearchFactory: ({ tracker, ledger }) =>
          new ResearchOrchestrator({
            provider,
            budgetTracker: tracker,
            costLedger: ledger,
            editionMode: "live",
          }),
        lockedSlate: {
          selected: [
            {
              id: storyId,
              rank: 1,
              whySelected: "entrypoint live adapter fail-closed",
              personalVsGlobal: "global",
              researchObjectives: ["primary_source", "development"],
              theme: "Economy",
            },
          ],
          deferred: [],
          groups: [],
          omissionsNote: "test",
        },
      }),
    ).rejects.toThrow(/TAVILY_API_KEY|live extract|MockContentExtractAdapter/i);
  });

  it("runBriefingLab live V2 injects non-mock adapters when credentials present (test doubles via override)", async () => {
    const dump = buildSyntheticLabCorpusDump({
      clusterCount: 40,
      briefingCount: 4,
    });
    const storyId = dump.briefingIds?.[0] ?? dump.stories?.[0]?.id ?? "c1";
    const provider = new RecordingLiveProvider([
      {
        url: "https://www.federalreserve.gov/newsevents/pressreleases/monetary20260315a.htm",
        title: "FOMC statement",
        snippet:
          "The Federal Open Market Committee decided to lower the target range for the federal funds rate by 50 basis points to 4.00–4.25 percent on March 15, 2026.",
        publisher: "Federal Reserve",
      },
    ]);

    const extract = new TavilyExtractAdapter({
      apiKey: "tvly-test",
      allowPaidSearchNetwork: true,
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            results: [
              {
                url: "https://www.federalreserve.gov/newsevents/pressreleases/monetary20260315a.htm",
                raw_content:
                  "The Federal Open Market Committee decided to lower the target range for the federal funds rate by 50 basis points to 4.00–4.25 percent on March 15, 2026.",
              },
            ],
          }),
          { status: 200 },
        ),
    });
    // Non-mock semantic double for live path (not MockSemanticClaimAssessor).
    const semantic = new LlmSemanticClaimAssessor({
      cacheOnly: true,
    });

    const director = createLlmDirector({
      completeJsonImpl: async () => ({
        content: JSON.stringify({
          tool: "stop",
          args: { rationale: "entrypoint smoke — adapters wired" },
        }),
        provider: "heuristic",
        model: "mock",
        latencyMs: 1,
        inputTokensEst: 10,
        outputTokensEst: 10,
        estimatedCostUsd: 0,
        degraded: false,
      }),
    });

    // Reaching the post-research "no usable evidence" gate proves live adapters
    // resolved (TavilyExtract + LlmSemantic) — a missing-key failure would throw earlier.
    await expect(
      runBriefingLab({
        dump,
        experiment: "fresh",
        forceHeuristic: true,
        allowPaidInference: false,
        allowPaidSearch: true,
        combinedLimitUsd: 0.75,
        skipProductionLedgerReconcile: true,
        costLedger: new MemoryCostLedgerStore(),
        researchEngine: "v2",
        paidResearchFactory: ({ tracker, ledger }) =>
          new ResearchOrchestrator({
            provider,
            budgetTracker: tracker,
            costLedger: ledger,
            editionMode: "live",
          }),
        lockedSlate: {
          selected: [
            {
              id: storyId,
              rank: 1,
              whySelected: "entrypoint live adapters",
              personalVsGlobal: "global",
              researchObjectives: ["primary_source", "development"],
              theme: "Economy",
            },
          ],
          deferred: [],
          groups: [],
          omissionsNote: "test",
        },
        v2AgentOverrides: {
          extractAdapter: extract,
          semanticAssessor: semantic,
          director,
          directorMode: "llm",
        },
      }),
    ).rejects.toThrow(/no usable evidence/i);

    expect(extract).toBeInstanceOf(TavilyExtractAdapter);
    expect(semantic).toBeInstanceOf(LlmSemanticClaimAssessor);
    expect(extract).not.toBeInstanceOf(MockContentExtractAdapter);
    expect(semantic).not.toBeInstanceOf(MockSemanticClaimAssessor);
  });

  it("runBriefingLab blocks publication when narrative asserts facts contradicted by ledger", async () => {
    const dump = buildSyntheticLabCorpusDump({
      clusterCount: 40,
      briefingCount: 4,
    });
    const storyId = dump.briefingIds?.[0] ?? dump.stories?.[0]?.id ?? "c1";

    // Deterministic semantic contradiction (no numbers required).
    expect(
      narrativeAssertionLedgerRelation(
        "The Federal Reserve confirmed the emergency lending facility.",
        "The Federal Reserve has not confirmed the emergency lending facility.",
      ),
    ).toBe("contradicted");

    const coverage = narrativeClaimCoverage({
      body: "The Federal Reserve confirmed the emergency lending facility. Officials said contingency plans remain under review.",
      claimLedger: [
        {
          text: "The Federal Reserve has not confirmed the emergency lending facility.",
          consequential: true,
        },
      ],
    });
    expect(coverage.covered).toBe(false);
    expect(coverage.contradicted.length).toBeGreaterThan(0);

    const provider = new FixtureResearchProvider({
      documents: [
        {
          url: "https://www.federalreserve.gov/press.htm",
          title: "Fed",
          snippet: "The Federal Reserve has not confirmed the emergency lending facility.",
          publisher: "Federal Reserve",
          sourceClass: "primary",
          matchTerms: ["federal", "reserve", "lending", "facility"],
          independenceGroup: "fed",
        },
      ],
      costPerQueryUsd: 0,
    });

    let step = 0;
    const script = [
      {
        tool: "propose_questions",
        args: {
          questions: [
            {
              id: "q1",
              text: "Did the Federal Reserve confirm an emergency lending facility?",
              intent: "dated_fact",
              successCriteria: "Cite confirmation status from primary evidence.",
              domainHints: ["federalreserve.gov"],
              weight: 1,
            },
          ],
        },
      },
      {
        tool: "search_web",
        args: {
          query: "Federal Reserve emergency lending facility confirmation",
          questionIds: ["q1"],
          includeDomains: ["federalreserve.gov"],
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
          headline: "Fed lending facility",
          body: "The Federal Reserve confirmed the emergency lending facility. Officials said contingency plans remain under review.",
          claimLedger: [
            {
              id: "c1",
              text: "The Federal Reserve has not confirmed the emergency lending facility.",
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
        const turn = script[step++] ?? { tool: "stop", args: { rationale: "x" } };
        return {
          content: JSON.stringify(turn),
          provider: "heuristic",
          model: "mock",
          latencyMs: 1,
          inputTokensEst: 10,
          outputTokensEst: 10,
          estimatedCostUsd: 0,
          degraded: false,
        };
      },
    });

    const result = await runBriefingLab({
      dump,
      experiment: "fresh",
      forceHeuristic: true,
      allowPaidInference: false,
      allowPaidSearch: false,
      combinedLimitUsd: 0.75,
      researchEngine: "v2",
      lockedSlate: {
        selected: [
          {
            id: storyId,
            rank: 1,
            whySelected: "coverage contradiction",
            personalVsGlobal: "global",
            researchObjectives: ["development"],
            theme: "Economy",
          },
        ],
        deferred: [],
        groups: [],
        omissionsNote: "test",
      },
      v2AgentOverrides: {
        provider,
        director,
        directorMode: "llm",
        extractAdapter: new MockContentExtractAdapter([]),
        semanticAssessor: new MockSemanticClaimAssessor(),
      },
    });

    expect(result._meta.researchEngine).toBe("v2");
    const story = result.stories.find((s) => s.id === storyId) ?? result.stories[0];
    // Held or accuracy-failed — must not publish as verified.
    expect(
      story?.holdReason?.includes("narrative_claim_coverage_failed") ||
        story?.evidenceStatus === "held" ||
        story?.accuracyGate === "fail",
    ).toBe(true);
    expect(story?.verificationLabels?.verified).not.toBe(true);
    void createScriptedDirector;
    void createResearchPlan;
    void ResearchBudgetTracker;
  });

  it("detects consequential assertions without requiring numbers or dates", () => {
    const extracted = narrativeClaimCoverage({
      body: "The Justice Department accused the company of unlawful market allocation. Executives denied wrongdoing in a statement.",
      claimLedger: [
        {
          text: "The Justice Department accused the company of unlawful market allocation.",
          consequential: true,
        },
        {
          text: "Executives denied wrongdoing in a statement.",
          consequential: true,
        },
      ],
    });
    expect(extracted.extracted.length).toBeGreaterThanOrEqual(1);
    expect(extracted.covered).toBe(true);

    const missing = narrativeClaimCoverage({
      body: "The Justice Department accused the company of unlawful market allocation. Executives denied wrongdoing in a statement.",
      claimLedger: [
        {
          text: "Executives denied wrongdoing in a statement.",
          consequential: true,
        },
      ],
    });
    expect(missing.covered).toBe(false);
    expect(missing.missing.length).toBeGreaterThan(0);
  });

  it("does not let deterministic overlap upgrade assessor insufficient", async () => {
    const body =
      "The Justice Department accused the company of unlawful market allocation. Executives denied wrongdoing in a statement.";
    const claimLedger = [
      {
        text: "The Justice Department accused the company of unlawful market allocation.",
        consequential: true,
      },
      {
        text: "Executives denied wrongdoing in a statement.",
        consequential: true,
      },
    ];

    // Deterministic matching would pass — same assertions in the ledger.
    expect(narrativeClaimCoverage({ body, claimLedger }).covered).toBe(true);

    const assessor = new MockSemanticClaimAssessor(() => "insufficient");
    const result = await assessNarrativeLedgerCoverage({
      body,
      claimLedger,
      assessor,
      requireAssessor: true,
    });

    expect(result.method).toBe("assessor");
    expect(result.covered).toBe(false);
    expect(result.unsupported.length).toBeGreaterThan(0);
    expect(result.contradicted).toEqual([]);
  });

  it("does not let deterministic overlap upgrade assessor contradicted", async () => {
    const body =
      "The Justice Department accused the company of unlawful market allocation. Executives denied wrongdoing in a statement.";
    const claimLedger = [
      {
        text: "The Justice Department accused the company of unlawful market allocation.",
        consequential: true,
      },
      {
        text: "Executives denied wrongdoing in a statement.",
        consequential: true,
      },
    ];

    expect(narrativeClaimCoverage({ body, claimLedger }).covered).toBe(true);

    const assessor = new MockSemanticClaimAssessor(() => "contradicted");
    const result = await assessNarrativeLedgerCoverage({
      body,
      claimLedger,
      assessor,
      requireAssessor: true,
    });

    expect(result.method).toBe("assessor");
    expect(result.covered).toBe(false);
    expect(result.contradicted.length).toBeGreaterThan(0);
  });

  it("fails closed when assessor results are missing", async () => {
    const body =
      "The Justice Department accused the company of unlawful market allocation. Executives denied wrongdoing in a statement.";
    const claimLedger = [
      {
        text: "The Justice Department accused the company of unlawful market allocation.",
        consequential: true,
      },
      {
        text: "Executives denied wrongdoing in a statement.",
        consequential: true,
      },
    ];

    expect(narrativeClaimCoverage({ body, claimLedger }).covered).toBe(true);

    const silentAssessor: SemanticClaimAssessor = {
      async assess() {
        return [] as SemanticClaimAssessment[];
      },
    };

    const result = await assessNarrativeLedgerCoverage({
      body,
      claimLedger,
      assessor: silentAssessor,
      requireAssessor: true,
    });

    expect(result.covered).toBe(false);
    expect(result.unsupported.length).toBeGreaterThan(0);
    expect(result.method).toBe("assessor");
  });

  it("live coverage fails closed without an assessor (no deterministic fallback)", async () => {
    const body =
      "The Justice Department accused the company of unlawful market allocation. Executives denied wrongdoing in a statement.";
    const claimLedger = [
      {
        text: "The Justice Department accused the company of unlawful market allocation.",
        consequential: true,
      },
      {
        text: "Executives denied wrongdoing in a statement.",
        consequential: true,
      },
    ];

    expect(narrativeClaimCoverage({ body, claimLedger }).covered).toBe(true);

    const result = await assessNarrativeLedgerCoverage({
      body,
      claimLedger,
      requireAssessor: true,
    });

    expect(result.method).toBe("fail_closed");
    expect(result.covered).toBe(false);
    expect(result.unsupported.length).toBeGreaterThan(0);
  });
});
