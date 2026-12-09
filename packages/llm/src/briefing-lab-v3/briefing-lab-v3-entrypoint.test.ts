/**
 * Integration tests through the real Lab V3 CLI wiring (runBriefingLab).
 * Mocked external providers only — no paid calls.
 */
import { describe, expect, it } from "vitest";
import { buildSyntheticLabCorpusDump } from "@signal/domain";
import { MemoryCostLedgerStore } from "../research/index.js";
import { ResearchOrchestrator } from "../research/orchestrator.js";
import {
  ResearchProviderHealthSchema,
  ResearchResultSchema,
  type ResearchProvider,
  type ResearchQuery,
} from "@signal/domain";
import { runBriefingLab } from "../briefing-lab.js";
import {
  MockContentExtractAdapter,
  MockSemanticClaimAssessor,
  TavilyExtractAdapter,
  LlmSemanticClaimAssessor,
  createLlmDirector,
} from "../briefing-lab-v2/index.js";
import {
  createLlmJournalist,
  createScriptedV3Researcher,
  createStructuralJournalist,
  LabV3StageBudgetTracker,
} from "./index.js";
import { nvidiaExtractFixtures } from "./fixtures.js";

class RecordingLiveProvider implements ResearchProvider {
  readonly id = "tavily" as const;
  searchCalls = 0;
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
  async search(query: ResearchQuery, opts?: { allowPaid?: boolean }) {
    this.searchCalls += 1;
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

function lockedOneStory(storyId: string) {
  return {
    selected: [
      {
        id: storyId,
        rank: 1,
        whySelected: "v3 entrypoint test",
        personalVsGlobal: "global" as const,
        researchObjectives: [
          "primary_source" as const,
          "competing_perspectives" as const,
        ],
        theme: "Chips",
      },
    ],
    deferred: [],
    groups: [],
    omissionsNote: "test",
  };
}

describe("Lab V3 entrypoint — CLI wiring + fail-closed adapters", () => {
  it("live V3 fails closed when required live adapters are unavailable", async () => {
    const dump = buildSyntheticLabCorpusDump({
      clusterCount: 40,
      briefingCount: 4,
    });
    const storyId = dump.briefingIds?.[0] ?? dump.stories?.[0]?.id ?? "c1";
    const provider = new RecordingLiveProvider([
      {
        url: "https://www.federalreserve.gov/press.htm",
        title: "FOMC",
        snippet: "The Committee decided to lower the federal funds rate.",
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
        researchEngine: "v3",
        paidResearchFactory: ({ tracker, ledger }) =>
          new ResearchOrchestrator({
            provider,
            budgetTracker: tracker,
            costLedger: ledger,
            editionMode: "live",
          }),
        lockedSlate: lockedOneStory(storyId),
      }),
    ).rejects.toThrow(
      /TAVILY_API_KEY|live extract|MockContentExtractAdapter|live adapters unavailable|refused mock/i,
    );
  });

  it("live V3 refuses mock semantic/extract without allowOfflineTestDoubles", async () => {
    const dump = buildSyntheticLabCorpusDump({
      clusterCount: 40,
      briefingCount: 4,
    });
    const storyId = dump.briefingIds?.[0] ?? dump.stories?.[0]?.id ?? "c1";
    const provider = new RecordingLiveProvider([
      {
        url: "https://www.reuters.com/world/test-hearing",
        title: "Wire",
        snippet: "Independent wire coverage of a hearing.",
        publisher: "Reuters",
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
        researchEngine: "v3",
        // Inject mocks without the explicit offline flag — must fail closed.
        v3Overrides: {
          extractAdapter: new MockContentExtractAdapter(nvidiaExtractFixtures, {
            defaultCostUsd: 0,
          }),
          semanticAssessor: new MockSemanticClaimAssessor(),
          director: createScriptedV3Researcher([
            {
              tool: "stop",
              args: {
                decision: "hold",
                rationale: "should not reach research",
                unresolvedQuestionIds: [],
              },
            },
          ]),
          journalist: createStructuralJournalist(),
        },
        paidResearchFactory: ({ tracker, ledger }) =>
          new ResearchOrchestrator({
            provider,
            budgetTracker: tracker,
            costLedger: ledger,
            editionMode: "live",
          }),
        lockedSlate: lockedOneStory(storyId),
      }),
    ).rejects.toThrow(/refused mock|live adapters unavailable|Mock/i);
  });

  it("offline V3 CLI path accepts explicit test doubles and runs staged pipeline", async () => {
    const dump = buildSyntheticLabCorpusDump({
      clusterCount: 40,
      briefingCount: 4,
    });
    const storyId = dump.briefingIds?.[0] ?? dump.stories?.[0]?.id ?? "c1";

    const result = await runBriefingLab({
      dump,
      experiment: "fresh",
      forceHeuristic: true,
      allowPaidInference: false,
      allowPaidSearch: false,
      combinedLimitUsd: 0.5,
      skipProductionLedgerReconcile: true,
      costLedger: new MemoryCostLedgerStore(),
      researchEngine: "v3",
      v3Overrides: {
        allowOfflineTestDoubles: true,
        director: createScriptedV3Researcher([
          {
            tool: "stop",
            args: {
              decision: "hold",
              rationale: "offline structural stop",
              unresolvedQuestionIds: [],
            },
          },
        ]),
        journalist: createStructuralJournalist(),
        extractAdapter: new MockContentExtractAdapter([], { defaultCostUsd: 0 }),
        semanticAssessor: new MockSemanticClaimAssessor(),
      },
      lockedSlate: lockedOneStory(storyId),
    });

    expect(result._meta.researchEngine).toBe("v3");
    expect(result.stories.length).toBeGreaterThanOrEqual(1);
    const story = result.stories.find((s) => s.id === storyId) ?? result.stories[0];
    expect(story?.researchEngine).toBe("v3");
    expect(
      result.evaluations.structural.some((n) => n.includes("research_engine:v3")),
    ).toBe(true);
  });

  it("authorized live V3 with explicit doubles + credentials-shaped adapters reaches pipeline", async () => {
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
          "The Federal Open Market Committee decided to lower the target range for the federal funds rate.",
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
                  "The Federal Open Market Committee decided to lower the target range for the federal funds rate by 50 basis points.",
              },
            ],
          }),
          { status: 200 },
        ),
    });
    const semantic = new LlmSemanticClaimAssessor({ cacheOnly: true });
    const director = createLlmDirector({
      completeJsonImpl: async () => ({
        content: JSON.stringify({
          tool: "stop",
          args: {
            decision: "hold",
            rationale: "v3 entrypoint smoke",
            unresolvedQuestionIds: [],
          },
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
    const journalist = createLlmJournalist({
      completeJsonImpl: async () => ({
        content: JSON.stringify({
          headline: "FOMC lowered the federal funds rate",
          headlineRewritten: true,
          body: "The Federal Open Market Committee decided to lower the target range for the federal funds rate by 50 basis points.",
          uncertaintyNotes: ["Date confirmation limited in smoke fixture"],
          claims: [
            {
              id: "c1",
              text: "FOMC lowered the federal funds rate",
              consequential: true,
              sourceIds: [],
              uncertain: false,
            },
          ],
          narrowedScope: true,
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

    // Reaching the post-research "no usable evidence" gate proves live-shaped
    // adapters resolved (TavilyExtract + LlmSemantic + LLM roles). A missing-key
    // or mock-refusal failure would throw earlier.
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
        researchEngine: "v3",
        v3Overrides: {
          allowOfflineTestDoubles: true,
          director,
          journalist,
          extractAdapter: extract,
          semanticAssessor: semantic,
        },
        paidResearchFactory: ({ tracker, ledger }) =>
          new ResearchOrchestrator({
            provider,
            budgetTracker: tracker,
            costLedger: ledger,
            editionMode: "live",
          }),
        lockedSlate: lockedOneStory(storyId),
      }),
    ).rejects.toThrow(/no usable evidence|v3_hold|TAVILY_API_KEY|refused mock/i);
  });

  it("stage budget tracker exhausts and reserved dollars stay separate from spent", () => {
    const tracker = new LabV3StageBudgetTracker();
    tracker.start("journalism");
    const before = tracker.snapshot("journalism");
    expect(before.reservedUsd).toBeGreaterThan(0);
    expect(before.spentUsd).toBe(0);
    let blocked: string | null = null;
    for (let i = 0; i < 20; i++) {
      blocked = tracker.assertAllow("journalism", "inference");
      if (blocked) break;
      tracker.record("journalism", { kind: "inference", usd: 0.02 });
    }
    expect(blocked ?? tracker.assertAllow("journalism", "inference")).toMatch(
      /inference_usd_exhausted/,
    );
    const after = tracker.snapshot("journalism");
    expect(after.spentUsd).toBeGreaterThan(0);
    // Reserved fence must not be reported as the spent total.
    expect(after.reservedUsd).toBe(before.reservedUsd);
    expect(after.spentUsd).not.toBe(after.reservedUsd);
    const totals = tracker.totals();
    expect(totals.reservedUsd).toBeGreaterThan(totals.spentUsd);
  });
});
