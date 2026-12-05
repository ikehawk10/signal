/**
 * Exp B research-failure visibility — mocked search, no paid network.
 * Exercises CLI configuration path + Lab readiness/synthesis gates.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BudgetEnvelopeSchema,
  ResearchProviderHealthSchema,
  ResearchResultSchema,
  buildSyntheticLabCorpusDump,
  type ResearchProvider,
  type ResearchQuery,
} from "@signal/domain";
import {
  BriefingLabStageError,
  runBriefingLab,
} from "./briefing-lab.js";
import { runBriefingLabCli } from "./cli-briefing-lab.js";
import {
  armLabLiveResearchProvider,
  inspectLabPaidSearchConfig,
} from "./briefing-lab-research.js";
import { resetCostLedgerForTests } from "./provider.js";
import {
  MemoryCostLedgerStore,
  ResearchOrchestrator,
  getResearchConfig,
} from "./research/index.js";

class MockPaidProvider implements ResearchProvider {
  readonly id = "tavily" as const;
  searchCalls = 0;
  healthCalls = 0;
  constructor(
    private readonly opts: {
      costPerSearch?: number;
      empty?: boolean;
      unhealthy?: boolean;
    } = {},
  ) {}
  async health() {
    this.healthCalls += 1;
    return ResearchProviderHealthSchema.parse({
      provider: this.id,
      ok: !this.opts.unhealthy,
      error: this.opts.unhealthy ? "mock unhealthy" : undefined,
      checkedAt: new Date().toISOString(),
    });
  }
  async search(query: ResearchQuery) {
    this.searchCalls += 1;
    if (this.opts.empty) {
      return {
        results: [],
        costUsd: this.opts.costPerSearch ?? 0.01,
        warnings: ["mock_empty"],
        attempts: 1,
        billingHint: "confirmed" as const,
      };
    }
    const retrievedAt = new Date().toISOString();
    return {
      results: [
        ResearchResultSchema.parse({
          id: `mock_${this.searchCalls}`,
          queryId: query.id,
          url: `https://www.reuters.com/mock-${this.searchCalls}`,
          title: "Mock research hit dated 2026-03-15",
          snippet:
            "Authorities confirmed the core timeline in mock research on 15 March 2026.",
          retrievedAt,
          provider: this.id,
          contentFingerprint: `fp_${this.searchCalls}`,
        }),
      ],
      costUsd: this.opts.costPerSearch ?? 0.01,
      warnings: [],
      attempts: 1,
      billingHint: "confirmed" as const,
    };
  }
}

function withPaidSearchEnv(fn: () => Promise<void>) {
  const keys = [
    "SIGNAL_SEARCH_ENABLED",
    "SIGNAL_ALLOW_PAID_SEARCH",
    "SIGNAL_ALLOW_PAID_SEARCH_NETWORK",
    "SIGNAL_RESEARCH_PROVIDER",
    "SIGNAL_SEARCH_LIMIT_USD",
    "SIGNAL_EDITION_RESEARCH_LIMIT_USD",
    "SIGNAL_RESEARCH_MAX_RETRIES",
    "TAVILY_API_KEY",
    "SIGNAL_LAB_SKIP_PRODUCTION_LEDGER",
    "SIGNAL_DATA_DIR",
    "SIGNAL_LLM_USAGE_PATH",
    "SIGNAL_LLM_CACHE_DIR",
  ] as const;
  const prev: Record<string, string | undefined> = {};
  for (const k of keys) prev[k] = process.env[k];
  process.env.SIGNAL_SEARCH_ENABLED = "true";
  process.env.SIGNAL_ALLOW_PAID_SEARCH = "true";
  process.env.SIGNAL_ALLOW_PAID_SEARCH_NETWORK = "true";
  process.env.SIGNAL_RESEARCH_PROVIDER = "tavily";
  process.env.SIGNAL_RESEARCH_MAX_RETRIES = "0";
  process.env.SIGNAL_SEARCH_LIMIT_USD = "1.85";
  process.env.SIGNAL_EDITION_RESEARCH_LIMIT_USD = "0.45";
  process.env.TAVILY_API_KEY = "tvly-test-key";
  process.env.SIGNAL_LAB_SKIP_PRODUCTION_LEDGER = "true";
  return fn().finally(() => {
    for (const k of keys) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Lab paid search config precedence", () => {
  it("defaults to fixture/off and reports key presence without exposing secrets", () => {
    const prevProvider = process.env.SIGNAL_RESEARCH_PROVIDER;
    const prevKey = process.env.TAVILY_API_KEY;
    delete process.env.SIGNAL_RESEARCH_PROVIDER;
    delete process.env.TAVILY_API_KEY;
    const cfg = getResearchConfig();
    const inspected = inspectLabPaidSearchConfig(cfg);
    expect(inspected.providerId).toBe("fixture");
    expect(inspected.liveProviderSelected).toBe(false);
    expect(inspected.hasTavilyKey).toBe(false);
    const armed = armLabLiveResearchProvider(cfg);
    expect(armed.armed).toBe(false);
    expect(armed.reason).toMatch(/fixture/i);
    if (prevProvider === undefined) delete process.env.SIGNAL_RESEARCH_PROVIDER;
    else process.env.SIGNAL_RESEARCH_PROVIDER = prevProvider;
    if (prevKey === undefined) delete process.env.TAVILY_API_KEY;
    else process.env.TAVILY_API_KEY = prevKey;
  });
});

describe("Lab research failure visibility", () => {
  it("refuses silent fixture fallback when --allow-paid-search is set", async () => {
    await withPaidSearchEnv(async () => {
      process.env.SIGNAL_RESEARCH_PROVIDER = "fixture";
      const dump = buildSyntheticLabCorpusDump({ clusterCount: 80 });
      await expect(
        runBriefingLab({
          dump,
          experiment: "fresh",
          forceHeuristic: true,
          allowPaidSearch: true,
          costLedger: new MemoryCostLedgerStore(),
          skipProductionLedgerReconcile: true,
        }),
      ).rejects.toBeInstanceOf(BriefingLabStageError);
    });
  });

  it("skips per-story synthesis when live search returns empty packets", async () => {
    await withPaidSearchEnv(async () => {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lab-empty-research-"));
      process.env.SIGNAL_DATA_DIR = tmp;
      process.env.SIGNAL_LLM_USAGE_PATH = path.join(tmp, "usage.json");
      process.env.SIGNAL_LLM_CACHE_DIR = path.join(tmp, "cache");
      resetCostLedgerForTests();

      const mock = new MockPaidProvider({ empty: true, costPerSearch: 0.01 });
      const dump = buildSyntheticLabCorpusDump({ clusterCount: 80 });
      // Ensure budget-skip cannot resurrect usable export packets.
      dump.evidencePackets = [];
      let threw: unknown;
      try {
        await runBriefingLab({
          dump,
          experiment: "fresh",
          forceHeuristic: true,
          allowPaidSearch: true,
          costLedger: new MemoryCostLedgerStore(),
          skipProductionLedgerReconcile: true,
          outDir: path.join(tmp, "out"),
          paidResearchFactory: ({ tracker, ledger }) => {
            const cfg = getResearchConfig();
            return new ResearchOrchestrator({
              provider: mock,
              budgetTracker: tracker,
              costLedger: ledger,
              config: {
                ...cfg,
                providerId: "tavily",
                searchEnabled: true,
                allowPaidSearchNetwork: true,
                searchLimitUsd: 1.85,
                maxRetries: 0,
                bounds: {
                  ...cfg.bounds,
                  queriesPerStory: 1,
                  researchIterations: 1,
                  providerSpendingUsd: 1.85,
                  editionResearchSpendingUsd: 0.45,
                },
              },
              editionMode: "live",
            });
          },
        });
      } catch (err) {
        threw = err;
      }
      expect(threw).toBeInstanceOf(BriefingLabStageError);
      expect((threw as BriefingLabStageError).stage).toBe("research");
      expect((threw as BriefingLabStageError).message).toMatch(
        /no usable evidence/i,
      );
      expect(mock.searchCalls).toBeGreaterThan(0);
      const failure = JSON.parse(
        fs.readFileSync(path.join(tmp, "out", "lab-failure.json"), "utf8"),
      );
      expect(failure.completionStatus).toBe("failed_research");
      expect(failure.researchSummary.synthesisSkipped).toBeGreaterThan(0);
      expect(
        fs.existsSync(path.join(tmp, "out", "checkpoints", "research")),
      ).toBe(true);
      fs.rmSync(tmp, { recursive: true, force: true });
    });
  });

  it("records live dispatch diagnostics and checkpoints when search returns docs", async () => {
    await withPaidSearchEnv(async () => {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lab-live-research-"));
      process.env.SIGNAL_DATA_DIR = tmp;
      process.env.SIGNAL_LLM_USAGE_PATH = path.join(tmp, "usage.json");
      process.env.SIGNAL_LLM_CACHE_DIR = path.join(tmp, "cache");
      resetCostLedgerForTests();

      const mock = new MockPaidProvider({ costPerSearch: 0.01 });
      const dump = buildSyntheticLabCorpusDump({ clusterCount: 80 });
      const outDir = path.join(tmp, "out");
      const result = await runBriefingLab({
        dump,
        experiment: "fresh",
        forceHeuristic: true,
        allowPaidSearch: true,
        costLedger: new MemoryCostLedgerStore(),
        skipProductionLedgerReconcile: true,
        outDir,
        paidResearchFactory: ({ tracker, ledger }) => {
          const cfg = getResearchConfig();
          const envelope = BudgetEnvelopeSchema.parse({
            ...cfg.envelope,
            searchEnabled: true,
            searchLimitUsd: 1.85,
          });
          return new ResearchOrchestrator({
            provider: mock,
            budgetTracker: tracker,
            costLedger: ledger,
            config: {
              ...cfg,
              providerId: "tavily",
              searchEnabled: true,
              allowPaidSearchNetwork: true,
              searchLimitUsd: 1.85,
              maxRetries: 0,
              envelope,
              bounds: {
                ...cfg.bounds,
                queriesPerStory: 1,
                researchIterations: 1,
                providerSpendingUsd: 1.85,
                editionResearchSpendingUsd: 0.45,
              },
            },
            editionMode: "live",
          });
        },
      });

      expect(result._meta.completionStatus).toBe("completed");
      expect(result._meta.researchSummary.liveDispatches).toBeGreaterThan(0);
      expect(result._meta.researchSummary.fixtureFallbacks).toBe(0);
      expect(result._meta.researchSummary.usableEvidenceStories).toBeGreaterThan(
        0,
      );
      expect(result._meta.costs.search.actualUsd).toBeGreaterThan(0);
      const storyId = result.slate.selected[0]!.id;
      expect(
        fs.existsSync(
          path.join(outDir, "checkpoints", "research", `${storyId}.json`),
        ),
      ).toBe(true);
      fs.rmSync(tmp, { recursive: true, force: true });
    });
  });
});

describe("Briefing Lab CLI configuration path (mocked fetch)", () => {
  it("fails closed via CLI when provider is fixture under --allow-paid-search", async () => {
    await withPaidSearchEnv(async () => {
      process.env.SIGNAL_RESEARCH_PROVIDER = "fixture";
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lab-cli-fixture-"));
      const dumpPath = path.join(tmp, "dump.json");
      const outDir = path.join(tmp, "out");
      fs.writeFileSync(
        dumpPath,
        JSON.stringify(buildSyntheticLabCorpusDump({ clusterCount: 60 })),
      );
      await expect(
        runBriefingLabCli([
          "node",
          "cli-briefing-lab.ts",
          "--in",
          dumpPath,
          "--out",
          outDir,
          "--experiment",
          "fresh",
          "--allow-paid-search",
          "--heuristic",
        ]),
      ).rejects.toBeInstanceOf(BriefingLabStageError);
      fs.rmSync(tmp, { recursive: true, force: true });
    });
  });

  it("runs fresh paid CLI path with mocked Tavily fetch end-to-end", async () => {
    await withPaidSearchEnv(async () => {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lab-cli-tavily-"));
      process.env.SIGNAL_DATA_DIR = tmp;
      process.env.SIGNAL_LLM_USAGE_PATH = path.join(tmp, "usage.json");
      process.env.SIGNAL_LLM_CACHE_DIR = path.join(tmp, "cache");
      process.env.SIGNAL_LAB_COMBINED_LIMIT_USD = "0";
      resetCostLedgerForTests();

      vi.stubGlobal(
        "fetch",
        vi.fn(async () => {
          return new Response(
            JSON.stringify({
              results: [
                {
                  url: "https://www.reuters.com/cli-mock",
                  title: "CLI mock hit 15 March 2026",
                  content:
                    "Authorities confirmed the timeline on 15 March 2026 in the CLI mock corpus.",
                  score: 0.9,
                  published_date: "2026-03-15",
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }),
      );

      const dumpPath = path.join(tmp, "dump.json");
      const outDir = path.join(tmp, "out");
      fs.writeFileSync(
        dumpPath,
        JSON.stringify(buildSyntheticLabCorpusDump({ clusterCount: 60 })),
      );

      await runBriefingLabCli([
        "node",
        "cli-briefing-lab.ts",
        "--in",
        dumpPath,
        "--out",
        outDir,
        "--experiment",
        "fresh",
        "--allow-paid-search",
        "--heuristic",
      ]);

      const result = JSON.parse(
        fs.readFileSync(path.join(outDir, "lab-result.json"), "utf8"),
      );
      expect(result._meta.experiment).toBe("fresh");
      expect(result._meta.completionStatus).toBe("completed");
      expect(result._meta.researchSummary.fixtureFallbacks).toBe(0);
      expect(result._meta.researchSummary.liveDispatches).toBeGreaterThan(0);
      expect(result._meta.researchReadiness?.ready).toBe(true);
      expect(fs.existsSync(path.join(outDir, "checkpoints"))).toBe(true);
      expect(globalThis.fetch).toHaveBeenCalled();
      fs.rmSync(tmp, { recursive: true, force: true });
    });
  });
});
