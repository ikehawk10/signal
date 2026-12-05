import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BudgetEnvelopeSchema,
  CostLedgerEntrySchema,
  ResearchProviderHealthSchema,
  ResearchResultSchema,
  buildSyntheticLabCorpusDump,
  type CostLedgerEntry,
  type ResearchProvider,
  type ResearchQuery,
} from "@signal/domain";
import {
  lockedSlateFromLabResult,
  parseLabPrefs,
} from "@signal/domain";
import {
  BRIEFING_LAB_PROMPT_VERSION,
  BriefingLabStageError,
  buildLabSlateRequest,
  buildLabSynthesizeRequest,
  openDurableLabSearchLedger,
  preflightBriefingLab,
  recoverLabAbCompare,
  runBriefingLab,
} from "./briefing-lab.js";
import {
  CombinedCeilingBudgetTracker,
  LabCombinedBudget,
  UnifiedCostLedgerStore,
  mergeCostLedgerEntriesById,
  reconcileSearchSpendReadings,
} from "./briefing-lab-budget.js";
import {
  LAB_SLATE_OPENAI_FORMAT,
  labFormatSchemaForProvider,
} from "./briefing-lab-json-schema.js";
import { completeJson, resetCostLedgerForTests } from "./provider.js";
import {
  MemoryCostLedgerStore,
  ResearchBudgetTracker,
  ResearchOrchestrator,
  computeSpentUsd,
  getResearchConfig,
  type CostLedgerStore,
} from "./research/index.js";
import { worstCaseSearchReserveUsd } from "./research/index.js";

class MockPaidProvider implements ResearchProvider {
  readonly id = "tavily" as const;
  searchCalls = 0;
  constructor(
    private readonly opts: { costPerSearch?: number } = {},
  ) {}
  async health() {
    return ResearchProviderHealthSchema.parse({
      provider: this.id,
      ok: true,
      checkedAt: new Date().toISOString(),
    });
  }
  async search(query: ResearchQuery) {
    this.searchCalls += 1;
    const retrievedAt = new Date().toISOString();
    return {
      results: [
        ResearchResultSchema.parse({
          id: `mock_${this.searchCalls}`,
          queryId: query.id,
          url: `https://www.reuters.com/mock-${this.searchCalls}`,
          title: "Mock research hit",
          snippet: "Authorities confirmed the core timeline in mock research.",
          retrievedAt,
          provider: this.id,
          contentFingerprint: `fp_${this.searchCalls}`,
        }),
      ],
      costUsd: this.opts.costPerSearch ?? 0.02,
      warnings: [],
      attempts: 1,
      billingHint: "confirmed" as const,
    };
  }
}

class ThrowingLedger implements CostLedgerStore {
  async list(): Promise<CostLedgerEntry[]> {
    throw new Error("simulated corrupt ledger");
  }
  async append(): Promise<void> {
    throw new Error("simulated corrupt ledger");
  }
  async updateEntry(): Promise<void> {
    throw new Error("simulated corrupt ledger");
  }
  async withLock<T>(fn: () => Promise<T>): Promise<T> {
    return fn();
  }
}

function withPaidSearchEnv(fn: () => Promise<void>) {
  const prev = {
    enabled: process.env.SIGNAL_SEARCH_ENABLED,
    allow: process.env.SIGNAL_ALLOW_PAID_SEARCH,
    network: process.env.SIGNAL_ALLOW_PAID_SEARCH_NETWORK,
    provider: process.env.SIGNAL_RESEARCH_PROVIDER,
    searchLimit: process.env.SIGNAL_SEARCH_LIMIT_USD,
    editionLimit: process.env.SIGNAL_EDITION_RESEARCH_LIMIT_USD,
    retries: process.env.SIGNAL_RESEARCH_MAX_RETRIES,
  };
  process.env.SIGNAL_SEARCH_ENABLED = "true";
  process.env.SIGNAL_ALLOW_PAID_SEARCH = "true";
  process.env.SIGNAL_ALLOW_PAID_SEARCH_NETWORK = "true";
  process.env.SIGNAL_RESEARCH_PROVIDER = "tavily";
  process.env.SIGNAL_RESEARCH_MAX_RETRIES = "0";
  return fn().finally(() => {
    for (const [k, v] of Object.entries({
      SIGNAL_SEARCH_ENABLED: prev.enabled,
      SIGNAL_ALLOW_PAID_SEARCH: prev.allow,
      SIGNAL_ALLOW_PAID_SEARCH_NETWORK: prev.network,
      SIGNAL_RESEARCH_PROVIDER: prev.provider,
      SIGNAL_SEARCH_LIMIT_USD: prev.searchLimit,
      SIGNAL_EDITION_RESEARCH_LIMIT_USD: prev.editionLimit,
      SIGNAL_RESEARCH_MAX_RETRIES: prev.retries,
    })) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
}

describe("Briefing Lab runner (unpaid)", () => {
  it("runs cached experiment end-to-end without paid calls", async () => {
    const dump = buildSyntheticLabCorpusDump({ clusterCount: 120 });
    const result = await runBriefingLab({
      dump,
      experiment: "cached",
      forceHeuristic: true,
      allowPaidInference: false,
      allowPaidSearch: false,
    });
    expect(result._meta.noPaidCalls).toBe(true);
    expect(result._meta.candidatePoolSize).toBeGreaterThanOrEqual(100);
    expect(result.publishedStories.length).toBeGreaterThanOrEqual(1);
    expect(result.publishedStories.length).toBeLessThanOrEqual(10);
    expect(
      result.publishedStories.every((s) => s.evidenceStatus === "verified"),
    ).toBe(true);
    expect(result._meta.stageMethods.slate.method).toBe("heuristic");
    expect(result._meta.costs.inference.actualUsd).toBe(0);
    expect(result._meta.costs.search.actualUsd).toBe(0);
    expect(result._meta.corpusProvenance.faithfulSameDayReplay).toBe(false);
    expect(result.markdown).toContain("**Facts**");
  });

  it("runs fresh experiment with fixture research (still unpaid)", async () => {
    const dump = buildSyntheticLabCorpusDump({ clusterCount: 110 });
    const result = await runBriefingLab({
      dump,
      experiment: "fresh",
      forceHeuristic: true,
      allowPaidInference: false,
      allowPaidSearch: false,
    });
    expect(result._meta.noPaidCalls).toBe(true);
    expect(result._meta.costs.search.actualUsd).toBe(0);
    expect(result._meta.costEstimateUsd.search).toBe(0);
    expect(result.compare.productionCount).toBe(8);
  });

  it("fails closed in founder-paid mode when inference is unauthorized", async () => {
    const dump = buildSyntheticLabCorpusDump({ clusterCount: 100 });
    await expect(
      runBriefingLab({
        dump,
        experiment: "cached",
        forceHeuristic: false,
        allowPaidInference: true,
        allowPaidSearch: false,
      }),
    ).rejects.toBeInstanceOf(BriefingLabStageError);
  });

  it("replays a locked Exp A slate on fresh research and writes A/B compare", async () => {
    const dump = buildSyntheticLabCorpusDump({ clusterCount: 120 });
    const baseline = await runBriefingLab({
      dump,
      experiment: "cached",
      forceHeuristic: true,
      allowPaidInference: false,
      allowPaidSearch: false,
    });
    expect(baseline.slate.selected.length).toBeGreaterThanOrEqual(5);

    const treatment = await runBriefingLab({
      dump,
      experiment: "fresh",
      forceHeuristic: true,
      allowPaidInference: false,
      allowPaidSearch: false,
      lockedSlate: baseline.slate,
      compareWith: baseline,
    });
    expect(treatment._meta.stageMethods.slate.method).toBe("skipped");
    expect(treatment.slate.selected.map((s) => s.id)).toEqual(
      baseline.slate.selected.map((s) => s.id),
    );
    expect(
      treatment.evaluations.structural.some((n) =>
        n.startsWith("SLATE_LOCKED_REPLAY"),
      ),
    ).toBe(true);
    expect(treatment.experimentCompare).toBeTruthy();
    expect(treatment.experimentCompare!.sharedStoryIds.length).toBeGreaterThan(0);
    expect(treatment.markdown).toContain("Experiment A vs B");
    expect(treatment.markdown).toMatch(/\*\*Sources\*\*/);
  });
});

describe("Briefing Lab slate LLM contracts", () => {
  let tmp: string | undefined;
  const prevEnv: Record<string, string | undefined> = {};

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    if (tmp) {
      fs.rmSync(tmp, { recursive: true, force: true });
      tmp = undefined;
    }
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    resetCostLedgerForTests();
  });

  function stashEnv(keys: string[]) {
    for (const k of keys) prevEnv[k] = process.env[k];
  }

  it("refuses OpenAI completeJson without formatSchema (root-cause regression)", async () => {
    stashEnv([
      "SIGNAL_DATA_DIR",
      "SIGNAL_LLM_CACHE_DIR",
      "SIGNAL_LLM_USAGE_PATH",
      "SIGNAL_LLM_PROVIDER",
      "OPENAI_API_KEY",
      "SIGNAL_ALLOW_HEURISTIC_FALLBACK",
      "SIGNAL_LLM_SPENDING_LIMIT_USD",
    ]);
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "signal-lab-schema-"));
    process.env.SIGNAL_DATA_DIR = tmp;
    process.env.SIGNAL_LLM_CACHE_DIR = path.join(tmp, "cache");
    process.env.SIGNAL_LLM_USAGE_PATH = path.join(tmp, "usage.json");
    process.env.SIGNAL_LLM_PROVIDER = "openai";
    process.env.OPENAI_API_KEY = "sk-test";
    process.env.SIGNAL_ALLOW_HEURISTIC_FALLBACK = "false";
    process.env.SIGNAL_LLM_SPENDING_LIMIT_USD = "10";
    resetCostLedgerForTests();

    const result = await completeJson({
      system: "sys",
      user: "user",
      operation: "briefing_lab_slate",
      promptVersion: BRIEFING_LAB_PROMPT_VERSION,
      // intentionally omit formatSchema — paid OpenAI must refuse
      numPredict: 4096,
      schemaName: "signal_briefing_lab_slate",
    });
    expect(result.content).toBeNull();
    expect(result.failureClass).toBe("validation");
    expect(result.error).toMatch(/formatSchema/i);
  });

  it("wires strict slate formatSchema and surfaces truncated slate failures with cost artifact", async () => {
    stashEnv([
      "SIGNAL_DATA_DIR",
      "SIGNAL_LLM_CACHE_DIR",
      "SIGNAL_LLM_USAGE_PATH",
      "SIGNAL_LLM_PROVIDER",
      "OPENAI_API_KEY",
      "SIGNAL_ALLOW_HEURISTIC_FALLBACK",
      "SIGNAL_LLM_SPENDING_LIMIT_USD",
    ]);
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "signal-lab-slate-"));
    process.env.SIGNAL_DATA_DIR = tmp;
    process.env.SIGNAL_LLM_CACHE_DIR = path.join(tmp, "cache");
    process.env.SIGNAL_LLM_USAGE_PATH = path.join(tmp, "usage.json");
    process.env.SIGNAL_LLM_PROVIDER = "openai";
    process.env.OPENAI_API_KEY = "sk-test";
    process.env.SIGNAL_ALLOW_HEURISTIC_FALLBACK = "false";
    process.env.SIGNAL_LLM_SPENDING_LIMIT_USD = "10";
    resetCostLedgerForTests();

    const src = fs.readFileSync(
      path.join(path.dirname(fileURLToPath(import.meta.url)), "briefing-lab.ts"),
      "utf8",
    );
    expect(src).toMatch(/formatSchema:\s*labFormatSchemaForProvider\(cfg\.provider,\s*"slate"\)/);
    expect(src).toMatch(/formatSchema:\s*labFormatSchemaForProvider\(cfg\.provider,\s*"story"\)/);
    expect(src).toMatch(/formatSchema:\s*labFormatSchemaForProvider\(cfg\.provider,\s*"review"\)/);
    expect(labFormatSchemaForProvider("openai", "slate")).toEqual(LAB_SLATE_OPENAI_FORMAT);
    expect(LAB_SLATE_OPENAI_FORMAT.required).toEqual(
      expect.arrayContaining(["selected", "deferred", "groups", "omissionsNote"]),
    );

    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          status: "incomplete",
          incomplete_details: { reason: "max_output_tokens" },
          output_text: '{"selected":[{"id":"c1"',
          usage: {
            input_tokens: 12_000,
            output_tokens: 4096,
            total_tokens: 16_096,
            input_tokens_details: { cached_tokens: 0 },
            output_tokens_details: { reasoning_tokens: 0 },
          },
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const outDir = path.join(tmp, "lab-out");
    const dump = buildSyntheticLabCorpusDump({ clusterCount: 100 });
    let caught: unknown;
    try {
      await runBriefingLab({
        dump,
        experiment: "cached",
        forceHeuristic: false,
        allowPaidInference: true,
        allowPaidSearch: false,
        outDir,
      });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(BriefingLabStageError);
    const stageErr = caught as BriefingLabStageError;
    expect(stageErr.stage).toBe("slate");
    expect(stageErr.message).toMatch(/truncated|max_output_tokens|providerError/i);
    expect(stageErr.diagnostics?.kind).toBe("truncated");
    expect(stageErr.diagnostics?.failureClass).toBe("truncated");
    expect(stageErr.failureArtifactPath).toBeTruthy();
    const artifact = JSON.parse(
      fs.readFileSync(stageErr.failureArtifactPath!, "utf8"),
    ) as {
      stage: string;
      costs: { inference: { calls: number; outputTokens: number; actualUsd: number } };
      diagnostics: { kind: string };
    };
    expect(artifact.stage).toBe("slate");
    expect(artifact.diagnostics.kind).toBe("truncated");
    expect(artifact.costs.inference.calls).toBeGreaterThanOrEqual(1);
    expect(artifact.costs.inference.outputTokens).toBeGreaterThanOrEqual(4096);
    expect(artifact.costs.inference.actualUsd).toBeGreaterThan(0);

    const firstCall = fetchMock.mock.calls[0] as
      | [unknown, RequestInit | undefined]
      | undefined;
    const body = JSON.parse(String(firstCall?.[1]?.body ?? "{}")) as {
      max_output_tokens?: number;
      text?: {
        format?: {
          schema?: { properties?: { deferred?: { maxItems?: number } } };
        };
      };
    };
    expect(body.max_output_tokens).toBe(4096);
    expect(body.text?.format?.schema?.properties?.deferred?.maxItems).toBe(12);
  });
});

describe("Briefing Lab combined budget + ledger reconcile", () => {
  it("reconciles file + production search histories and fails closed on divergence", () => {
    const ok = reconcileSearchSpendReadings({
      readings: [
        { source: "file", spentUsd: 1 },
        { source: "production:drizzle_cost_stage_ledger", spentUsd: 1 },
      ],
      requireSources: ["file", "production:drizzle_cost_stage_ledger"],
    });
    expect(ok.historicalSpentUsd).toBe(1);

    expect(() =>
      reconcileSearchSpendReadings({
        readings: [
          { source: "file", spentUsd: 0.2 },
          { source: "production:drizzle_cost_stage_ledger", spentUsd: 1 },
        ],
        requireSources: ["file", "production:drizzle_cost_stage_ledger"],
      }),
    ).toThrow(BriefingLabStageError);

    const accepted = reconcileSearchSpendReadings({
      readings: [
        { source: "file", spentUsd: 0.2 },
        { source: "production:drizzle_cost_stage_ledger", spentUsd: 1 },
      ],
      acceptMaxOnDivergence: true,
    });
    expect(accepted.historicalSpentUsd).toBe(1);
  });

  it("fails closed on partial-run combined ceiling exhaustion before paid search", async () => {
    await withPaidSearchEnv(async () => {
      process.env.SIGNAL_SEARCH_LIMIT_USD = "1";
      process.env.SIGNAL_EDITION_RESEARCH_LIMIT_USD = "0.45";
      process.env.SIGNAL_DATA_DIR = fs.mkdtempSync(
        path.join(os.tmpdir(), "signal-lab-combined-"),
      );
      process.env.SIGNAL_LLM_USAGE_PATH = path.join(
        process.env.SIGNAL_DATA_DIR,
        "usage.json",
      );
      process.env.SIGNAL_LLM_CACHE_DIR = path.join(
        process.env.SIGNAL_DATA_DIR,
        "cache",
      );
      resetCostLedgerForTests();

      const dump = buildSyntheticLabCorpusDump({ clusterCount: 120 });
      const mock = new MockPaidProvider({ costPerSearch: 0.01 });
      const ledger = new MemoryCostLedgerStore();
      const result = await runBriefingLab({
        dump,
        experiment: "fresh",
        forceHeuristic: true,
        allowPaidInference: false,
        allowPaidSearch: true,
        costLedger: ledger,
        skipProductionLedgerReconcile: true,
        // Enough for health ($0.01) + one search ($0.01) on the first story,
        // then fail-closed for the rest of the slate.
        combinedLimitUsd: 0.025,
        paidResearchFactory: ({ tracker, ledger: shared }) => {
          const cfg = getResearchConfig();
          return new ResearchOrchestrator({
            provider: mock,
            budgetTracker: tracker,
            costLedger: shared,
            config: {
              ...cfg,
              providerId: "tavily",
              searchEnabled: true,
              allowPaidSearchNetwork: true,
              searchLimitUsd: 1,
              maxRetries: 0,
              bounds: {
                ...cfg.bounds,
                queriesPerStory: 1,
                researchIterations: 1,
                providerSpendingUsd: 1,
                editionResearchSpendingUsd: 0.45,
              },
            },
            editionMode: "live",
          });
        },
      });

      expect(
        result.evaluations.structural.some((n) =>
          n.includes("research_skipped_combined_limit"),
        ),
      ).toBe(true);
      expect(result._meta.costs.search.skippedDueToBudget).toBeGreaterThanOrEqual(
        1,
      );
      // Partial run: at least one paid search before exhaustion, then stop.
      expect(mock.searchCalls).toBeGreaterThanOrEqual(1);
      expect(mock.searchCalls).toBeLessThan(result.slate.selected.length);
      expect(result._meta.costs.totalActualUsd).toBeLessThanOrEqual(0.025 + 1e-9);
    });
  });

  it("LabCombinedBudget reserves and fails closed when remaining is insufficient", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "signal-lab-budget-"));
    process.env.SIGNAL_DATA_DIR = tmp;
    process.env.SIGNAL_LLM_USAGE_PATH = path.join(tmp, "usage.json");
    process.env.SIGNAL_LLM_CACHE_DIR = path.join(tmp, "cache");
    resetCostLedgerForTests();
    const budget = new LabCombinedBudget(0.05);
    const reserve = worstCaseSearchReserveUsd("tavily", 0);
    expect(reserve).toBeGreaterThan(0);
    budget.reserve(Math.min(reserve, 0.04), "search:first");
    budget.release(Math.min(reserve, 0.04));
    budget.recordSearchSpend(0.04);
    expect(() => budget.reserve(0.04, "search:second")).toThrow(
      BriefingLabStageError,
    );
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("CombinedCeilingBudgetTracker gates every search reserve and reconciles settle", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "signal-lab-ceil-"));
    process.env.SIGNAL_DATA_DIR = tmp;
    process.env.SIGNAL_LLM_USAGE_PATH = path.join(tmp, "usage.json");
    process.env.SIGNAL_LLM_CACHE_DIR = path.join(tmp, "cache");
    resetCostLedgerForTests();
    const combined = new LabCombinedBudget(0.015);
    const ledger = new MemoryCostLedgerStore();
    const tracker = new CombinedCeilingBudgetTracker(
      BudgetEnvelopeSchema.parse({ searchEnabled: true, searchLimitUsd: 1 }),
      ledger,
      combined,
    );
    const first = await tracker.reserve({
      stage: "search",
      estimatedUsd: 0.01,
      provider: "tavily",
      notes: "search:one",
    });
    expect(first.ok).toBe(true);
    if (first.ok && first.reservation) {
      await tracker.settle({
        reservation: first.reservation,
        outcome: "confirmed",
        actualUsd: 0.01,
      });
    }
    expect(combined.searchActualUsd()).toBeCloseTo(0.01, 5);
    const second = await tracker.reserve({
      stage: "search",
      estimatedUsd: 0.01,
      provider: "tavily",
      notes: "search:two",
    });
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.code).toBe("budget");
    fs.rmSync(tmp, { recursive: true, force: true });
  });
});

describe("Briefing Lab paid search budget", () => {
  it("shares one durable ledger across stories and skips after edition cap", async () => {
    await withPaidSearchEnv(async () => {
      process.env.SIGNAL_SEARCH_LIMIT_USD = "0.05";
      process.env.SIGNAL_EDITION_RESEARCH_LIMIT_USD = "0.025";

      const dump = buildSyntheticLabCorpusDump({ clusterCount: 120 });
      const mock = new MockPaidProvider({ costPerSearch: 0.01 });
      const ledger = new MemoryCostLedgerStore();
      const result = await runBriefingLab({
        dump,
        experiment: "fresh",
        forceHeuristic: true,
        allowPaidInference: false,
        allowPaidSearch: true,
        costLedger: ledger,
        paidResearchFactory: ({ tracker, ledger: shared }) => {
          const cfg = getResearchConfig();
          const envelope = BudgetEnvelopeSchema.parse({
            ...cfg.envelope,
            searchEnabled: true,
            searchLimitUsd: 0.05,
          });
          return new ResearchOrchestrator({
            provider: mock,
            budgetTracker: tracker,
            costLedger: shared,
            config: {
              ...cfg,
              providerId: "tavily",
              searchEnabled: true,
              allowPaidSearchNetwork: true,
              searchLimitUsd: 0.05,
              maxRetries: 0,
              envelope,
              bounds: {
                ...cfg.bounds,
                queriesPerStory: 1,
                researchIterations: 1,
                providerSpendingUsd: 0.05,
                editionResearchSpendingUsd: 0.025,
              },
            },
            editionMode: "live",
          });
        },
      });

      expect(result._meta.costs.search.authorized).toBe(true);
      expect(result._meta.costs.search.editionCapUsd).toBe(0.025);
      expect(result._meta.costs.search.historicalSpentUsd).toBe(0);
      expect(result._meta.costs.search.skippedDueToBudget).toBeGreaterThanOrEqual(
        1,
      );
      expect(
        result.evaluations.structural.some((n) =>
          n.startsWith("research_skipped_budget:"),
        ),
      ).toBe(true);
      expect(result._meta.costs.search.ledgerSpentUsd).toBeLessThanOrEqual(
        0.05 + 1e-9,
      );
      expect(mock.searchCalls).toBeGreaterThanOrEqual(1);
      // Actual spend is preserved (not clamped away); overage recorded if any.
      if (result._meta.costs.search.actualUsd > 0.025 + 1e-9) {
        expect(result._meta.costs.search.editionOverageUsd).toBeGreaterThan(0);
        expect(result._meta.costs.search.budgetViolations.length).toBeGreaterThan(
          0,
        );
      }
    });
  });

  it("does not dispatch paid search when historical cumulative spend is exhausted", async () => {
    await withPaidSearchEnv(async () => {
      process.env.SIGNAL_SEARCH_LIMIT_USD = "1";
      process.env.SIGNAL_EDITION_RESEARCH_LIMIT_USD = "0.35";

      const historical = [
        CostLedgerEntrySchema.parse({
          id: "hist_search_exhausted",
          stage: "search",
          provider: "tavily",
          estimatedUsd: 1,
          actualUsd: 1,
          billingStatus: "confirmed",
          unitKind: "usd_direct",
          units: 1,
          createdAt: "2026-12-01T00:00:00.000Z",
          notes: "prior founder experiment spend",
        }),
      ];
      const ledger = new MemoryCostLedgerStore(historical);
      const mock = new MockPaidProvider({ costPerSearch: 0.01 });
      const dump = buildSyntheticLabCorpusDump({ clusterCount: 100 });

      const result = await runBriefingLab({
        dump,
        experiment: "fresh",
        forceHeuristic: true,
        allowPaidInference: false,
        allowPaidSearch: true,
        costLedger: ledger,
        paidResearchFactory: ({ tracker, ledger: shared }) => {
          // Factory should not be reached when cumulative is exhausted —
          // if it is, still wire mock so we can detect dispatches.
          const cfg = getResearchConfig();
          return new ResearchOrchestrator({
            provider: mock,
            budgetTracker: tracker,
            costLedger: shared,
            config: {
              ...cfg,
              providerId: "tavily",
              searchEnabled: true,
              allowPaidSearchNetwork: true,
              searchLimitUsd: 1,
              maxRetries: 0,
            },
            editionMode: "live",
          });
        },
      });

      expect(result._meta.costs.search.historicalSpentUsd).toBe(1);
      expect(result._meta.costs.search.cumulativeLimitUsd).toBe(1);
      expect(result._meta.costs.search.actualUsd).toBe(0);
      expect(result._meta.costs.search.skippedDueToBudget).toBeGreaterThanOrEqual(
        1,
      );
      expect(mock.searchCalls).toBe(0);
      expect(
        result.evaluations.structural.some((n) =>
          n.includes("CUMULATIVE_SEARCH_EXHAUSTED"),
        ),
      ).toBe(true);
      // Durable history preserved — no wipe.
      expect(computeSpentUsd(await ledger.list(), "search")).toBe(1);
    });
  });

  it("fails closed when historical search ledger cannot be read", async () => {
    await withPaidSearchEnv(async () => {
      process.env.SIGNAL_SEARCH_LIMIT_USD = "1";
      process.env.SIGNAL_EDITION_RESEARCH_LIMIT_USD = "0.35";
      const dump = buildSyntheticLabCorpusDump({ clusterCount: 100 });
      await expect(
        runBriefingLab({
          dump,
          experiment: "fresh",
          forceHeuristic: true,
          allowPaidInference: false,
          allowPaidSearch: true,
          costLedger: new ThrowingLedger(),
        }),
      ).rejects.toBeInstanceOf(BriefingLabStageError);

      await expect(
        openDurableLabSearchLedger({ ledger: new ThrowingLedger() }),
      ).rejects.toBeInstanceOf(BriefingLabStageError);
    });
  });

  it("uses one tracker/ledger instance across multi-story paid research", async () => {
    const ledger = new MemoryCostLedgerStore();
    const envelope = BudgetEnvelopeSchema.parse({
      searchEnabled: true,
      searchLimitUsd: 1,
      inferenceLimitUsd: 10,
    });
    const tracker = new ResearchBudgetTracker(envelope, ledger);
    const mock = new MockPaidProvider({ costPerSearch: 0.01 });
    const cfg = getResearchConfig({
      providerId: "tavily",
      searchEnabled: true,
      allowPaidSearchNetwork: true,
      searchLimitUsd: 1,
      maxRetries: 0,
      envelope,
    });
    const orch = new ResearchOrchestrator({
      provider: mock,
      budgetTracker: tracker,
      costLedger: ledger,
      config: cfg,
      editionMode: "live",
    });

    await orch.researchEvent({
      eventId: "evt_a",
      title: "Event A",
      summary: "summary a",
      topics: ["business"],
    });
    await orch.researchEvent({
      eventId: "evt_b",
      title: "Event B",
      summary: "summary b",
      topics: ["business"],
    });
    const spent = computeSpentUsd(await ledger.list(), "search");
    expect(spent).toBeGreaterThan(0);
    expect(mock.searchCalls).toBeGreaterThanOrEqual(1);
  });
});

function searchEntry(
  id: string,
  actualUsd: number,
  createdAt = "2026-03-01T00:00:00.000Z",
): CostLedgerEntry {
  return CostLedgerEntrySchema.parse({
    id,
    stage: "search",
    provider: "tavily",
    estimatedUsd: actualUsd,
    actualUsd,
    billingStatus: "confirmed",
    unitKind: "usd_direct",
    units: 1,
    createdAt,
  });
}

describe("Briefing Lab unified search ledger", () => {
  it("merges unique file rows into production without double-counting shared ids", async () => {
    const shared = searchEntry("cost_shared", 0.4);
    const dbOnly = searchEntry("cost_db_only", 0.3, "2026-03-02T00:00:00.000Z");
    const fileOnly = searchEntry(
      "cost_file_only",
      0.25,
      "2026-03-03T00:00:00.000Z",
    );
    const production = new MemoryCostLedgerStore([shared, dbOnly]);
    const file = new MemoryCostLedgerStore([
      { ...shared, actualUsd: 0.4 },
      fileOnly,
    ]);

    const merged = mergeCostLedgerEntriesById(
      await production.list(),
      await file.list(),
    );
    expect(merged.sharedIds).toEqual(["cost_shared"]);
    expect(merged.secondaryOnly.map((e) => e.id)).toEqual(["cost_file_only"]);
    expect(computeSpentUsd(merged.merged, "search")).toBeCloseTo(0.95, 5);

    const opened = await openDurableLabSearchLedger({
      ledger: file,
      productionSearchLedger: production,
    });
    expect(opened.source).toContain("unified");
    expect(opened.historicalSpentUsd).toBeCloseTo(0.95, 5);
    // Unique file row imported into authoritative production store.
    expect((await production.list()).some((e) => e.id === "cost_file_only")).toBe(
      true,
    );
    // Shared id still counted once.
    expect(
      (await production.list()).filter((e) => e.id === "cost_shared"),
    ).toHaveLength(1);

    // Every reservation must see full historical spend via unified list().
    const unified = opened.ledger as UnifiedCostLedgerStore;
    expect(computeSpentUsd(await unified.list(), "search")).toBeCloseTo(0.95, 5);
  });

  it("inference reserves use full payload + schema, not abbreviated stubs", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "signal-lab-reserve-"));
    process.env.SIGNAL_DATA_DIR = tmp;
    process.env.SIGNAL_LLM_USAGE_PATH = path.join(tmp, "usage.json");
    process.env.SIGNAL_LLM_CACHE_DIR = path.join(tmp, "cache");
    resetCostLedgerForTests();
    const budget = new LabCombinedBudget(0);
    const dump = buildSyntheticLabCorpusDump({ clusterCount: 40 });
    const result = await runBriefingLab({
      dump,
      experiment: "cached",
      forceHeuristic: true,
      allowPaidInference: false,
      allowPaidSearch: false,
    });
    const cards = result.slate.selected.map((s) => ({
      id: s.id,
      title: s.id,
      topics: [] as string[],
      publishers: [] as string[],
      sourceCount: 1,
      globalImportance: 0.5,
      discoveryScore: 0.3,
      snippet: "snippet ".repeat(40),
      previouslyReported: false,
      materialUpdate: false,
      inProductionBriefing: false,
      stratum: "production_anchor" as const,
    }));
    const prefs = parseLabPrefs(dump);
    const slateReq = buildLabSlateRequest(cards, prefs);
    const abbreviated = budget.estimateInferenceReserve({
      system: "briefing_lab_slate",
      user: cards.map((c) => c.id + c.title).join("|"),
      numPredict: slateReq.numPredict,
    });
    const full = budget.estimateInferenceReserve({
      system: slateReq.system,
      user: slateReq.user,
      formatSchema: slateReq.formatSchema,
      numPredict: slateReq.numPredict,
    });
    expect(full).toBeGreaterThan(abbreviated);

    const story = result.publishedStories[0]!;
    const synthReq = buildLabSynthesizeRequest({
      card: cards[0]!,
      slateItem: result.slate.selected[0]!,
      packet: null,
    });
    const synthAbbrev = budget.estimateInferenceReserve({
      system: "briefing_lab_synthesize",
      user: `${story.headline}${story.facts}`.repeat(2),
      numPredict: 2048,
    });
    const synthFull = budget.estimateInferenceReserve({
      system: synthReq.system,
      user: synthReq.user,
      formatSchema: synthReq.formatSchema,
      numPredict: synthReq.numPredict,
    });
    expect(synthFull).toBeGreaterThan(synthAbbrev);
    expect(JSON.stringify(synthReq.formatSchema).length).toBeGreaterThan(100);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("preflight reports history and projected Exp B costs without paid calls", async () => {
    const historical = [
      searchEntry("hist_1", 0.6),
      searchEntry("hist_2", 0.4, "2026-03-02T00:00:00.000Z"),
    ];
    const production = new MemoryCostLedgerStore(historical);
    const file = new MemoryCostLedgerStore([historical[0]!]);
    const dump = buildSyntheticLabCorpusDump({ clusterCount: 80 });
    const prior = await runBriefingLab({
      dump,
      experiment: "cached",
      forceHeuristic: true,
      allowPaidInference: false,
      allowPaidSearch: false,
    });
    const locked = lockedSlateFromLabResult(prior);

    process.env.SIGNAL_SEARCH_LIMIT_USD = "1";
    process.env.SIGNAL_LAB_COMBINED_LIMIT_USD = "0.75";
    const report = await preflightBriefingLab({
      dump,
      lockedSlate: locked,
      combinedLimitUsd: 0.75,
      costLedger: file,
      productionSearchLedger: production,
    });

    expect(report.readOnly).toBe(true);
    expect(report.paidCallsExecuted).toBe(false);
    expect(report.lockedSlate).toBe(true);
    expect(report.historicalSearchSpentUsd).toBeCloseTo(1, 5);
    expect(report.cumulativeSearchRemainingUsd).toBeCloseTo(0, 5);
    expect(report.canDispatchPaidSearch).toBe(false);
    expect(report.projected.inferenceWorstCaseUsd).toBeGreaterThan(0);
    expect(report.projected.stages.some((s) => s.stage === "edition_review")).toBe(
      true,
    );
    expect(
      report.projected.stages.some((s) => s.stage.startsWith("synthesis:")),
    ).toBe(true);
    expect(report.projected.stages.some((s) => s.stage === "slate")).toBe(false);
    expect(report.notes.some((n) => n.includes("no_paid_calls"))).toBe(true);
  });

  it("preflight leaves production and file ledgers byte-identical (including unique file rows)", async () => {
    const shared = searchEntry("pre_shared", 0.35);
    const dbOnly = searchEntry("pre_db_only", 0.2, "2026-03-02T00:00:00.000Z");
    const fileOnly = searchEntry(
      "pre_file_only",
      0.15,
      "2026-03-03T00:00:00.000Z",
    );
    const production = new MemoryCostLedgerStore([shared, dbOnly]);
    const file = new MemoryCostLedgerStore([shared, fileOnly]);

    const snapshot = async (store: CostLedgerStore) =>
      JSON.stringify(await store.list());

    const beforeProd = await snapshot(production);
    const beforeFile = await snapshot(file);

    const dump = buildSyntheticLabCorpusDump({ clusterCount: 60 });
    const prior = await runBriefingLab({
      dump,
      experiment: "cached",
      forceHeuristic: true,
      allowPaidInference: false,
      allowPaidSearch: false,
    });

    process.env.SIGNAL_SEARCH_LIMIT_USD = "1";
    const report = await preflightBriefingLab({
      dump,
      lockedSlate: lockedSlateFromLabResult(prior),
      combinedLimitUsd: 0.75,
      costLedger: file,
      productionSearchLedger: production,
    });

    // Union includes unique file spend without persisting it.
    expect(report.historicalSearchSpentUsd).toBeCloseTo(0.7, 5);
    expect(report.ledgerSource).toContain("read_only");
    expect(
      report.reconcileNotes.some((n) => n.includes("read_only")),
    ).toBe(true);

    expect(await snapshot(production)).toBe(beforeProd);
    expect(await snapshot(file)).toBe(beforeFile);
    // Unique file row must still be absent from production after preflight.
    expect(
      (await production.list()).some((e) => e.id === "pre_file_only"),
    ).toBe(false);

    // Paid open path still imports (contrast).
    const paidOpen = await openDurableLabSearchLedger({
      ledger: file,
      productionSearchLedger: production,
      readOnly: false,
    });
    expect(paidOpen.historicalSpentUsd).toBeCloseTo(0.7, 5);
    expect(
      (await production.list()).some((e) => e.id === "pre_file_only"),
    ).toBe(true);
  });
});

describe("Briefing Lab A/B recovery + artifact persistence", () => {
  it("persists lab-result before A/B compare and recovers from legacy baseline", async () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "signal-lab-persist-"));
    const dump = buildSyntheticLabCorpusDump({ clusterCount: 80 });
    const treatment = await runBriefingLab({
      dump,
      experiment: "cached",
      forceHeuristic: true,
      allowPaidInference: false,
      allowPaidSearch: false,
      outDir,
    });

    const resultPath = path.join(outDir, "lab-result.json");
    expect(fs.existsSync(resultPath)).toBe(true);

    // Strip fields to simulate Exp A on disk.
    const legacyBaseline = JSON.parse(JSON.stringify(treatment)) as Record<
      string,
      unknown
    >;
    legacyBaseline._meta = {
      ...(legacyBaseline._meta as object),
      experiment: "cached",
      costEstimateUsd: { inference: 0.128, search: 0, total: 0.128 },
    };
    delete (legacyBaseline._meta as Record<string, unknown>).costs;
    delete (legacyBaseline._meta as Record<string, unknown>).corpusProvenance;
    delete (legacyBaseline._meta as Record<string, unknown>).stageMethods;
    for (const key of ["stories", "publishedStories"] as const) {
      legacyBaseline[key] = (
        legacyBaseline[key] as Array<Record<string, unknown>>
      ).map((s) => {
        const row = { ...s };
        delete row.citations;
        delete row.factualClaims;
        return row;
      });
    }

    // Broken compareWith must not discard the already-persisted briefing.
    const brokenOut = fs.mkdtempSync(path.join(os.tmpdir(), "signal-lab-broken-"));
    const withBrokenCompare = await runBriefingLab({
      dump,
      experiment: "fresh",
      forceHeuristic: true,
      allowPaidInference: false,
      allowPaidSearch: false,
      outDir: brokenOut,
      compareWith: { publishedStories: "not-an-array", _meta: {} } as never,
    });
    expect(fs.existsSync(path.join(brokenOut, "lab-result.json"))).toBe(true);
    expect(
      withBrokenCompare.evaluations.structural.some((n) =>
        n.includes("experiment_compare_failed"),
      ),
    ).toBe(true);
    expect(fs.existsSync(path.join(brokenOut, "lab-failure.json"))).toBe(true);

    // Legacy Exp A (no citations) compares cleanly via recovery (no paid calls).
    const recovered = recoverLabAbCompare({
      treatment,
      baseline: legacyBaseline,
      outDir,
    });
    expect(recovered.experimentCompare.sharedStoryIds.length).toBeGreaterThan(0);
    expect(fs.existsSync(path.join(outDir, "ab-compare.json"))).toBe(true);

    // Normalized compare during a normal run also works.
    const ok = await runBriefingLab({
      dump,
      experiment: "fresh",
      forceHeuristic: true,
      allowPaidInference: false,
      allowPaidSearch: false,
      outDir: fs.mkdtempSync(path.join(os.tmpdir(), "signal-lab-ok-")),
      compareWith: legacyBaseline as never,
    });
    expect(ok.experimentCompare?.sharedStoryIds.length).toBeGreaterThan(0);

    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(brokenOut, { recursive: true, force: true });
  });
});
