import {
  emptyEvidencePacket,
  emptyDiagnosticsFunnel,
  type DiagnosticsFunnel,
  type EvidencePacket,
  type ResearchJob,
  type ResearchPlan,
  type ResearchProvider,
  type ResearchQuery,
  type ResearchResult,
  ResearchJobSchema,
} from "@signal/domain";
import { contentHash } from "@signal/domain";
import { ResearchBudgetTracker } from "./budgets.js";
import {
  buildResearchCacheKey,
  hashProviderConfig,
  shouldInvalidateForMaterialChange,
  type ResearchCacheStore,
  MemoryResearchCacheStore,
} from "./cache.js";
import {
  getResearchConfig,
  RESEARCH_WORKFLOW_VERSION,
  type ResearchRuntimeConfig,
} from "./config.js";
import {
  worstCaseHealthReserveUsd,
  worstCaseSearchReserveUsd,
} from "./cost-estimates.js";
import { MemoryCostLedgerStore, type CostLedgerStore } from "./ledger.js";
import { buildEvidencePacket, type BuiltQueryRecord } from "./packet.js";
import {
  createResearchPlan,
  type ResearchEventInput,
} from "./planner.js";
import { DisabledResearchProvider } from "./providers/disabled.js";
import { FixtureResearchProvider } from "./providers/fixture.js";
import type { SearchOutcome } from "./providers/search-outcome.js";
import {
  MemoryEvidencePacketStore,
  MemoryResearchJobStore,
  type EvidencePacketStore,
  type ResearchJobStore,
} from "./store.js";

export type OrchestratorCacheStore = ResearchCacheStore & {
  lookupLive?(input: Parameters<typeof buildResearchCacheKey>[0] & {
    freshnessWindowMs?: number;
  }): ReturnType<MemoryResearchCacheStore["lookupLive"]>;
};

export interface ResearchOrchestratorOptions {
  provider: ResearchProvider;
  config?: ResearchRuntimeConfig;
  cache?: OrchestratorCacheStore;
  packetStore?: EvidencePacketStore;
  jobStore?: ResearchJobStore;
  /** Shared durable spend ledger — concurrent jobs must share one store/tracker. */
  budgetTracker?: ResearchBudgetTracker;
  costLedger?: CostLedgerStore;
  /** Incoming source fingerprints for material-change invalidation. */
  incomingFingerprints?: string[];
  freshnessWindowMs?: number;
  editionId?: string;
  /** Fixture vs live — included in research cache keys to prevent cross-mode reuse. */
  editionMode?: "fixture" | "live";
}

export interface ResearchOrchestrationResult {
  job: ResearchJob;
  packet: EvidencePacket;
  warnings: string[];
  diagnostics: Pick<
    DiagnosticsFunnel,
    | "researchQueriesExecuted"
    | "documentsRetrieved"
    | "primarySourceCoverageCount"
    | "evidenceSufficiency"
    | "searchUsage"
    | "cacheHitRates"
    | "stageLatencyMs"
  >;
}

function idempotencyKey(
  eventId: string,
  plan: ResearchPlan,
  providerId: string,
): string {
  return contentHash([
    eventId,
    plan.workflowVersion,
    providerId,
    ...plan.objectives,
    ...plan.queries.map((q) => q.text),
  ]);
}

function jobKey(eventId: string, idem: string): string {
  return `rj_${contentHash([eventId, idem]).slice(0, 16)}`;
}

function dedupeResults(results: ResearchResult[]): ResearchResult[] {
  const seen = new Set<string>();
  const out: ResearchResult[] = [];
  for (const r of results) {
    if (seen.has(r.url)) continue;
    seen.add(r.url);
    out.push(r);
  }
  return out;
}

function asSearchOutcome(raw: {
  results: ResearchResult[];
  costUsd: number;
  warnings: string[];
  attempts?: number;
  billingHint?: SearchOutcome["billingHint"];
}): SearchOutcome {
  return {
    results: raw.results,
    costUsd: raw.costUsd,
    warnings: raw.warnings,
    attempts: raw.attempts ?? 1,
    billingHint: raw.billingHint ?? (raw.costUsd > 0 ? "confirmed" : "failed_no_charge"),
  };
}

function assessNeedsFollowUp(packet: EvidencePacket, plan: ResearchPlan): boolean {
  if (packet.sufficiency === "degraded") return false;
  if (!packet.primarySourceCoverage) return true;
  if (plan.seekCounterevidence && packet.conflictingEvidence.length === 0) {
    return true;
  }
  return packet.independentSourceCount < 2;
}

function followUpQueries(
  event: ResearchEventInput,
  plan: ResearchPlan,
  packet: EvidencePacket,
  maxResults: number,
): ResearchQuery[] {
  const queries: ResearchQuery[] = [];
  const base = event.title;
  if (!packet.primarySourceCoverage) {
    queries.push({
      id: `q_fu_primary_${contentHash([event.eventId, "primary"]).slice(0, 8)}`,
      text: `${base} official primary source document`,
      objective: "Follow-up: locate primary source",
      domainAllowlist: [],
      domainBlocklist: [],
      maxResults,
    });
  }
  if (plan.seekCounterevidence && packet.conflictingEvidence.length === 0) {
    queries.push({
      id: `q_fu_conflict_${contentHash([event.eventId, "conflict"]).slice(0, 8)}`,
      text: `${base} criticism OR rebuttal OR alternative explanation`,
      objective: "Follow-up: conflicting evidence",
      domainAllowlist: [],
      domainBlocklist: [],
      maxResults,
    });
  }
  // Lab / depth-directed: chase unanswered questions when evidence is still thin.
  if (
    packet.unresolvedQuestions.length > 0 &&
    (packet.sufficiency === "insufficient" ||
      packet.sufficiency === "partial" ||
      packet.historicalContext.length === 0)
  ) {
    const gap = packet.unresolvedQuestions[0] ?? "open questions";
    queries.push({
      id: `q_fu_gap_${contentHash([event.eventId, gap]).slice(0, 8)}`,
      text: `${base} ${gap}`.slice(0, 220),
      objective: "Follow-up: answer outstanding evidence gap",
      domainAllowlist: [],
      domainBlocklist: [],
      maxResults,
    });
  }
  if (
    plan.objectives.some((o) => /historical context/i.test(o)) &&
    packet.historicalContext.length === 0
  ) {
    queries.push({
      id: `q_fu_hist_${contentHash([event.eventId, "hist"]).slice(0, 8)}`,
      text: `${base} historical background prior episode`,
      objective: "Follow-up: historical context",
      domainAllowlist: [],
      domainBlocklist: [],
      maxResults,
    });
  }
  return queries.slice(0, 2);
}

function isLiveCacheEntry(
  entry: ReturnType<OrchestratorCacheStore["get"]>,
  freshnessWindowMs: number,
): boolean {
  if (!entry || entry.invalidatedAt) return false;
  if (!freshnessWindowMs || freshnessWindowMs <= 0) return true;
  const created = Date.parse(entry.createdAt);
  if (!Number.isFinite(created)) return false;
  return Date.now() - created <= freshnessWindowMs;
}

/**
 * Bounded research orchestrator.
 * Terminates on query/doc/iteration/duration/spend limits — never an open browsing loop.
 */
export class ResearchOrchestrator {
  private readonly provider: ResearchProvider;

  /** Live research provider backing this orchestrator (Lab V2 tool host). */
  getProvider(): ResearchProvider {
    return this.provider;
  }
  private readonly config: ResearchRuntimeConfig;
  private readonly cache: OrchestratorCacheStore;
  private readonly packetStore: EvidencePacketStore;
  private readonly jobStore: ResearchJobStore;
  private readonly budget: ResearchBudgetTracker;
  private readonly incomingFingerprints: string[];
  private readonly freshnessWindowMs: number;
  private readonly editionMode: "fixture" | "live";

  constructor(opts: ResearchOrchestratorOptions) {
    this.provider = opts.provider;
    this.config = opts.config ?? getResearchConfig();
    this.cache = opts.cache ?? new MemoryResearchCacheStore();
    this.packetStore = opts.packetStore ?? new MemoryEvidencePacketStore();
    this.jobStore = opts.jobStore ?? new MemoryResearchJobStore();
    this.budget =
      opts.budgetTracker ??
      new ResearchBudgetTracker(
        this.config.envelope,
        opts.costLedger ?? new MemoryCostLedgerStore(),
      );
    this.incomingFingerprints = opts.incomingFingerprints ?? [];
    this.freshnessWindowMs = opts.freshnessWindowMs ?? 0;
    this.editionMode = opts.editionMode ?? "fixture";
  }

  async researchEvent(
    event: ResearchEventInput,
    planOverride?: ResearchPlan,
  ): Promise<ResearchOrchestrationResult> {
    const started = Date.now();
    const warnings: string[] = [];
    const plan =
      planOverride ??
      createResearchPlan(event, { bounds: this.config.bounds });

    const providerConfigHash = hashProviderConfig({
      providerId: this.provider.id,
      searchEnabled: this.config.searchEnabled,
      searchLimitUsd: this.config.searchLimitUsd,
      editionMode: this.editionMode,
    });

    let cacheInvalidated = false;
    const incomingFingerprints =
      event.contentFingerprints?.length
        ? event.contentFingerprints
        : this.incomingFingerprints;

    // Material-change invalidation against prior cache snapshots for this event
    if (incomingFingerprints.length > 0) {
      for (const prior of this.cache.listForEvent(event.eventId)) {
        if (
          shouldInvalidateForMaterialChange({
            cachedFingerprints: prior.contentFingerprints,
            incomingFingerprints,
          })
        ) {
          this.cache.invalidate(prior.cacheKey, "material_development");
          cacheInvalidated = true;
          warnings.push("cache_invalidated_material_development");
        }
      }
    }

    const cacheKeyInput = {
      eventId: event.eventId,
      objectives: plan.objectives,
      workflowVersion: plan.workflowVersion,
      providerConfigHash,
      freshnessWindowMs: this.freshnessWindowMs,
      editionMode: this.editionMode,
    };
    const cacheKey = buildResearchCacheKey(cacheKeyInput);

    // Prefer freshness-aware lookup; never fall back to a stale get() via `??`
    // when lookupLive intentionally returns null for expiry.
    const lookup = this.cache.lookupLive
      ? this.cache.lookupLive(cacheKeyInput)
      : this.cache.get(cacheKey);

    if (isLiveCacheEntry(lookup, this.freshnessWindowMs)) {
      const cachedPacket = {
        ...lookup!.packet,
        cacheHit: true,
      };
      await this.packetStore.upsert(cachedPacket);
      const idem = idempotencyKey(event.eventId, plan, this.provider.id);
      const job = await this.jobStore.upsertByIdempotency(
        ResearchJobSchema.parse({
          jobKey: jobKey(event.eventId, idem),
          eventId: event.eventId,
          status: "completed",
          plan,
          iteration: 0,
          idempotencyKey: idem,
          startedAt: new Date(started).toISOString(),
          finishedAt: new Date().toISOString(),
          cacheHit: true,
          costUsd: 0,
          latencyMs: Date.now() - started,
        }),
      );
      return {
        job,
        packet: cachedPacket,
        warnings: [...warnings, "research_cache_hit"],
        diagnostics: this.toDiagnostics(cachedPacket, 0, Date.now() - started, true),
      };
    }

    if (lookup?.invalidatedAt) {
      cacheInvalidated = true;
    }

    // Freshness expired or missing live cache → do NOT replay stale completed jobs.
    const idem = idempotencyKey(event.eventId, plan, this.provider.id);
    const existing = await this.jobStore.getByIdempotencyKey(idem);
    const canReplayIdempotent =
      existing &&
      (existing.status === "completed" || existing.status === "degraded") &&
      !cacheInvalidated &&
      isLiveCacheEntry(this.cache.get(cacheKey), this.freshnessWindowMs);

    if (canReplayIdempotent) {
      const priorPackets = await this.packetStore.listByEventId(event.eventId);
      const prior = priorPackets[priorPackets.length - 1];
      if (prior) {
        return {
          job: existing!,
          packet: prior,
          warnings: [...warnings, "research_job_idempotent_replay"],
          diagnostics: this.toDiagnostics(
            prior,
            prior.queriesExecuted.length,
            existing!.latencyMs,
            existing!.cacheHit,
          ),
        };
      }
    }

    if (cacheInvalidated && existing) {
      warnings.push("idempotency_bypass_stale_cache");
    }

    let job = await this.jobStore.upsertByIdempotency(
      ResearchJobSchema.parse({
        jobKey: existing?.jobKey ?? jobKey(event.eventId, idem),
        eventId: event.eventId,
        status: "running",
        plan,
        iteration: 0,
        idempotencyKey: idem,
        startedAt: new Date(started).toISOString(),
        cacheHit: false,
        costUsd: 0,
        latencyMs: 0,
      }),
    );
    // Force update when reusing idempotency key after invalidation
    if (existing) {
      await this.jobStore.update(
        ResearchJobSchema.parse({
          ...job,
          status: "running",
          startedAt: new Date(started).toISOString(),
          finishedAt: undefined,
          error: undefined,
          cacheHit: false,
        }),
      );
      job = (await this.jobStore.getByJobKey(job.jobKey)) ?? job;
    }

    const isFixture = this.provider instanceof FixtureResearchProvider;
    const isDisabled = this.provider instanceof DisabledResearchProvider;
    const allowPaid =
      this.config.searchEnabled &&
      !isFixture &&
      !isDisabled &&
      this.provider.id !== "none" &&
      this.provider.id !== "manual";

    const queryRecords: BuiltQueryRecord[] = [];
    let totalCost = 0;
    let queriesExecuted = 0;
    let documents = 0;
    let iteration = 0;
    let timedOut = false;
    let forceDegraded = isDisabled;

    if (isDisabled) {
      const health = await this.provider.health();
      warnings.push(`provider_disabled:${health.error ?? this.provider.id}`);
    }

    const runQueries = async (queries: ResearchQuery[]) => {
      for (const query of queries) {
        if (Date.now() - started > plan.maxDurationMs) {
          timedOut = true;
          warnings.push("research_duration_limit");
          return;
        }
        if (queriesExecuted >= plan.maxQueries) {
          warnings.push("research_query_limit");
          return;
        }
        if (documents >= plan.maxDocuments) {
          warnings.push("research_document_limit");
          return;
        }

        if (!allowPaid && !isFixture) {
          warnings.push(
            "search_budget_disabled:Paid search requires explicit opt-in.",
          );
          forceDegraded = true;
          return;
        }

        const reserveUsd = isFixture
          ? 0
          : worstCaseSearchReserveUsd(
              this.provider.id,
              this.config.maxRetries,
            );

        const reservation = await this.budget.reserve({
          stage: "search",
          estimatedUsd: reserveUsd,
          provider: this.provider.id,
          eventId: event.eventId,
          jobKey: job.jobKey,
          notes: `search:${query.id}`,
        });
        if (!reservation.ok) {
          warnings.push(
            `search_budget_${reservation.code}:${reservation.reason}`,
          );
          forceDegraded = true;
          return;
        }

        const searchOpts = {
          allowPaid,
          timeoutMs: this.config.defaultTimeoutMs,
        };
        let outcome: SearchOutcome;
        try {
          outcome = asSearchOutcome(
            await this.provider.search(query, searchOpts),
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          outcome = {
            results: [],
            costUsd: reserveUsd,
            warnings: [`search_exception:${msg}`],
            attempts: 1,
            billingHint: "failed_unknown",
          };
        }

        for (const w of outcome.warnings) warnings.push(w);

        await this.budget.settle({
          reservation: reservation.reservation,
          outcome: outcome.billingHint,
          actualUsd: outcome.costUsd,
          notes: `attempts:${outcome.attempts}`,
        });
        totalCost += outcome.costUsd;

        // Do not apply results when billing failed with uncertainty and zero results
        // — still OK to apply successful confirmed results.
        if (
          outcome.results.length === 0 &&
          (outcome.billingHint === "failed_unknown" ||
            outcome.billingHint === "credits_exhausted" ||
            outcome.billingHint === "rate_limited")
        ) {
          forceDegraded = true;
        }

        const deduped = dedupeResults(outcome.results).slice(
          0,
          this.config.bounds.resultsPerQuery,
        );
        const room = Math.max(0, plan.maxDocuments - documents);
        const capped = deduped.slice(0, room);
        queryRecords.push({ query, results: capped });
        queriesExecuted += 1;
        documents += capped.length;
      }
    };

    // Health check: potentially billable for paid providers — reserve first.
    if (allowPaid) {
      const healthReserve = worstCaseHealthReserveUsd(this.provider.id);
      const healthRes = await this.budget.reserve({
        stage: "search",
        estimatedUsd: healthReserve,
        provider: this.provider.id,
        eventId: event.eventId,
        jobKey: job.jobKey,
        notes: "healthcheck",
      });
      if (!healthRes.ok) {
        warnings.push(`search_budget_${healthRes.code}:${healthRes.reason}`);
        forceDegraded = true;
      } else {
        const health = await this.provider.health();
        const healthOutcome = health.ok
          ? ("confirmed" as const)
          : health.creditsExhausted
            ? ("credits_exhausted" as const)
            : health.rateLimited
              ? ("rate_limited" as const)
              : ("failed_unknown" as const);
        await this.budget.settle({
          reservation: healthRes.reservation,
          outcome: healthOutcome,
          actualUsd: health.ok || !health.ok ? healthReserve : healthReserve,
          notes: health.ok ? "health_ok" : `health_fail:${health.error ?? ""}`,
        });
        if (!health.ok) {
          warnings.push(`provider_unhealthy:${health.error ?? "unknown"}`);
          totalCost += healthReserve;
          forceDegraded = true;
        } else {
          totalCost += healthReserve;
        }
      }
    } else if (isFixture) {
      const health = await this.provider.health();
      if (!health.ok) {
        warnings.push(`provider_unhealthy:${health.error ?? "unknown"}`);
        forceDegraded = true;
      }
    }

    if (!forceDegraded || isFixture) {
      await runQueries(plan.queries.slice(0, plan.maxQueries));
    }

    const fixtureProvider = isFixture
      ? (this.provider as FixtureResearchProvider)
      : undefined;

    let packet = buildEvidencePacket({
      packetId: `pkt_${contentHash([event.eventId, idem]).slice(0, 16)}`,
      eventId: event.eventId,
      durableEventKey: event.durableEventKey,
      plan,
      queryRecords,
      researchCostUsd: totalCost,
      researchLatencyMs: Date.now() - started,
      cacheHit: false,
      fixtureProvider,
      contextCharBudget: this.config.bounds.contextChars,
      forceDegraded,
    });

    // Limited follow-up iteration
    while (
      !forceDegraded &&
      iteration + 1 < plan.maxIterations &&
      !timedOut &&
      assessNeedsFollowUp(packet, plan) &&
      queriesExecuted < plan.maxQueries &&
      documents < plan.maxDocuments &&
      Date.now() - started <= plan.maxDurationMs
    ) {
      iteration += 1;
      const fu = followUpQueries(
        event,
        plan,
        packet,
        this.config.bounds.resultsPerQuery,
      );
      if (fu.length === 0) break;
      await runQueries(fu);
      packet = buildEvidencePacket({
        packetId: packet.packetId,
        eventId: event.eventId,
        durableEventKey: event.durableEventKey,
        plan,
        queryRecords,
        researchCostUsd: totalCost,
        researchLatencyMs: Date.now() - started,
        cacheHit: false,
        fixtureProvider,
        contextCharBudget: this.config.bounds.contextChars,
        forceDegraded,
      });
    }

    const status =
      forceDegraded ||
      packet.sufficiency === "degraded" ||
      packet.documents.length === 0
        ? "degraded"
        : "completed";

    if (packet.documents.length === 0) {
      packet = {
        ...emptyEvidencePacket({
          packetId: packet.packetId,
          eventId: event.eventId,
          createdAt: packet.createdAt,
          coverageLabel: "discovery_only",
        }),
        researchObjectives: plan.objectives,
        queriesExecuted: packet.queriesExecuted,
        unresolvedQuestions: [
          ...packet.unresolvedQuestions,
          "Research produced no permitted documents.",
        ],
        researchCostUsd: totalCost,
        researchLatencyMs: Date.now() - started,
        workflowVersion: plan.workflowVersion ?? RESEARCH_WORKFLOW_VERSION,
        sufficiency: "degraded",
        coverageLabel: "discovery_only",
      };
      warnings.push("empty_evidence_packet");
    }

    job = ResearchJobSchema.parse({
      ...job,
      status,
      iteration,
      finishedAt: new Date().toISOString(),
      costUsd: totalCost,
      latencyMs: Date.now() - started,
      error: status === "degraded" ? warnings.slice(0, 3).join("; ") : undefined,
    });
    await this.jobStore.update(job);
    await this.packetStore.upsert(packet);

    // Prefer durable incoming article fingerprints for cross-edition invalidation;
    // fall back to retrieved document fingerprints when articles are unavailable.
    const fingerprints =
      incomingFingerprints.length > 0
        ? incomingFingerprints
        : packet.documents
            .map((d) => d.contentFingerprint)
            .filter((x): x is string => Boolean(x));

    // Only cache non-empty successful-ish packets; still soft-write degraded empty for audit? skip empty.
    if (packet.documents.length > 0) {
      this.cache.put({
        cacheKey,
        eventId: event.eventId,
        workflowVersion: plan.workflowVersion,
        providerConfigHash,
        packet,
        contentFingerprints: fingerprints,
        createdAt: new Date().toISOString(),
      });
    }

    return {
      job,
      packet,
      warnings,
      diagnostics: this.toDiagnostics(
        packet,
        queriesExecuted,
        Date.now() - started,
        false,
      ),
    };
  }

  private toDiagnostics(
    packet: EvidencePacket,
    queriesExecuted: number,
    latencyMs: number,
    cacheHit: boolean,
  ) {
    const base = emptyDiagnosticsFunnel();
    return {
      researchQueriesExecuted: queriesExecuted || packet.queriesExecuted.length,
      documentsRetrieved: packet.documents.length,
      primarySourceCoverageCount: packet.primarySourceCoverage ? 1 : 0,
      evidenceSufficiency: [
        { eventId: packet.eventId, sufficiency: packet.sufficiency },
      ],
      searchUsage: {
        provider: this.provider.id,
        queries: queriesExecuted || packet.queriesExecuted.length,
        cacheHits: cacheHit ? 1 : 0,
      },
      cacheHitRates: {
        ...base.cacheHitRates,
        research: cacheHit ? 1 : 0,
      },
      stageLatencyMs: {
        ...base.stageLatencyMs,
        research: latencyMs,
      },
    };
  }
}

/** Convenience helper for fixture-backed CI research. */
export async function researchEventWithFixture(
  event: ResearchEventInput,
  opts?: Partial<ResearchOrchestratorOptions>,
): Promise<ResearchOrchestrationResult> {
  const provider = new FixtureResearchProvider();
  const config = getResearchConfig({
    providerId: "fixture",
    searchEnabled: false,
    allowPaidSearchNetwork: false,
    ...(opts?.config ?? {}),
  });
  const orch = new ResearchOrchestrator({
    provider,
    config,
    cache: opts?.cache ?? new MemoryResearchCacheStore(),
    packetStore: opts?.packetStore,
    jobStore: opts?.jobStore,
    budgetTracker: opts?.budgetTracker,
    costLedger: opts?.costLedger,
    incomingFingerprints: opts?.incomingFingerprints,
    freshnessWindowMs: opts?.freshnessWindowMs,
  });
  return orch.researchEvent(event);
}
