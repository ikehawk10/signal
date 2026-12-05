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
  EvidencePacketSchema,
  ResearchProviderHealthSchema,
  ResearchResultSchema,
  buildSyntheticLabCorpusDump,
  heuristicLabSlate,
  lockedSlateFromLabResult,
  parseLabPrefs,
  sampleLabCandidatePool,
  type LabSlate,
  type ResearchProvider,
  type ResearchQuery,
} from "@signal/domain";
import {
  BRIEFING_LAB_PROMPT_VERSION,
  BriefingLabStageError,
  buildLabSynthesizeRequest,
  runBriefingLab,
} from "./briefing-lab.js";
import { runBriefingLabCli } from "./cli-briefing-lab.js";
import {
  LabCheckpointStore,
  armLabLiveResearchProvider,
  inspectLabPaidSearchConfig,
  labEvidencePacketFingerprint,
  labResearchCheckpointFingerprint,
  labSynthesisCheckpointFingerprint,
} from "./briefing-lab-research.js";
import { resetCostLedgerForTests } from "./provider.js";
import {
  MemoryCostLedgerStore,
  ResearchOrchestrator,
  getResearchConfig,
  computeSpentUsd,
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

describe("Lab checkpoint fingerprints", () => {
  it("changes research fingerprint when objectives or corpus inputs change", () => {
    const base = {
      storyId: "s1",
      title: "Title",
      summary: "Summary",
      topics: ["world"],
      researchObjectives: ["development", "primary_source"],
      providerId: "tavily",
      planQueryTexts: ["query a", "query b"],
      maxQueries: 8,
      searchEnabled: true,
      allowPaidSearchNetwork: true,
      maxRetries: 0,
      editionMode: "live" as const,
    };
    const a = labResearchCheckpointFingerprint(base);
    const b = labResearchCheckpointFingerprint({
      ...base,
      researchObjectives: ["development", "evidence_gaps"],
    });
    const c = labResearchCheckpointFingerprint({
      ...base,
      title: "Title changed",
    });
    expect(a).not.toBe(b);
    expect(a).not.toBe(c);
    expect(a).toBe(labResearchCheckpointFingerprint(base));
  });

  it("changes synthesis fingerprint when evidence, prompt, or schema change", () => {
    const packetA = {
      packetId: "pkt_a",
      eventId: "s1",
      createdAt: "2026-03-15T00:00:00.000Z",
      documents: [
        {
          id: "d1",
          url: "https://example.com/a",
          title: "A",
          publisher: "Reuters",
          retrievedAt: "2026-03-15T00:00:00.000Z",
          sourceClass: "secondary" as const,
        },
      ],
      excerpts: [],
      supportingEvidence: ["fact a"],
      conflictingEvidence: [],
      historicalContext: [],
      unresolvedQuestions: [],
      statistics: [],
      researchObjectives: [],
      queriesExecuted: [],
      sufficiency: "partial" as const,
      coverageLabel: "independent_reporting" as const,
      researchCostUsd: 0,
      researchLatencyMs: 0,
      workflowVersion: "phase4-v1",
    };
    const packetB = {
      ...packetA,
      packetId: "pkt_b",
      supportingEvidence: ["fact b"],
    };
    const common = {
      storyId: "s1",
      system: "system",
      user: "user",
      formatSchema: { type: "object" },
      promptVersion: BRIEFING_LAB_PROMPT_VERSION,
      model: "heuristic",
    };
    const fa = labSynthesisCheckpointFingerprint({
      ...common,
      packetFingerprint: labEvidencePacketFingerprint(packetA as never),
    });
    const fb = labSynthesisCheckpointFingerprint({
      ...common,
      packetFingerprint: labEvidencePacketFingerprint(packetB as never),
    });
    const fc = labSynthesisCheckpointFingerprint({
      ...common,
      packetFingerprint: labEvidencePacketFingerprint(packetA as never),
      promptVersion: "signal-briefing-lab-v999",
    });
    const fd = labSynthesisCheckpointFingerprint({
      ...common,
      packetFingerprint: labEvidencePacketFingerprint(packetA as never),
      formatSchema: { type: "object", required: ["id"] },
    });
    expect(fa).not.toBe(fb);
    expect(fa).not.toBe(fc);
    expect(fa).not.toBe(fd);
  });

  it("rejects research/synthesis checkpoints on fingerprint mismatch", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lab-cp-unit-"));
    const store = new LabCheckpointStore(tmp);
    const packet = EvidencePacketSchema.parse({
      packetId: "pkt_1",
      eventId: "s1",
      createdAt: "2026-03-15T00:00:00.000Z",
      documents: [
        {
          id: "d1",
          url: "https://www.reuters.com/x",
          title: "X dated 2026-03-15",
          publisher: "Reuters",
          retrievedAt: "2026-03-15T00:00:00.000Z",
          sourceClass: "secondary",
        },
      ],
      excerpts: [
        {
          id: "ex1",
          text: "Authorities confirmed X on 15 March 2026.",
          sourceDocumentId: "d1",
          retrievedAt: "2026-03-15T00:00:00.000Z",
        },
      ],
      supportingEvidence: ["Authorities confirmed X on 15 March 2026."],
      sufficiency: "partial",
      coverageLabel: "partial_research",
      researchCostUsd: 0.02,
    });
    store.writeResearchPacket({
      storyId: "s1",
      fingerprint: "fp_research_a",
      packet,
      outcome: {
        storyId: "s1",
        dispatchMode: "live",
        providerId: "tavily",
        cacheHit: false,
        searchCostUsd: 0.02,
        extractCostUsd: 0,
        documentCount: 1,
        sufficiency: "partial",
        usableEvidence: true,
        warnings: [],
        packetId: "pkt_1",
        synthesisSkipped: false,
        researchEngine: "v1",
      },
    });
    expect(store.loadResearchPacket("s1", "fp_research_a").ok).toBe(true);
    expect(store.loadResearchPacket("s1", "fp_research_b").ok).toBe(false);
    const mismatch = store.loadResearchPacket("s1", "fp_research_b");
    expect(mismatch.ok).toBe(false);
    if (!mismatch.ok) expect(mismatch.reason).toBe("fingerprint_mismatch");

    store.writeInferenceStory({
      storyId: "s1",
      fingerprint: "fp_synth_a",
      story: {
        id: "s1",
        rank: 1,
        headline: "H",
        facts: "Facts dated March 2026 with enough length here.",
        interpretation: "Interpretation text for the story checkpoint.",
        uncertainty: "",
        implications: "Implications text for the story checkpoint.",
        whyIncluded: "test",
        sourcesUsed: ["Reuters"],
        factualClaims: [{ text: "claim", sourceIds: ["d1"] }],
        citations: [{ label: "Reuters", url: "https://www.reuters.com/x" }],
        evidenceStatus: "verified",
        accuracyGate: "pass",
        accuracyGateReasons: [],
        plausibility: "pass",
        plausibilityReasons: [],
        removedByEditionReview: false,
        researchEngine: "v1",
        uncertaintyNotes: [],
      },
      packetFingerprint: "pkt_fp",
      promptVersion: BRIEFING_LAB_PROMPT_VERSION,
      model: "heuristic",
    });
    expect(store.loadInferenceStory("s1", "fp_synth_a").ok).toBe(true);
    expect(store.loadInferenceStory("s1", "fp_synth_b").ok).toBe(false);
    fs.rmSync(tmp, { recursive: true, force: true });
  });
});

describe("Lab checkpoint recovery integration", () => {
  function orchFactory(
    mock: MockPaidProvider,
    opts?: { searchLimitUsd?: number; editionCapUsd?: number },
  ) {
    const searchLimitUsd = opts?.searchLimitUsd ?? 1.85;
    const editionCapUsd = opts?.editionCapUsd ?? 0.45;
    return ({
      tracker,
      ledger,
    }: {
      tracker: import("./research/index.js").ResearchBudgetTracker;
      ledger: import("./research/index.js").CostLedgerStore;
    }) => {
      const cfg = getResearchConfig();
      const envelope = BudgetEnvelopeSchema.parse({
        ...cfg.envelope,
        searchEnabled: true,
        searchLimitUsd,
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
          searchLimitUsd,
          maxRetries: 0,
          envelope,
          bounds: {
            ...cfg.bounds,
            queriesPerStory: 1,
            researchIterations: 1,
            providerSpendingUsd: searchLimitUsd,
            editionResearchSpendingUsd: editionCapUsd,
          },
        },
        editionMode: "live",
      });
    };
  }

  it("same-input retry reuses checkpoints without repeating paid search", async () => {
    await withPaidSearchEnv(async () => {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lab-cp-retry-"));
      process.env.SIGNAL_DATA_DIR = tmp;
      process.env.SIGNAL_LLM_USAGE_PATH = path.join(tmp, "usage.json");
      process.env.SIGNAL_LLM_CACHE_DIR = path.join(tmp, "cache");
      // Enough headroom so every locked story gets a durable research checkpoint.
      process.env.SIGNAL_SEARCH_LIMIT_USD = "10";
      process.env.SIGNAL_EDITION_RESEARCH_LIMIT_USD = "5";
      resetCostLedgerForTests();

      const mock = new MockPaidProvider({ costPerSearch: 0.01 });
      const dump = buildSyntheticLabCorpusDump({ clusterCount: 80 });
      const prefs = parseLabPrefs(dump);
      const sampled = sampleLabCandidatePool(dump, prefs);
      const locked = heuristicLabSlate(sampled.cards, prefs);
      const outDir = path.join(tmp, "out");
      const ledger = new MemoryCostLedgerStore();
      const factory = orchFactory(mock, {
        searchLimitUsd: 10,
        editionCapUsd: 5,
      });

      await runBriefingLab({
        dump,
        experiment: "fresh",
        forceHeuristic: true,
        allowPaidSearch: true,
        costLedger: ledger,
        skipProductionLedgerReconcile: true,
        outDir,
        lockedSlate: locked,
        paidResearchFactory: factory,
      });
      const researchFiles = fs.readdirSync(
        path.join(outDir, "checkpoints", "research"),
      );
      expect(researchFiles.length).toBe(locked.selected.length);
      const searchAfterFirst = mock.searchCalls;
      const ledgerAfterFirst = computeSpentUsd(await ledger.list(), "search");
      expect(searchAfterFirst).toBeGreaterThan(0);

      const second = await runBriefingLab({
        dump,
        experiment: "fresh",
        forceHeuristic: true,
        allowPaidSearch: true,
        costLedger: ledger,
        skipProductionLedgerReconcile: true,
        outDir,
        lockedSlate: locked,
        paidResearchFactory: factory,
      });

      expect(mock.searchCalls).toBe(searchAfterFirst);
      expect(computeSpentUsd(await ledger.list(), "search")).toBe(
        ledgerAfterFirst,
      );
      expect(second._meta.costs.search.actualUsd).toBe(0);
      expect(
        Object.values(second._meta.researchByStoryId).every(
          (o) => o.dispatchMode === "checkpoint_recovery",
        ),
      ).toBe(true);
      expect(
        second.evaluations.structural.some((n) =>
          n.startsWith("synth_checkpoint_hit:"),
        ),
      ).toBe(true);
      expect(
        second.evaluations.structural.some((n) =>
          n.includes("checkpoint_recovery_scope:per_story_only"),
        ),
      ).toBe(true);
      fs.rmSync(tmp, { recursive: true, force: true });
    });
  });

  it("changed research objectives invalidate research checkpoints", async () => {
    await withPaidSearchEnv(async () => {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lab-cp-obj-"));
      process.env.SIGNAL_DATA_DIR = tmp;
      process.env.SIGNAL_LLM_USAGE_PATH = path.join(tmp, "usage.json");
      process.env.SIGNAL_LLM_CACHE_DIR = path.join(tmp, "cache");
      resetCostLedgerForTests();

      const mock = new MockPaidProvider({ costPerSearch: 0.01 });
      const dump = buildSyntheticLabCorpusDump({ clusterCount: 80 });
      const outDir = path.join(tmp, "out");
      const ledger = new MemoryCostLedgerStore();

      const first = await runBriefingLab({
        dump,
        experiment: "fresh",
        forceHeuristic: true,
        allowPaidSearch: true,
        costLedger: ledger,
        skipProductionLedgerReconcile: true,
        outDir,
        paidResearchFactory: orchFactory(mock),
      });
      const afterFirst = mock.searchCalls;
      const locked = lockedSlateFromLabResult(first);
      const mutated: LabSlate = {
        ...locked,
        selected: locked.selected.map((s, i) =>
          i === 0
            ? {
                ...s,
                researchObjectives: [
                  "evidence_gaps",
                  "competing_perspectives",
                ],
              }
            : s,
        ),
      };

      await runBriefingLab({
        dump,
        experiment: "fresh",
        forceHeuristic: true,
        allowPaidSearch: true,
        costLedger: ledger,
        skipProductionLedgerReconcile: true,
        outDir,
        lockedSlate: mutated,
        paidResearchFactory: orchFactory(mock),
      });

      expect(mock.searchCalls).toBeGreaterThan(afterFirst);
      fs.rmSync(tmp, { recursive: true, force: true });
    });
  });

  it("changed corpus title invalidates research checkpoints", async () => {
    await withPaidSearchEnv(async () => {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lab-cp-corpus-"));
      process.env.SIGNAL_DATA_DIR = tmp;
      process.env.SIGNAL_LLM_USAGE_PATH = path.join(tmp, "usage.json");
      process.env.SIGNAL_LLM_CACHE_DIR = path.join(tmp, "cache");
      resetCostLedgerForTests();

      const mock = new MockPaidProvider({ costPerSearch: 0.01 });
      const dump = buildSyntheticLabCorpusDump({ clusterCount: 80 });
      const outDir = path.join(tmp, "out");
      const ledger = new MemoryCostLedgerStore();

      const first = await runBriefingLab({
        dump,
        experiment: "fresh",
        forceHeuristic: true,
        allowPaidSearch: true,
        costLedger: ledger,
        skipProductionLedgerReconcile: true,
        outDir,
        paidResearchFactory: orchFactory(mock),
      });
      const afterFirst = mock.searchCalls;
      const locked = lockedSlateFromLabResult(first);
      const storyId = locked.selected[0]!.id;
      const dump2 = structuredClone(dump);
      for (const row of dump2.corpus?.clusters ?? dump2.stories ?? []) {
        if (row.id === storyId) {
          row.summary = `${row.summary ?? ""} [corpus mutation]`;
          if ("representative" in row && row.representative) {
            (row.representative as { snippet?: string }).snippet =
              `mutated snippet ${Date.now()}`;
          }
        }
      }

      await runBriefingLab({
        dump: dump2,
        experiment: "fresh",
        forceHeuristic: true,
        allowPaidSearch: true,
        costLedger: ledger,
        skipProductionLedgerReconcile: true,
        outDir,
        lockedSlate: locked,
        paidResearchFactory: orchFactory(mock),
      });

      expect(mock.searchCalls).toBeGreaterThan(afterFirst);
      fs.rmSync(tmp, { recursive: true, force: true });
    });
  });

  it("changed synthesis prompt binding rejects stale synthesis checkpoints", async () => {
    await withPaidSearchEnv(async () => {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lab-cp-prompt-"));
      process.env.SIGNAL_DATA_DIR = tmp;
      process.env.SIGNAL_LLM_USAGE_PATH = path.join(tmp, "usage.json");
      process.env.SIGNAL_LLM_CACHE_DIR = path.join(tmp, "cache");
      resetCostLedgerForTests();

      const mock = new MockPaidProvider({ costPerSearch: 0.01 });
      const dump = buildSyntheticLabCorpusDump({ clusterCount: 40 });
      const outDir = path.join(tmp, "out");
      const first = await runBriefingLab({
        dump,
        experiment: "fresh",
        forceHeuristic: true,
        allowPaidSearch: true,
        costLedger: new MemoryCostLedgerStore(),
        skipProductionLedgerReconcile: true,
        outDir,
        paidResearchFactory: orchFactory(mock),
      });
      const storyId = first.slate.selected[0]!.id;
      const synthPath = path.join(
        outDir,
        "checkpoints",
        "inference",
        `synthesis_${storyId}.json`,
      );
      expect(fs.existsSync(synthPath)).toBe(true);
      const raw = JSON.parse(fs.readFileSync(synthPath, "utf8"));
      raw.fingerprint = "stale_prompt_fingerprint";
      fs.writeFileSync(synthPath, JSON.stringify(raw, null, 2));

      const second = await runBriefingLab({
        dump,
        experiment: "fresh",
        forceHeuristic: true,
        allowPaidSearch: true,
        costLedger: new MemoryCostLedgerStore(),
        skipProductionLedgerReconcile: true,
        outDir,
        lockedSlate: lockedSlateFromLabResult(first),
        paidResearchFactory: orchFactory(mock),
      });
      expect(
        second.evaluations.structural.some((n) =>
          n.includes(`synth_checkpoint_rejected:${storyId}:fingerprint_mismatch`),
        ),
      ).toBe(true);
      // Research may still recover; synthesis must re-run (heuristic write).
      expect(
        second.evaluations.structural.some((n) =>
          n.startsWith(`synth:heuristic:${storyId}`),
        ),
      ).toBe(true);
      expect(buildLabSynthesizeRequest).toBeTypeOf("function");
      fs.rmSync(tmp, { recursive: true, force: true });
    });
  });
});
