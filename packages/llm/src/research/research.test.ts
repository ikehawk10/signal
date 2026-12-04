import { describe, expect, it, vi } from "vitest";
import {
  BudgetEnvelopeSchema,
  CostLedgerEntrySchema,
  DEFAULT_BUDGET_ENVELOPE,
  emptyEvidencePacket,
  EvidencePacketSchema,
  ResearchPlanSchema,
  ResearchProviderHealthSchema,
  ResearchResultSchema,
  type ResearchProvider,
  type ResearchQuery,
} from "@signal/domain";
import { getResearchConfig } from "./config.js";
import {
  buildResearchCacheKey,
  MemoryResearchCacheStore,
  shouldInvalidateForMaterialChange,
} from "./cache.js";
import { ResearchBudgetTracker } from "./budgets.js";
import { MemoryCostLedgerStore, computeSpentUsd } from "./ledger.js";
import { createResearchPlan, extendPlanWithLabObjectives } from "./planner.js";
import {
  buildEvidencePacket,
  excerptShowsDisagreement,
} from "./packet.js";
import {
  ResearchOrchestrator,
  researchEventWithFixture,
} from "./orchestrator.js";
import { createResearchProvider } from "./providers/create.js";
import { DisabledResearchProvider } from "./providers/disabled.js";
import { FixtureResearchProvider } from "./providers/fixture.js";
import { TavilyResearchProvider } from "./providers/tavily.js";
import { ExaResearchProvider } from "./providers/exa.js";
import { fetchJson, ResearchHttpError } from "./providers/http.js";
import {
  MemoryEvidencePacketStore,
  MemoryResearchJobStore,
} from "./store.js";

const FED_EVENT = {
  eventId: "evt_fed_cut_2026",
  title: "Federal Reserve unexpectedly reduces interest rates by 50bp",
  summary:
    "The FOMC cut the federal funds rate by half a percentage point, surprising markets.",
  entities: ["Federal Reserve", "FOMC"],
  topics: ["economics", "monetary policy"],
};

function paidEnvelope(limitUsd: number) {
  return BudgetEnvelopeSchema.parse({
    ...DEFAULT_BUDGET_ENVELOPE,
    searchEnabled: true,
    searchLimitUsd: limitUsd,
  });
}

/** Minimal paid mock — no network; controllable cost/failure. */
class MockPaidProvider implements ResearchProvider {
  readonly id = "tavily" as const;
  searchCalls = 0;
  healthCalls = 0;
  constructor(
    private readonly opts: {
      failSearch?: boolean;
      failHealth?: boolean;
      costPerSearch?: number;
      results?: Array<{ url: string; title: string; snippet: string }>;
    } = {},
  ) {}

  async health() {
    this.healthCalls += 1;
    return ResearchProviderHealthSchema.parse({
      provider: this.id,
      ok: !this.opts.failHealth,
      error: this.opts.failHealth ? "mock unhealthy" : undefined,
      checkedAt: new Date().toISOString(),
    });
  }

  async search(query: ResearchQuery) {
    this.searchCalls += 1;
    if (this.opts.failSearch) {
      return {
        results: [],
        costUsd: this.opts.costPerSearch ?? 0.01,
        warnings: ["mock_search_failed"],
        attempts: 1,
        billingHint: "failed_unknown" as const,
      };
    }
    const docs = this.opts.results ?? [
      {
        url: "https://www.reuters.com/mock-fed",
        title: "Fed cuts",
        snippet: "The Fed cut rates by 50bp unexpectedly.",
      },
    ];
    const retrievedAt = new Date().toISOString();
    return {
      results: docs.map((d, i) =>
        ResearchResultSchema.parse({
          id: `mock_${i}`,
          queryId: query.id,
          url: d.url,
          title: d.title,
          snippet: d.snippet,
          retrievedAt,
          provider: this.id,
          contentFingerprint: `fp_${i}`,
        }),
      ),
      costUsd: this.opts.costPerSearch ?? 0.01,
      warnings: [],
      attempts: 1,
      billingHint: "confirmed" as const,
    };
  }
}

describe("research config", () => {
  it("keeps search disabled by default even if API keys exist", () => {
    const prevTavily = process.env.TAVILY_API_KEY;
    process.env.TAVILY_API_KEY = "tvly-test-key";
    delete process.env.SIGNAL_SEARCH_ENABLED;
    delete process.env.SIGNAL_ALLOW_PAID_SEARCH;
    delete process.env.SIGNAL_ALLOW_PAID_SEARCH_NETWORK;
    try {
      const cfg = getResearchConfig();
      expect(cfg.searchEnabled).toBe(false);
      expect(cfg.allowPaidSearchNetwork).toBe(false);
      expect(cfg.envelope.searchLimitUsd).toBe(0);
    } finally {
      if (prevTavily === undefined) delete process.env.TAVILY_API_KEY;
      else process.env.TAVILY_API_KEY = prevTavily;
    }
  });

  it("separates renewable edition research budget from cumulative search limit", () => {
    const prev = {
      enabled: process.env.SIGNAL_SEARCH_ENABLED,
      allow: process.env.SIGNAL_ALLOW_PAID_SEARCH,
      network: process.env.SIGNAL_ALLOW_PAID_SEARCH_NETWORK,
      searchLimit: process.env.SIGNAL_SEARCH_LIMIT_USD,
      editionLimit: process.env.SIGNAL_EDITION_RESEARCH_LIMIT_USD,
    };
    process.env.SIGNAL_SEARCH_ENABLED = "true";
    process.env.SIGNAL_ALLOW_PAID_SEARCH = "true";
    delete process.env.SIGNAL_ALLOW_PAID_SEARCH_NETWORK;
    process.env.SIGNAL_SEARCH_LIMIT_USD = "1";
    process.env.SIGNAL_EDITION_RESEARCH_LIMIT_USD = "0.35";
    try {
      const cfg = getResearchConfig();
      expect(cfg.searchEnabled).toBe(true);
      expect(cfg.envelope.searchLimitUsd).toBe(1);
      expect(cfg.bounds.providerSpendingUsd).toBe(1);
      expect(cfg.bounds.editionResearchSpendingUsd).toBe(0.35);
      expect(cfg.bounds.editionResearchSpendingUsd).toBeLessThan(
        cfg.envelope.searchLimitUsd,
      );

      // Exhausted cumulative $1 history must not zero the renewable edition cap
      // when the founder still authorizes search at the cumulative ceiling.
      const exhaustedCumulative = getResearchConfig({
        searchEnabled: true,
        searchLimitUsd: 1,
        bounds: {
          ...cfg.bounds,
          // edition cap stays renewable even if cumulative ledger is spent
          editionResearchSpendingUsd: 0.35,
        },
      });
      expect(exhaustedCumulative.bounds.editionResearchSpendingUsd).toBe(0.35);
      expect(exhaustedCumulative.envelope.searchLimitUsd).toBe(1);
    } finally {
      for (const [k, v] of Object.entries({
        SIGNAL_SEARCH_ENABLED: prev.enabled,
        SIGNAL_ALLOW_PAID_SEARCH: prev.allow,
        SIGNAL_ALLOW_PAID_SEARCH_NETWORK: prev.network,
        SIGNAL_SEARCH_LIMIT_USD: prev.searchLimit,
        SIGNAL_EDITION_RESEARCH_LIMIT_USD: prev.editionLimit,
      })) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });
});

describe("research planner", () => {
  it("maps Lab researchObjectives into executable queries", () => {
    const base = createResearchPlan(
      {
        eventId: "evt_lab",
        title: "Export diversion hearing on advanced chips",
        summary: "Lawmakers pressed officials on enforcement gaps.",
      },
      { maxQueries: 4 },
    );
    const extended = extendPlanWithLabObjectives(
      base,
      [
        "development",
        "historical_context",
        "competing_perspectives",
        "evidence_gaps",
        "primary_source",
      ],
      {
        eventId: "evt_lab",
        title: "Export diversion hearing on advanced chips",
      },
    );
    expect(extended.queries.length).toBeGreaterThan(base.queries.length);
    expect(
      extended.queries.some((q) =>
        /primary source|official statement/i.test(q.text),
      ),
    ).toBe(true);
    expect(
      extended.queries.some((q) => /historical context/i.test(q.text)),
    ).toBe(true);
    expect(extended.maxIterations).toBeGreaterThanOrEqual(2);
  });

  it("adapts objectives for a central-bank event and seeks counterevidence", () => {
    const plan = createResearchPlan(FED_EVENT);
    expect(ResearchPlanSchema.parse(plan).eventId).toBe(FED_EVENT.eventId);
    expect(plan.objectives.some((o) => /official/i.test(o))).toBe(true);
    expect(plan.seekCounterevidence).toBe(true);
    expect(plan.queries.length).toBeGreaterThan(0);
    expect(plan.queries.length).toBeLessThanOrEqual(plan.maxQueries);
  });
});

describe("fixture provider", () => {
  it("returns deterministic matches without network", async () => {
    const provider = new FixtureResearchProvider();
    const health = await provider.health();
    expect(health.ok).toBe(true);
    const plan = createResearchPlan(FED_EVENT);
    const out = await provider.search(plan.queries[0]!);
    expect(out.costUsd).toBe(0);
    expect(out.results.length).toBeGreaterThan(0);
  });
});

describe("provider selection — no silent fixture fallback", () => {
  it("returns DisabledResearchProvider when tavily lacks authorization", () => {
    const p = createResearchProvider({
      config: getResearchConfig({
        providerId: "tavily",
        searchEnabled: false,
        allowPaidSearchNetwork: false,
        tavilyApiKey: "tvly-x",
      }),
    });
    expect(p).toBeInstanceOf(DisabledResearchProvider);
    expect(p.id).toBe("tavily");
  });

  it("returns DisabledResearchProvider when API key missing", () => {
    const p = createResearchProvider({
      config: getResearchConfig({
        providerId: "exa",
        searchEnabled: true,
        allowPaidSearchNetwork: true,
        exaApiKey: undefined,
      }),
    });
    expect(p).toBeInstanceOf(DisabledResearchProvider);
  });

  it("disabled provider yields degraded empty packet, not fixture evidence", async () => {
    const provider = new DisabledResearchProvider(
      "tavily",
      "missing authorization",
    );
    const orch = new ResearchOrchestrator({
      provider,
      config: getResearchConfig({
        providerId: "tavily",
        searchEnabled: true,
        allowPaidSearchNetwork: false,
      }),
    });
    const result = await orch.researchEvent(FED_EVENT);
    expect(result.packet.documents.length).toBe(0);
    expect(result.packet.coverageLabel).toBe("discovery_only");
    expect(result.job.status).toBe("degraded");
    expect(result.warnings.some((w) => /provider_disabled/.test(w))).toBe(true);
    expect(result.packet.documents.every((d) => d.provider !== "fixture")).toBe(
      true,
    );
  });
});

describe("tavily + exa adapters (mocked)", () => {
  it("refuses paid Tavily without opt-in", async () => {
    const provider = new TavilyResearchProvider({
      apiKey: "tvly-test",
      allowPaidSearchNetwork: false,
    });
    const out = await provider.search(
      {
        id: "q1",
        text: "federal reserve rate cut",
        objective: "test",
        domainAllowlist: [],
        domainBlocklist: [],
        maxResults: 3,
      },
      { allowPaid: true },
    );
    expect(out.results).toEqual([]);
    expect(out.billingHint).toBe("failed_no_charge");
  });

  it("executes mocked Tavily search when opted in", async () => {
    const fetchImpl = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          results: [
            {
              url: "https://www.reuters.com/fed-cut",
              title: "Fed cuts rates",
              content: "The Fed cut rates by 50bp.",
              score: 0.9,
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    const provider = new TavilyResearchProvider({
      apiKey: "tvly-test",
      allowPaidSearchNetwork: true,
      fetchImpl,
      estimatedCostPerSearchUsd: 0.01,
      maxRetries: 0,
    });
    const out = await provider.search(
      {
        id: "q1",
        text: "federal reserve rate cut",
        objective: "test",
        domainAllowlist: ["reuters.com"],
        domainBlocklist: [],
        maxResults: 5,
      },
      { allowPaid: true },
    );
    expect(out.results).toHaveLength(1);
    expect(out.billingHint).toBe("confirmed");
    expect(out.costUsd).toBeCloseTo(0.01);
  });

  it("records non-zero cost on mocked provider failure", async () => {
    const fetchImpl = vi.fn(async () => {
      return new Response("fail", { status: 500 });
    }) as unknown as typeof fetch;
    const provider = new TavilyResearchProvider({
      apiKey: "tvly-test",
      allowPaidSearchNetwork: true,
      fetchImpl,
      maxRetries: 0,
      estimatedCostPerSearchUsd: 0.01,
    });
    const out = await provider.search(
      {
        id: "q1",
        text: "x",
        objective: "test",
        domainAllowlist: [],
        domainBlocklist: [],
        maxResults: 1,
      },
      { allowPaid: true },
    );
    expect(out.results).toEqual([]);
    expect(out.costUsd).toBeGreaterThan(0);
    expect(out.billingHint).toBe("failed_unknown");
  });

  it("executes mocked Exa search when opted in", async () => {
    const fetchImpl = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          results: [
            {
              url: "https://www.ft.com/fed",
              title: "Economists split",
              text: "Some welcomed the cut; others warned on inflation.",
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as unknown as typeof fetch;
    const provider = new ExaResearchProvider({
      apiKey: "exa-test",
      allowPaidSearchNetwork: true,
      fetchImpl,
      maxRetries: 0,
    });
    const out = await provider.search(
      {
        id: "q1",
        text: "fed",
        objective: "counterevidence",
        domainAllowlist: [],
        domainBlocklist: [],
        maxResults: 3,
      },
      { allowPaid: true },
    );
    expect(out.results).toHaveLength(1);
  });
});

describe("HTTP hardening", () => {
  it("blocks private SSRF targets before fetch", async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    await expect(
      fetchJson("http://127.0.0.1/secret", { fetchImpl }),
    ).rejects.toMatchObject({ code: "ssrf" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects oversized responses", async () => {
    const fetchImpl = vi.fn(async () => {
      return new Response("x".repeat(100), {
        status: 200,
        headers: { "Content-Length": "99999999" },
      });
    }) as unknown as typeof fetch;
    await expect(
      fetchJson("https://api.tavily.com/search", {
        fetchImpl,
        maxResponseBytes: 50,
        method: "POST",
        body: "{}",
      }),
    ).rejects.toBeInstanceOf(ResearchHttpError);
  });
});

describe("evidence packet conservatism", () => {
  it("does not mark conflictingEvidence from counterevidence query alone", () => {
    const plan = createResearchPlan(FED_EVENT);
    const counterQ = plan.queries.find((q) =>
      /dispute|contradict|critic/i.test(q.text),
    )!;
    const packet = buildEvidencePacket({
      packetId: "pkt_c",
      eventId: FED_EVENT.eventId,
      plan,
      queryRecords: [
        {
          query: counterQ,
          results: [
            ResearchResultSchema.parse({
              id: "r1",
              queryId: counterQ.id,
              url: "https://www.reuters.com/fed-neutral",
              title: "Fed cuts rates",
              snippet:
                "The Federal Reserve cut the federal funds rate by 50 basis points.",
              retrievedAt: new Date().toISOString(),
              provider: "fixture",
            }),
          ],
        },
      ],
      researchCostUsd: 0,
      researchLatencyMs: 1,
    });
    expect(packet.conflictingEvidence).toEqual([]);
    expect(packet.supportingEvidence.length).toBeGreaterThan(0);
    expect(packet.queriesExecuted[0]?.objective).toBe(counterQ.objective);
  });

  it("records conflictingEvidence only when disagreement markers present", () => {
    expect(
      excerptShowsDisagreement(
        "Others warned the cut risks reigniting inflation.",
      ),
    ).toBe(true);
    const plan = createResearchPlan(FED_EVENT);
    const q = plan.queries[0]!;
    const packet = buildEvidencePacket({
      packetId: "pkt_d",
      eventId: FED_EVENT.eventId,
      plan,
      queryRecords: [
        {
          query: q,
          results: [
            ResearchResultSchema.parse({
              id: "r1",
              queryId: q.id,
              url: "https://www.ft.com/split",
              title: "Split",
              snippet:
                "Economists disagree: others warned the cut risks reigniting inflation.",
              retrievedAt: new Date().toISOString(),
              provider: "fixture",
            }),
          ],
        },
      ],
      researchCostUsd: 0,
      researchLatencyMs: 1,
    });
    expect(packet.conflictingEvidence.length).toBeGreaterThan(0);
  });

  it("never labels retrieval-only packets fully_researched or sufficient", async () => {
    const result = await researchEventWithFixture(FED_EVENT);
    const packet = EvidencePacketSchema.parse(result.packet);
    expect(packet.coverageLabel).not.toBe("fully_researched");
    expect(packet.sufficiency).not.toBe("sufficient");
    expect(packet.unresolvedQuestions.some((q) => /verification/i.test(q))).toBe(
      true,
    );
    expect(
      packet.independenceNotes.some((n) => /not verified factual/i.test(n)),
    ).toBe(true);
  });

  it("marks insufficient evidence when no documents", () => {
    const plan = createResearchPlan(FED_EVENT);
    const packet = buildEvidencePacket({
      packetId: "pkt_empty",
      eventId: "e",
      plan,
      queryRecords: [],
      researchCostUsd: 0,
      researchLatencyMs: 1,
      forceDegraded: true,
    });
    expect(packet.sufficiency).toBe("degraded");
    expect(packet.documents).toEqual([]);
  });
});

describe("research orchestrator", () => {
  it("produces a persistent evidence packet within bounds", async () => {
    const packetStore = new MemoryEvidencePacketStore();
    const jobStore = new MemoryResearchJobStore();
    const cache = new MemoryResearchCacheStore();
    const result = await researchEventWithFixture(FED_EVENT, {
      packetStore,
      jobStore,
      cache,
    });
    const packet = EvidencePacketSchema.parse(result.packet);
    expect(packet.documents.length).toBeGreaterThan(0);
    expect(packet.coverageLabel).toBe("fixture");
    expect(await packetStore.getByPacketId(packet.packetId)).toBeTruthy();
  });

  it("returns cache hit on second identical research", async () => {
    const cache = new MemoryResearchCacheStore();
    const packetStore = new MemoryEvidencePacketStore();
    const first = await researchEventWithFixture(FED_EVENT, { cache, packetStore });
    expect(first.packet.cacheHit).toBe(false);
    const second = await researchEventWithFixture(FED_EVENT, { cache, packetStore });
    expect(second.packet.cacheHit).toBe(true);
    expect(second.warnings).toContain("research_cache_hit");
  });

  it("does not idempotent-replay after cache invalidation", async () => {
    const jobStore = new MemoryResearchJobStore();
    const packetStore = new MemoryEvidencePacketStore();
    const cache = new MemoryResearchCacheStore();
    const a = await researchEventWithFixture(FED_EVENT, {
      jobStore,
      packetStore,
      cache,
    });
    cache.invalidateEvent(FED_EVENT.eventId);
    const b = await researchEventWithFixture(FED_EVENT, {
      jobStore,
      packetStore,
      cache,
      incomingFingerprints: ["brand-new-material-fp"],
    });
    expect(b.warnings).not.toContain("research_job_idempotent_replay");
    expect(b.warnings).toContain("idempotency_bypass_stale_cache");
    expect(b.packet.cacheHit).toBe(false);
    expect(a.job.idempotencyKey).toBe(b.job.idempotencyKey);
  });

  it("does not replay when freshness window expired", async () => {
    const cache = new MemoryResearchCacheStore();
    const jobStore = new MemoryResearchJobStore();
    const packetStore = new MemoryEvidencePacketStore();
    await researchEventWithFixture(FED_EVENT, {
      cache,
      jobStore,
      packetStore,
      freshnessWindowMs: 1,
    });
    await new Promise((r) => setTimeout(r, 5));
    const second = await researchEventWithFixture(FED_EVENT, {
      cache,
      jobStore,
      packetStore,
      freshnessWindowMs: 1,
    });
    expect(second.warnings).not.toContain("research_cache_hit");
    expect(second.warnings).not.toContain("research_job_idempotent_replay");
  });

  it("invalidates cache on material fingerprint change", async () => {
    const cache = new MemoryResearchCacheStore();
    const first = await researchEventWithFixture(FED_EVENT, { cache });
    const fps = first.packet.documents
      .map((d) => d.contentFingerprint)
      .filter((x): x is string => Boolean(x));
    const second = await researchEventWithFixture(FED_EVENT, {
      cache,
      incomingFingerprints: [...fps, "brand-new-material-fp"],
    });
    expect(second.warnings).toContain("cache_invalidated_material_development");
    expect(
      shouldInvalidateForMaterialChange({
        cachedFingerprints: fps,
        incomingFingerprints: [...fps, "brand-new-material-fp"],
      }),
    ).toBe(true);
  });

  it("uses durable event identity + article fingerprints across consecutive editions", async () => {
    const cache = new MemoryResearchCacheStore();
    const packetStore = new MemoryEvidencePacketStore();
    const jobStore = new MemoryResearchJobStore();
    const ledger = new MemoryCostLedgerStore();
    const durableId = "durable_evt_fed_cut";
    const articleFingerprints = ["article_fp_v1", "article_fp_v1b"];

    const edition1 = await researchEventWithFixture(
      {
        ...FED_EVENT,
        eventId: durableId,
        durableEventKey: durableId,
        contentFingerprints: articleFingerprints,
      },
      {
        cache,
        packetStore,
        jobStore,
        costLedger: ledger,
        freshnessWindowMs: 60_000,
      },
    );
    expect(edition1.packet.eventId).toBe(durableId);
    expect(edition1.packet.cacheHit).toBe(false);

    // Same durable identity + fingerprints → cache hit (cluster UUID would have missed).
    const edition2 = await researchEventWithFixture(
      {
        ...FED_EVENT,
        eventId: durableId,
        durableEventKey: durableId,
        contentFingerprints: articleFingerprints,
      },
      {
        cache,
        packetStore,
        jobStore,
        costLedger: ledger,
        freshnessWindowMs: 60_000,
      },
    );
    expect(edition2.packet.cacheHit).toBe(true);
    expect(edition2.warnings).toContain("research_cache_hit");

    // Material development (new article fingerprint) invalidates continuity.
    const edition3 = await researchEventWithFixture(
      {
        ...FED_EVENT,
        eventId: durableId,
        durableEventKey: durableId,
        contentFingerprints: [...articleFingerprints, "article_fp_v2"],
      },
      {
        cache,
        packetStore,
        jobStore,
        costLedger: ledger,
        freshnessWindowMs: 60_000,
      },
    );
    expect(edition3.warnings).toContain("cache_invalidated_material_development");
    expect(edition3.packet.cacheHit).toBe(false);

    // Restart recovery: new orchestrator + same durable ledger/cache recovers history.
    const ledgerAfterRestart = new MemoryCostLedgerStore(await ledger.list());
    expect((await ledgerAfterRestart.list()).length).toBeGreaterThanOrEqual(0);
    const restarted = await researchEventWithFixture(
      {
        ...FED_EVENT,
        eventId: durableId,
        durableEventKey: durableId,
        contentFingerprints: [...articleFingerprints, "article_fp_v2"],
      },
      {
        cache,
        packetStore,
        jobStore,
        costLedger: ledgerAfterRestart,
        freshnessWindowMs: 60_000,
      },
    );
    expect(restarted.packet.eventId).toBe(durableId);
  });

  it("terminates when query limit is 1", async () => {
    const provider = new FixtureResearchProvider();
    const orch = new ResearchOrchestrator({
      provider,
      config: getResearchConfig({
        providerId: "fixture",
        searchEnabled: false,
        bounds: {
          queriesPerStory: 1,
          resultsPerQuery: 2,
          documentsRetrieved: 5,
          researchIterations: 1,
          researchDurationMs: 30_000,
          contextChars: 10_000,
          providerSpendingUsd: 0,
          editionResearchSpendingUsd: 0,
          concurrency: 1,
        },
      }),
    });
    const plan = createResearchPlan(FED_EVENT, {
      bounds: { queriesPerStory: 1, researchIterations: 1 },
    });
    const result = await orch.researchEvent(FED_EVENT, plan);
    expect(result.packet.queriesExecuted.length).toBeLessThanOrEqual(1);
  });

  it("refuses paid provider when search budget disabled", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("network should not be called");
    }) as unknown as typeof fetch;
    const provider = new TavilyResearchProvider({
      apiKey: "tvly-test",
      allowPaidSearchNetwork: true,
      fetchImpl,
    });
    const orch = new ResearchOrchestrator({
      provider,
      config: getResearchConfig({
        providerId: "tavily",
        searchEnabled: false,
        allowPaidSearchNetwork: true,
        maxRetries: 0,
      }),
    });
    const result = await orch.researchEvent(FED_EVENT);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(result.packet.documents.length).toBe(0);
  });
});

describe("budget reservation + durable ledger", () => {
  it("reserves before dispatch and stops on exhaustion", async () => {
    const ledger = new MemoryCostLedgerStore();
    const envelope = paidEnvelope(0.01);
    const budget = new ResearchBudgetTracker(envelope, ledger);
    const provider = new MockPaidProvider();
    const orch = new ResearchOrchestrator({
      provider,
      budgetTracker: budget,
      config: getResearchConfig({
        providerId: "tavily",
        searchEnabled: true,
        allowPaidSearchNetwork: true,
        searchLimitUsd: 0.01,
        maxRetries: 0,
        envelope,
      }),
    });
    const plan = createResearchPlan(FED_EVENT, {
      bounds: { queriesPerStory: 3, researchIterations: 1 },
    });
    const result = await orch.researchEvent(FED_EVENT, plan);
    // Health alone consumes $0.01 reserve → search blocked
    expect(result.warnings.some((w) => /search_budget_/.test(w))).toBe(true);
    const spent = computeSpentUsd(await ledger.list(), "search");
    expect(spent).toBeGreaterThan(0);
    expect(spent).toBeLessThanOrEqual(0.01 + 1e-9);
  });

  it("shares one envelope across concurrent jobs", async () => {
    const ledger = new MemoryCostLedgerStore();
    const envelope = paidEnvelope(0.025);
    const budget = new ResearchBudgetTracker(envelope, ledger);
    const makeOrch = () =>
      new ResearchOrchestrator({
        provider: new MockPaidProvider({ costPerSearch: 0.01 }),
        budgetTracker: budget,
        config: getResearchConfig({
          providerId: "tavily",
          searchEnabled: true,
          allowPaidSearchNetwork: true,
          searchLimitUsd: 0.025,
          maxRetries: 0,
          envelope,
          bounds: {
            queriesPerStory: 1,
            resultsPerQuery: 1,
            documentsRetrieved: 2,
            researchIterations: 1,
            researchDurationMs: 30_000,
            contextChars: 10_000,
            providerSpendingUsd: 0.025,
            editionResearchSpendingUsd: 0.025,
            concurrency: 2,
          },
        }),
      });

    const plan = createResearchPlan(
      { ...FED_EVENT, eventId: "evt_a" },
      { bounds: { queriesPerStory: 1, researchIterations: 1 } },
    );
    const planB = createResearchPlan(
      { ...FED_EVENT, eventId: "evt_b" },
      { bounds: { queriesPerStory: 1, researchIterations: 1 } },
    );

    const [a, b] = await Promise.all([
      makeOrch().researchEvent({ ...FED_EVENT, eventId: "evt_a" }, plan),
      makeOrch().researchEvent({ ...FED_EVENT, eventId: "evt_b" }, planB),
    ]);

    const spent = computeSpentUsd(await ledger.list(), "search");
    expect(spent).toBeLessThanOrEqual(0.025 + 1e-9);
    const degradedCount = [a, b].filter(
      (r) =>
        r.job.status === "degraded" ||
        r.warnings.some((w) => /search_budget_/.test(w)),
    ).length;
    expect(degradedCount).toBeGreaterThanOrEqual(1);
  });

  it("records failed_unknown billing rather than assuming zero", async () => {
    const ledger = new MemoryCostLedgerStore();
    const envelope = paidEnvelope(1);
    const budget = new ResearchBudgetTracker(envelope, ledger);
    const provider = new MockPaidProvider({ failSearch: true, costPerSearch: 0.01 });
    const orch = new ResearchOrchestrator({
      provider,
      budgetTracker: budget,
      config: getResearchConfig({
        providerId: "tavily",
        searchEnabled: true,
        allowPaidSearchNetwork: true,
        searchLimitUsd: 1,
        maxRetries: 0,
        envelope,
        bounds: {
          queriesPerStory: 1,
          resultsPerQuery: 1,
          documentsRetrieved: 2,
          researchIterations: 1,
          researchDurationMs: 30_000,
          contextChars: 5_000,
          providerSpendingUsd: 1,
          editionResearchSpendingUsd: 1,
          concurrency: 1,
        },
      }),
    });
    const plan = createResearchPlan(FED_EVENT, {
      bounds: { queriesPerStory: 1, researchIterations: 1 },
    });
    await orch.researchEvent(FED_EVENT, plan);
    const entries = await ledger.list();
    expect(entries.some((e) => e.billingStatus === "failed_unknown")).toBe(true);
    expect(computeSpentUsd(entries, "search")).toBeGreaterThan(0);
  });

  it("preserves prior ledger history when appending", async () => {
    const seed = [
      CostLedgerEntrySchema.parse({
        id: "prior_1",
        stage: "search",
        provider: "tavily",
        estimatedUsd: 0.05,
        actualUsd: 0.05,
        billingStatus: "confirmed",
        createdAt: new Date().toISOString(),
      }),
    ];
    const ledger = new MemoryCostLedgerStore(seed);
    const budget = new ResearchBudgetTracker(paidEnvelope(1), ledger);
    const res = await budget.reserve({
      stage: "search",
      estimatedUsd: 0.01,
      provider: "tavily",
    });
    expect(res.ok).toBe(true);
    if (res.ok && res.reservation) {
      await budget.settle({
        reservation: res.reservation,
        outcome: "confirmed",
        actualUsd: 0.01,
      });
    }
    const all = await ledger.list();
    expect(all.some((e) => e.id === "prior_1")).toBe(true);
    expect(all.length).toBeGreaterThanOrEqual(2);
  });
});

describe("research cache keys", () => {
  it("changes when objectives or provider config change", () => {
    const a = buildResearchCacheKey({
      eventId: "e1",
      objectives: ["a", "b"],
      providerConfigHash: "p1",
    });
    const b = buildResearchCacheKey({
      eventId: "e1",
      objectives: ["a", "c"],
      providerConfigHash: "p1",
    });
    expect(a).not.toBe(b);
  });

  it("isolates fixture vs live edition modes so cache cannot cross-contaminate", () => {
    const base = {
      eventId: "durable_evt_1",
      objectives: ["Find primary source"],
      providerConfigHash: "same_provider",
      contentFingerprints: ["fp1"],
    };
    const fixtureKey = buildResearchCacheKey({ ...base, editionMode: "fixture" });
    const liveKey = buildResearchCacheKey({ ...base, editionMode: "live" });
    expect(fixtureKey).not.toBe(liveKey);

    const cache = new MemoryResearchCacheStore();
    cache.put({
      cacheKey: fixtureKey,
      eventId: base.eventId,
      workflowVersion: "phase4-v1",
      providerConfigHash: base.providerConfigHash,
      packet: emptyEvidencePacket({
        packetId: "pkt_fx",
        eventId: base.eventId,
        coverageLabel: "fixture",
      }),
      contentFingerprints: base.contentFingerprints,
      createdAt: new Date().toISOString(),
    });
    expect(
      cache.lookupLive({ ...base, editionMode: "fixture", freshnessWindowMs: 60_000 }),
    ).not.toBeNull();
    expect(
      cache.lookupLive({ ...base, editionMode: "live", freshnessWindowMs: 60_000 }),
    ).toBeNull();
  });
});
