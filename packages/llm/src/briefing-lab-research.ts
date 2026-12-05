/**
 * Briefing Lab research readiness, diagnostics, and atomic checkpoints.
 * Lab-only — does not change production Briefing/Horizon research wiring.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  EvidencePacketSchema,
  LabStoryResearchOutcomeSchema,
  LabStorySchema,
  hasUsableEvidence,
  type EvidencePacket,
  type LabStory,
  type LabStoryResearchOutcome,
  type ResearchProvider,
} from "@signal/domain";
import { BriefingLabStageError } from "./briefing-lab-errors.js";
import {
  createResearchProvider,
  FileResearchCacheStore,
  MemoryEvidencePacketStore,
  MemoryResearchJobStore,
  ResearchOrchestrator,
  worstCaseHealthReserveUsd,
  worstCaseSearchReserveUsd,
  type CostLedgerStore,
  type ResearchRuntimeConfig,
} from "./research/index.js";
import { DisabledResearchProvider } from "./research/providers/disabled.js";
import { FixtureResearchProvider } from "./research/providers/fixture.js";
import type { ResearchBudgetTracker } from "./research/budgets.js";
import type { LabCombinedBudget } from "./briefing-lab-budget.js";
import { signalDataDir } from "./paths.js";

export function atomicWriteJson(filePath: string, value: unknown): void {
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(tmp, filePath);
}

export function readJsonIfExists<T>(filePath: string): T | null {
  if (!existsSync(filePath)) return null;
  try {
    return JSON.parse(readFileSync(filePath, "utf8")) as T;
  } catch {
    return null;
  }
}

export class LabCheckpointStore {
  readonly root: string;
  constructor(outDir: string) {
    this.root = resolve(outDir, "checkpoints");
    mkdirSync(resolve(this.root, "research"), { recursive: true });
    mkdirSync(resolve(this.root, "inference"), { recursive: true });
  }

  researchPath(storyId: string): string {
    return resolve(this.root, "research", `${sanitizeId(storyId)}.json`);
  }

  inferencePath(stageKey: string): string {
    return resolve(this.root, "inference", `${sanitizeId(stageKey)}.json`);
  }

  partialPath(): string {
    return resolve(this.root, "..", "lab-partial.json");
  }

  writeResearchPacket(
    storyId: string,
    packet: EvidencePacket,
    outcome: LabStoryResearchOutcome,
  ): void {
    atomicWriteJson(this.researchPath(storyId), {
      storyId,
      savedAt: new Date().toISOString(),
      outcome,
      packet,
    });
  }

  loadResearchPacket(storyId: string): {
    packet: EvidencePacket;
    outcome: LabStoryResearchOutcome;
  } | null {
    const raw = readJsonIfExists<{
      packet?: unknown;
      outcome?: unknown;
    }>(this.researchPath(storyId));
    if (!raw) return null;
    const packet = EvidencePacketSchema.safeParse(raw.packet);
    const outcome = LabStoryResearchOutcomeSchema.safeParse(raw.outcome);
    if (!packet.success || !outcome.success) return null;
    return { packet: packet.data, outcome: outcome.data };
  }

  writeInferenceStory(storyId: string, story: LabStory): void {
    atomicWriteJson(this.inferencePath(`synthesis:${storyId}`), {
      stage: "synthesis",
      storyId,
      savedAt: new Date().toISOString(),
      story,
    });
  }

  loadInferenceStory(storyId: string): LabStory | null {
    const raw = readJsonIfExists<{ story?: unknown }>(
      this.inferencePath(`synthesis:${storyId}`),
    );
    if (!raw) return null;
    const parsed = LabStorySchema.safeParse(raw.story);
    return parsed.success ? parsed.data : null;
  }

  writeInferenceStage(stageKey: string, payload: unknown): void {
    atomicWriteJson(this.inferencePath(stageKey), {
      stage: stageKey,
      savedAt: new Date().toISOString(),
      payload,
    });
  }

  loadInferenceStage<T>(stageKey: string): T | null {
    const raw = readJsonIfExists<{ payload?: T }>(this.inferencePath(stageKey));
    return raw?.payload ?? null;
  }

  writePartial(payload: Record<string, unknown>): void {
    atomicWriteJson(this.partialPath(), {
      ...payload,
      updatedAt: new Date().toISOString(),
    });
  }
}

function sanitizeId(id: string): string {
  return id.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 180);
}

export interface LabResearchReadiness {
  ready: boolean;
  providerId: string;
  providerArmed: boolean;
  canFundLiveSearch: boolean;
  healthOk?: boolean;
  notes: string[];
  provider: ResearchProvider | null;
  minLiveSearchNeedUsd: number;
  readinessSearchSpendUsd: number;
}

/**
 * Configuration precedence (confirmed):
 * 1. Process env already set (shell / CI / founder command) wins.
 * 2. Root `.env` / `.env.local` fill only unset keys via loadRootEnv.
 * 3. getResearchConfig() defaults: provider `fixture`, search off, network off.
 */
export function inspectLabPaidSearchConfig(cfg: ResearchRuntimeConfig): {
  providerId: string;
  searchEnabled: boolean;
  allowPaidSearchNetwork: boolean;
  hasTavilyKey: boolean;
  hasExaKey: boolean;
  liveProviderSelected: boolean;
  notes: string[];
} {
  const liveProviderSelected =
    cfg.providerId === "tavily" || cfg.providerId === "exa";
  const notes: string[] = [
    `research_provider:${cfg.providerId}`,
    `search_enabled:${cfg.searchEnabled}`,
    `allow_paid_search_network:${cfg.allowPaidSearchNetwork}`,
    `tavily_key:${cfg.tavilyApiKey ? "present" : "missing"}`,
    `exa_key:${cfg.exaApiKey ? "present" : "missing"}`,
  ];
  return {
    providerId: cfg.providerId,
    searchEnabled: cfg.searchEnabled,
    allowPaidSearchNetwork: cfg.allowPaidSearchNetwork,
    hasTavilyKey: Boolean(cfg.tavilyApiKey),
    hasExaKey: Boolean(cfg.exaApiKey),
    liveProviderSelected,
    notes,
  };
}

export function armLabLiveResearchProvider(
  cfg: ResearchRuntimeConfig,
): {
  provider: ResearchProvider;
  armed: boolean;
  reason?: string;
} {
  const provider = createResearchProvider({
    providerId: cfg.providerId,
    config: cfg,
  });
  if (provider instanceof DisabledResearchProvider) {
    return {
      provider,
      armed: false,
      reason: `Live research provider disabled: ${cfg.providerId}`,
    };
  }
  if (provider instanceof FixtureResearchProvider) {
    return {
      provider,
      armed: false,
      reason:
        'SIGNAL_RESEARCH_PROVIDER resolves to "fixture" — refusing silent fixture fallback on paid Lab search.',
    };
  }
  if (cfg.providerId !== "tavily" && cfg.providerId !== "exa") {
    return {
      provider,
      armed: false,
      reason: `Paid Lab search requires SIGNAL_RESEARCH_PROVIDER=tavily|exa (got "${cfg.providerId}").`,
    };
  }
  if (!cfg.searchEnabled) {
    return {
      provider,
      armed: false,
      reason:
        "Paid Lab search requires SIGNAL_SEARCH_ENABLED or SIGNAL_ALLOW_PAID_SEARCH.",
    };
  }
  if (!cfg.allowPaidSearchNetwork) {
    return {
      provider,
      armed: false,
      reason: "Paid Lab search requires SIGNAL_ALLOW_PAID_SEARCH_NETWORK=true.",
    };
  }
  if (cfg.providerId === "tavily" && !cfg.tavilyApiKey) {
    return {
      provider,
      armed: false,
      reason: "TAVILY_API_KEY missing.",
    };
  }
  if (cfg.providerId === "exa" && !cfg.exaApiKey) {
    return {
      provider,
      armed: false,
      reason: "EXA_API_KEY missing.",
    };
  }
  return { provider, armed: true };
}

/**
 * Validate live research readiness before any paid inference (including slate).
 * Performs one reserved health probe when funding allows — billable for Tavily/Exa.
 */
export async function assertLabLiveResearchReadiness(input: {
  researchCfg: ResearchRuntimeConfig;
  historicalSpentUsd: number;
  searchLimitUsd: number;
  combinedBudget: LabCombinedBudget | null;
  tracker: ResearchBudgetTracker;
  /** Injected provider for tests (already armed). */
  injectedProvider?: ResearchProvider;
}): Promise<LabResearchReadiness> {
  const notes: string[] = [];
  const inspected = inspectLabPaidSearchConfig(input.researchCfg);
  notes.push(...inspected.notes);

  const armed = input.injectedProvider
    ? { provider: input.injectedProvider, armed: true as const }
    : armLabLiveResearchProvider(input.researchCfg);

  const minNeed =
    worstCaseHealthReserveUsd(input.researchCfg.providerId) +
    worstCaseSearchReserveUsd(
      input.researchCfg.providerId,
      input.researchCfg.maxRetries,
    );
  const cumulativeRemaining =
    input.searchLimitUsd <= 0
      ? Number.POSITIVE_INFINITY
      : Math.max(0, input.searchLimitUsd - input.historicalSpentUsd);
  const combinedRemaining = input.combinedBudget
    ? input.combinedBudget.remainingUsd()
    : Number.POSITIVE_INFINITY;
  const canFundLiveSearch =
    cumulativeRemaining + 1e-9 >= minNeed &&
    combinedRemaining + 1e-9 >= minNeed;
  notes.push(
    `min_live_search_need_usd:${minNeed.toFixed(4)}`,
    `cumulative_remaining_usd:${Number.isFinite(cumulativeRemaining) ? cumulativeRemaining.toFixed(4) : "unbounded"}`,
    `combined_remaining_usd:${Number.isFinite(combinedRemaining) ? combinedRemaining.toFixed(4) : "unbounded"}`,
  );

  if (!armed.armed) {
    throw new BriefingLabStageError(
      "research",
      `Live research not armed before paid inference: ${armed.reason}`,
      {
        diagnostics: {
          kind: "provider_error",
          providerError: armed.reason,
          provider: input.researchCfg.providerId,
        },
      },
    );
  }

  if (!canFundLiveSearch) {
    throw new BriefingLabStageError(
      "research",
      `Cannot fund live search before paid inference (need $${minNeed.toFixed(4)}; cumulative remaining $${Number.isFinite(cumulativeRemaining) ? cumulativeRemaining.toFixed(4) : "n/a"}; combined remaining $${Number.isFinite(combinedRemaining) ? combinedRemaining.toFixed(4) : "n/a"}). Fail-closed — use --experiment cached or raise founder-authorized SIGNAL_SEARCH_LIMIT_USD / combined ceiling.`,
      {
        diagnostics: {
          kind: "provider_error",
          providerError: "insufficient_search_authorization",
          provider: input.researchCfg.providerId,
          estimatedCostUsd: minNeed,
        },
      },
    );
  }

  // One shared health probe — validates credentials/network before slate spend.
  const healthReserve = worstCaseHealthReserveUsd(input.researchCfg.providerId);
  const reservation = await input.tracker.reserve({
    stage: "search",
    estimatedUsd: healthReserve,
    provider: armed.provider.id,
    notes: "lab_readiness_healthcheck",
  });
  if (!reservation.ok) {
    throw new BriefingLabStageError(
      "research",
      `Live research health reserve failed before paid inference: ${reservation.reason}`,
      {
        diagnostics: {
          kind: "provider_error",
          providerError: reservation.reason,
          provider: armed.provider.id,
        },
      },
    );
  }

  const health = await armed.provider.health();
  await input.tracker.settle({
    reservation: reservation.reservation,
    outcome: health.ok
      ? "confirmed"
      : health.creditsExhausted
        ? "credits_exhausted"
        : health.rateLimited
          ? "rate_limited"
          : "failed_unknown",
    actualUsd: healthReserve,
    notes: health.ok ? "lab_readiness_health_ok" : `lab_readiness_health_fail:${health.error ?? ""}`,
  });
  notes.push(
    health.ok
      ? "readiness_health:ok"
      : `readiness_health:fail:${health.error ?? "unknown"}`,
  );

  if (!health.ok) {
    throw new BriefingLabStageError(
      "research",
      `Live research provider unhealthy before paid inference: ${health.error ?? "unknown"}`,
      {
        diagnostics: {
          kind: "provider_error",
          providerError: health.error ?? "unhealthy",
          provider: armed.provider.id,
        },
      },
    );
  }

  return {
    ready: true,
    providerId: armed.provider.id,
    providerArmed: true,
    canFundLiveSearch: true,
    healthOk: true,
    notes,
    provider: armed.provider,
    minLiveSearchNeedUsd: minNeed,
    /** Confirmed readiness health spend (CombinedCeilingBudgetTracker.settle already mirrored). */
    readinessSearchSpendUsd: healthReserve,
  };
}

export function createLabResearchOrchestrator(input: {
  provider: ResearchProvider;
  researchCfg: ResearchRuntimeConfig;
  tracker: ResearchBudgetTracker;
  ledger: CostLedgerStore;
  searchLimitUsd: number;
  editionCapUsd: number;
  envelope: ResearchRuntimeConfig["envelope"];
  /** Lab outDir research-cache subdirectory, else default data dir. */
  cacheDir?: string;
}): ResearchOrchestrator {
  const cache = new FileResearchCacheStore(
    input.cacheDir ?? resolve(signalDataDir(), "research-cache"),
  );
  return new ResearchOrchestrator({
    provider: input.provider,
    config: {
      ...input.researchCfg,
      searchLimitUsd: input.searchLimitUsd,
      bounds: {
        ...input.researchCfg.bounds,
        providerSpendingUsd: input.searchLimitUsd,
        editionResearchSpendingUsd: input.editionCapUsd,
      },
      envelope: input.envelope,
    },
    budgetTracker: input.tracker,
    costLedger: input.ledger,
    cache,
    // Packets/jobs also checkpointed under outDir; memory mirrors in-process.
    packetStore: new MemoryEvidencePacketStore(),
    jobStore: new MemoryResearchJobStore(),
    editionMode: "live",
  });
}

export function outcomeFromPacket(input: {
  storyId: string;
  packet: EvidencePacket | null;
  dispatchMode: LabStoryResearchOutcome["dispatchMode"];
  providerId: string;
  searchCostUsd: number;
  warnings?: string[];
  providerError?: string;
  cacheHit?: boolean;
}): LabStoryResearchOutcome {
  const packet = input.packet;
  const usable = hasUsableEvidence({ packet });
  return LabStoryResearchOutcomeSchema.parse({
    storyId: input.storyId,
    dispatchMode: input.dispatchMode,
    providerId: input.providerId,
    cacheHit: input.cacheHit ?? Boolean(packet?.cacheHit),
    searchCostUsd: input.searchCostUsd,
    documentCount: packet?.documents.length ?? 0,
    sufficiency: packet?.sufficiency ?? "insufficient",
    usableEvidence: usable,
    warnings: input.warnings ?? [],
    providerError: input.providerError,
    packetId: packet?.packetId,
  });
}

/** Stub story when synthesis is skipped to avoid paid inference on empty evidence. */
export function labStorySkippedSynthesis(input: {
  card: {
    id: string;
    title: string;
    topics: string[];
  };
  slateItem: { rank: number; theme?: string; groupId?: string; whyIncluded?: string };
  packet: EvidencePacket | null;
  reason: string;
}): LabStory {
  return LabStorySchema.parse({
    id: input.card.id,
    rank: input.slateItem.rank,
    headline: input.card.title || input.card.id,
    facts: "Synthesis skipped: research evidence was not usable.",
    interpretation: "No paid synthesis was attempted for this story.",
    uncertainty: input.reason,
    implications: "Story held out of publication pending usable evidence.",
    theme: input.slateItem.theme,
    groupId: input.slateItem.groupId,
    whyIncluded: input.slateItem.whyIncluded ?? "",
    sourcesUsed: [],
    factualClaims: [],
    citations: [],
    packetId: input.packet?.packetId,
    evidenceStatus: "insufficient_evidence",
    accuracyGate: "fail",
    accuracyGateReasons: ["SYNTHESIS_SKIPPED_NO_USABLE_EVIDENCE", input.reason],
    plausibility: "fail",
    plausibilityReasons: ["NO_EVIDENCE_FOR_PLAUSIBILITY"],
  });
}
