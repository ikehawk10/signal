import {
  assertStageBudget,
  ResearchJobSchema,
  emptyEvidencePacket,
  emptyDiagnosticsFunnel,
  type DiagnosticsFunnel,
  type EvidencePacket,
  type ResearchJob,
  type ResearchPlan,
  type ResearchProvider,
  type ResearchQuery,
  type ResearchResult,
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
import { buildEvidencePacket, type BuiltQueryRecord } from "./packet.js";
import {
  createResearchPlan,
  type ResearchEventInput,
} from "./planner.js";
import { FixtureResearchProvider } from "./providers/fixture.js";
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
  /** Incoming source fingerprints for material-change invalidation. */
  incomingFingerprints?: string[];
  freshnessWindowMs?: number;
  editionId?: string;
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

function assessNeedsFollowUp(packet: EvidencePacket, plan: ResearchPlan): boolean {
  if (packet.sufficiency === "sufficient") return false;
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
  return queries.slice(0, 2);
}

/**
 * Bounded research orchestrator.
 * Terminates on query/doc/iteration/duration/spend limits — never an open browsing loop.
 */
export class ResearchOrchestrator {
  private readonly provider: ResearchProvider;
  private readonly config: ResearchRuntimeConfig;
  private readonly cache: OrchestratorCacheStore;
  private readonly packetStore: EvidencePacketStore;
  private readonly jobStore: ResearchJobStore;
  private readonly incomingFingerprints: string[];
  private readonly freshnessWindowMs: number;

  constructor(opts: ResearchOrchestratorOptions) {
    this.provider = opts.provider;
    this.config = opts.config ?? getResearchConfig();
    this.cache = opts.cache ?? new MemoryResearchCacheStore();
    this.packetStore = opts.packetStore ?? new MemoryEvidencePacketStore();
    this.jobStore = opts.jobStore ?? new MemoryResearchJobStore();
    this.incomingFingerprints = opts.incomingFingerprints ?? [];
    this.freshnessWindowMs = opts.freshnessWindowMs ?? 0;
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
    });

    // Material-change invalidation against prior cache snapshots for this event
    if (this.incomingFingerprints.length > 0) {
      for (const prior of this.cache.listForEvent(event.eventId)) {
        if (
          shouldInvalidateForMaterialChange({
            cachedFingerprints: prior.contentFingerprints,
            incomingFingerprints: this.incomingFingerprints,
          })
        ) {
          this.cache.invalidate(prior.cacheKey, "material_development");
          warnings.push("cache_invalidated_material_development");
        }
      }
    }

    const cacheKey = buildResearchCacheKey({
      eventId: event.eventId,
      objectives: plan.objectives,
      workflowVersion: plan.workflowVersion,
      providerConfigHash,
    });

    const lookup =
      this.cache.lookupLive?.({
        eventId: event.eventId,
        objectives: plan.objectives,
        workflowVersion: plan.workflowVersion,
        providerConfigHash,
        freshnessWindowMs: this.freshnessWindowMs,
      }) ?? this.cache.get(cacheKey);

    if (lookup && !lookup.invalidatedAt) {
      const cachedPacket = {
        ...lookup.packet,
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

    const idem = idempotencyKey(event.eventId, plan, this.provider.id);
    const existing = await this.jobStore.getByIdempotencyKey(idem);
    if (
      existing &&
      (existing.status === "completed" || existing.status === "degraded")
    ) {
      const priorPackets = await this.packetStore.listByEventId(event.eventId);
      const prior = priorPackets[priorPackets.length - 1];
      if (prior) {
        return {
          job: existing,
          packet: prior,
          warnings: [...warnings, "research_job_idempotent_replay"],
          diagnostics: this.toDiagnostics(
            prior,
            prior.queriesExecuted.length,
            existing.latencyMs,
            existing.cacheHit,
          ),
        };
      }
    }

    let job = await this.jobStore.upsertByIdempotency(
      ResearchJobSchema.parse({
        jobKey: jobKey(event.eventId, idem),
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

    const budget = new ResearchBudgetTracker(this.config.envelope);
    const allowPaid =
      this.config.searchEnabled && this.provider.id !== "fixture";
    const queryRecords: BuiltQueryRecord[] = [];
    let totalCost = 0;
    let queriesExecuted = 0;
    let documents = 0;
    let iteration = 0;
    let timedOut = false;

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

        // Pre-flight budget gate for paid providers (ledger write happens after success).
        const estimated =
          this.provider.id === "fixture" || this.provider.id === "none"
            ? 0
            : 0.01;
        if (!allowPaid && this.provider.id !== "fixture") {
          warnings.push(
            "search_budget_disabled:Paid search requires explicit opt-in.",
          );
          return;
        }
        if (allowPaid && estimated > 0) {
          const gate = assertStageBudget({
            stage: "search",
            estimatedUsd: estimated,
            envelope: this.config.envelope,
            spentUsd: budget.spentUsd("search"),
          });
          if (!gate.ok) {
            warnings.push(`search_budget_${gate.code}:${gate.reason}`);
            return;
          }
        }

        const searchOpts = {
          allowPaid,
          timeoutMs: this.config.defaultTimeoutMs,
        };
        const outcome = await this.provider.search(query, searchOpts);
        for (const w of outcome.warnings) warnings.push(w);

        if (outcome.costUsd > 0) {
          const paidAuth = budget.authorize({
            stage: "search",
            estimatedUsd: outcome.costUsd,
            provider: this.provider.id,
            eventId: event.eventId,
            jobKey: job.jobKey,
            notes: query.id,
          });
          if (!paidAuth.ok) {
            warnings.push(`search_budget_${paidAuth.code}:${paidAuth.reason}`);
            // Do not apply results we cannot afford — stop without recording them.
            return;
          }
          totalCost += outcome.costUsd;
        }

        const deduped = dedupeResults(outcome.results).slice(
          0,
          this.config.bounds.resultsPerQuery,
        );
        // Cap documents across the job
        const room = Math.max(0, plan.maxDocuments - documents);
        const capped = deduped.slice(0, room);
        queryRecords.push({ query, results: capped });
        queriesExecuted += 1;
        documents += capped.length;
      }
    };

    // Health check only when paid search is enabled — never probe paid APIs otherwise.
    if (allowPaid || this.provider.id === "fixture") {
      const health = await this.provider.health();
      if (!health.ok && this.provider.id !== "fixture") {
        warnings.push(`provider_unhealthy:${health.error ?? "unknown"}`);
      }
    }

    await runQueries(plan.queries.slice(0, plan.maxQueries));

    const fixtureProvider =
      this.provider instanceof FixtureResearchProvider
        ? this.provider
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
    });

    // Limited follow-up iteration
    while (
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
      });
    }

    const status =
      packet.sufficiency === "degraded" ||
      (packet.documents.length === 0 && warnings.length > 0)
        ? "degraded"
        : packet.documents.length === 0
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
        sufficiency: status === "degraded" ? "degraded" : "insufficient",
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

    const fingerprints = packet.documents
      .map((d) => d.contentFingerprint)
      .filter((x): x is string => Boolean(x));

    this.cache.put({
      cacheKey,
      eventId: event.eventId,
      workflowVersion: plan.workflowVersion,
      providerConfigHash,
      packet,
      contentFingerprints: fingerprints,
      createdAt: new Date().toISOString(),
    });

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
    incomingFingerprints: opts?.incomingFingerprints,
    freshnessWindowMs: opts?.freshnessWindowMs,
  });
  return orch.researchEvent(event);
}
