import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_BUDGET_ENVELOPE,
  EvidencePacketSchema,
  ResearchPlanSchema,
} from "@signal/domain";
import { getResearchConfig } from "./config.js";
import {
  buildResearchCacheKey,
  MemoryResearchCacheStore,
  shouldInvalidateForMaterialChange,
} from "./cache.js";
import { createResearchPlan } from "./planner.js";
import {
  ResearchOrchestrator,
  researchEventWithFixture,
} from "./orchestrator.js";
import { createResearchProvider } from "./providers/create.js";
import { FixtureResearchProvider } from "./providers/fixture.js";
import { TavilyResearchProvider } from "./providers/tavily.js";
import { ExaResearchProvider } from "./providers/exa.js";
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

describe("research config", () => {
  it("keeps search disabled by default even if API keys exist", () => {
    const prevTavily = process.env.TAVILY_API_KEY;
    const prevSearch = process.env.SIGNAL_SEARCH_ENABLED;
    const prevNet = process.env.SIGNAL_ALLOW_PAID_SEARCH_NETWORK;
    process.env.TAVILY_API_KEY = "tvly-test-key";
    delete process.env.SIGNAL_SEARCH_ENABLED;
    delete process.env.SIGNAL_ALLOW_PAID_SEARCH;
    delete process.env.SIGNAL_ALLOW_PAID_SEARCH_NETWORK;
    try {
      const cfg = getResearchConfig();
      expect(cfg.searchEnabled).toBe(false);
      expect(cfg.allowPaidSearchNetwork).toBe(false);
      expect(cfg.envelope.searchLimitUsd).toBe(0);
      expect(cfg.envelope.inferenceLimitUsd).toBe(
        DEFAULT_BUDGET_ENVELOPE.inferenceLimitUsd,
      );
    } finally {
      if (prevTavily === undefined) delete process.env.TAVILY_API_KEY;
      else process.env.TAVILY_API_KEY = prevTavily;
      if (prevSearch === undefined) delete process.env.SIGNAL_SEARCH_ENABLED;
      else process.env.SIGNAL_SEARCH_ENABLED = prevSearch;
      if (prevNet === undefined) delete process.env.SIGNAL_ALLOW_PAID_SEARCH_NETWORK;
      else process.env.SIGNAL_ALLOW_PAID_SEARCH_NETWORK = prevNet;
    }
  });
});

describe("research planner", () => {
  it("adapts objectives for a central-bank event and seeks counterevidence", () => {
    const plan = createResearchPlan(FED_EVENT);
    expect(ResearchPlanSchema.parse(plan).eventId).toBe(FED_EVENT.eventId);
    expect(plan.objectives.some((o) => /official/i.test(o))).toBe(true);
    expect(plan.seekCounterevidence).toBe(true);
    expect(plan.queries.length).toBeGreaterThan(0);
    expect(plan.queries.length).toBeLessThanOrEqual(plan.maxQueries);
    expect(plan.queries.some((q) => /dispute|contradict|critic/i.test(q.text))).toBe(
      true,
    );
  });

  it("respects query bounds", () => {
    const plan = createResearchPlan(FED_EVENT, {
      bounds: { queriesPerStory: 2, resultsPerQuery: 3 },
    });
    expect(plan.queries.length).toBeLessThanOrEqual(2);
    expect(plan.maxQueries).toBe(2);
  });
});

describe("fixture provider", () => {
  it("returns deterministic matches without network", async () => {
    const provider = new FixtureResearchProvider();
    const health = await provider.health();
    expect(health.ok).toBe(true);
    const plan = createResearchPlan(FED_EVENT);
    const q = plan.queries[0]!;
    const out = await provider.search(q);
    expect(out.costUsd).toBe(0);
    expect(out.results.length).toBeGreaterThan(0);
    expect(out.results.every((r) => r.provider === "fixture")).toBe(true);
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
    expect(out.warnings[0]).toMatch(/SIGNAL_ALLOW_PAID_SEARCH_NETWORK/);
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
              published_date: "2026-03-15T00:00:00.000Z",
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
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(out.results).toHaveLength(1);
    expect(out.results[0]!.provider).toBe("tavily");
    expect(out.costUsd).toBeCloseTo(0.01);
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
              score: 0.8,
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
    });
    const out = await provider.search(
      {
        id: "q1",
        text: "fed rate cut disagreement",
        objective: "counterevidence",
        domainAllowlist: [],
        domainBlocklist: [],
        maxResults: 3,
      },
      { allowPaid: true },
    );
    expect(out.results).toHaveLength(1);
    expect(out.results[0]!.provider).toBe("exa");
  });

  it("factory defaults to fixture", () => {
    const p = createResearchProvider({
      config: getResearchConfig({ providerId: "fixture" }),
    });
    expect(p.id).toBe("fixture");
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
    expect(packet.eventId).toBe(FED_EVENT.eventId);
    expect(packet.documents.length).toBeGreaterThan(0);
    expect(packet.excerpts.every((e) => e.sourceDocumentId)).toBe(true);
    expect(packet.queriesExecuted.length).toBeGreaterThan(0);
    expect(packet.researchObjectives.length).toBeGreaterThan(0);
    expect(packet.coverageLabel).toBe("fixture");
    expect(["sufficient", "partial", "insufficient"]).toContain(
      packet.sufficiency,
    );
    expect(result.job.status === "completed" || result.job.status === "degraded").toBe(
      true,
    );
    expect(result.diagnostics.documentsRetrieved).toBe(packet.documents.length);

    const stored = await packetStore.getByPacketId(packet.packetId);
    expect(stored?.packetId).toBe(packet.packetId);

    const job = await jobStore.getByIdempotencyKey(result.job.idempotencyKey);
    expect(job?.jobKey).toBe(result.job.jobKey);
  });

  it("returns cache hit on second identical research", async () => {
    const cache = new MemoryResearchCacheStore();
    const packetStore = new MemoryEvidencePacketStore();
    const first = await researchEventWithFixture(FED_EVENT, { cache, packetStore });
    expect(first.packet.cacheHit).toBe(false);

    const second = await researchEventWithFixture(FED_EVENT, { cache, packetStore });
    expect(second.packet.cacheHit).toBe(true);
    expect(second.warnings).toContain("research_cache_hit");
    expect(second.diagnostics.cacheHitRates.research).toBe(1);
  });

  it("invalidates cache on material fingerprint change", async () => {
    const cache = new MemoryResearchCacheStore();
    const first = await researchEventWithFixture(FED_EVENT, { cache });
    const fps = first.packet.documents
      .map((d) => d.contentFingerprint)
      .filter((x): x is string => Boolean(x));
    expect(fps.length).toBeGreaterThan(0);

    const second = await researchEventWithFixture(FED_EVENT, {
      cache,
      incomingFingerprints: [...fps, "brand-new-material-fp"],
    });
    // After invalidation, research runs again (not a silent stale hit)
    expect(second.warnings).toContain("cache_invalidated_material_development");
    expect(shouldInvalidateForMaterialChange({
      cachedFingerprints: fps,
      incomingFingerprints: [...fps, "brand-new-material-fp"],
    })).toBe(true);
  });

  it("idempotency key replays completed jobs", async () => {
    const jobStore = new MemoryResearchJobStore();
    const packetStore = new MemoryEvidencePacketStore();
    const cache = new MemoryResearchCacheStore();
    // Bust cache between runs so idempotency path is exercised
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
    });
    expect(b.job.jobKey).toBe(a.job.jobKey);
    expect(b.warnings).toContain("research_job_idempotent_replay");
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
      }),
    });
    const result = await orch.researchEvent(FED_EVENT);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(result.packet.documents.length).toBe(0);
    expect(result.warnings.some((w) => /search_budget_disabled|empty/.test(w))).toBe(
      true,
    );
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
    const c = buildResearchCacheKey({
      eventId: "e1",
      objectives: ["a", "b"],
      providerConfigHash: "p2",
    });
    expect(a).not.toBe(b);
    expect(a).not.toBe(c);
  });
});
