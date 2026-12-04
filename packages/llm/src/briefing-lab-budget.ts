/**
 * Briefing Lab combined budget + unified search-spend ledger.
 * Fail-closed when authorization/history cannot be verified.
 */
import type {
  BudgetEnvelope,
  CostLedgerEntry,
  CostStage,
} from "@signal/domain";
import {
  ResearchBudgetTracker,
  computeSpentUsd as computeSpentUsdFromLedger,
  type BudgetReservation,
  type BudgetSettleOutcome,
  type CostLedgerStore,
} from "./research/index.js";
import {
  beginRunMetrics,
  getRunLedgerDelta,
  getUsageStoreHealth,
  getUsageTotals,
  summarizeRunLedger,
} from "./provider.js";
import { estimateReservedCostUsd, estimateTokens } from "./tokens.js";
import { getLlmConfig } from "./config.js";
import { BriefingLabStageError } from "./briefing-lab-errors.js";

/**
 * Merge ledger rows by entry id. Primary (production DB) wins on conflicts;
 * secondary-only rows are preserved without double-counting.
 */
export function mergeCostLedgerEntriesById(
  primary: CostLedgerEntry[],
  secondary: CostLedgerEntry[],
): {
  merged: CostLedgerEntry[];
  secondaryOnly: CostLedgerEntry[];
  sharedIds: string[];
} {
  const byId = new Map<string, CostLedgerEntry>();
  for (const e of primary) byId.set(e.id, e);
  const sharedIds: string[] = [];
  const secondaryOnly: CostLedgerEntry[] = [];
  for (const e of secondary) {
    if (byId.has(e.id)) {
      sharedIds.push(e.id);
      continue;
    }
    secondaryOnly.push(e);
    byId.set(e.id, e);
  }
  const merged = [...byId.values()].sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt),
  );
  return { merged, secondaryOnly, sharedIds };
}

/**
 * Unified search-spend ledger: production DB is authoritative for writes.
 * list() always returns the in-memory id-union (no double-count).
 * Persisting unique file rows into primary is opt-in via
 * importUniqueSecondaryEntries() — never used by read-only preflight.
 */
export class UnifiedCostLedgerStore implements CostLedgerStore {
  readonly primary: CostLedgerStore;
  readonly secondary: CostLedgerStore | null;
  readonly readOnly: boolean;
  private readonly mirrorWritesToSecondary: boolean;
  private importedSecondaryIds = new Set<string>();

  constructor(
    primary: CostLedgerStore,
    secondary: CostLedgerStore | null = null,
    opts?: { mirrorWritesToSecondary?: boolean; readOnly?: boolean },
  ) {
    this.primary = primary;
    this.secondary = secondary;
    this.mirrorWritesToSecondary = opts?.mirrorWritesToSecondary ?? true;
    this.readOnly = opts?.readOnly === true;
  }

  /**
   * In-memory union diagnostics only — never mutates either store.
   */
  async inspectMerge(): Promise<{
    primaryCount: number;
    secondaryCount: number;
    secondaryOnlyIds: string[];
    sharedIds: string[];
    unionSearchSpentUsd: number;
    notes: string[];
  }> {
    const notes: string[] = [];
    let primaryEntries: CostLedgerEntry[];
    let secondaryEntries: CostLedgerEntry[] = [];
    try {
      primaryEntries = await this.primary.list();
      if (this.secondary) secondaryEntries = await this.secondary.list();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new BriefingLabStageError(
        "budget",
        `Unified search ledger unreadable during inspect (fail-closed): ${message}`,
      );
    }
    const { merged, secondaryOnly, sharedIds } = mergeCostLedgerEntriesById(
      primaryEntries,
      secondaryEntries,
    );
    const unionSearchSpentUsd = computeSpentUsdFromLedger(merged, "search");
    notes.push(
      `unified_ledger_inspect:primary_entries=${primaryEntries.length}:secondary_entries=${secondaryEntries.length}:secondary_only=${secondaryOnly.length}:shared=${sharedIds.length}:union_search=$${unionSearchSpentUsd.toFixed(6)}`,
    );
    if (this.readOnly) notes.push("unified_ledger:read_only:no_persist");
    return {
      primaryCount: primaryEntries.length,
      secondaryCount: secondaryEntries.length,
      secondaryOnlyIds: secondaryOnly.map((e) => e.id),
      sharedIds,
      unionSearchSpentUsd,
      notes,
    };
  }

  /**
   * Persist secondary-only rows into the authoritative primary store.
   * Paid execution only — refused when this store is read-only.
   */
  async importUniqueSecondaryEntries(): Promise<{
    importedIds: string[];
    sharedIds: string[];
    notes: string[];
  }> {
    if (this.readOnly) {
      throw new BriefingLabStageError(
        "budget",
        "Read-only unified ledger refuses importUniqueSecondaryEntries (no persistent mutation).",
      );
    }
    const notes: string[] = [];
    if (!this.secondary) {
      notes.push("unified_ledger:no_secondary_file_ledger");
      return { importedIds: [], sharedIds: [], notes };
    }
    let primaryEntries: CostLedgerEntry[];
    let secondaryEntries: CostLedgerEntry[];
    try {
      primaryEntries = await this.primary.list();
      secondaryEntries = await this.secondary.list();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new BriefingLabStageError(
        "budget",
        `Unified search ledger unreadable during merge (fail-closed): ${message}`,
      );
    }
    const { secondaryOnly, sharedIds } = mergeCostLedgerEntriesById(
      primaryEntries,
      secondaryEntries,
    );
    const importedIds: string[] = [];
    for (const entry of secondaryOnly) {
      if (this.importedSecondaryIds.has(entry.id)) continue;
      await this.primary.append(entry);
      this.importedSecondaryIds.add(entry.id);
      importedIds.push(entry.id);
    }
    notes.push(
      `unified_ledger:primary_entries=${primaryEntries.length}:secondary_entries=${secondaryEntries.length}:imported=${importedIds.length}:shared=${sharedIds.length}`,
    );
    if (importedIds.length > 0) {
      notes.push(
        `unified_ledger:imported_secondary_ids=${importedIds.slice(0, 12).join(",")}${importedIds.length > 12 ? ",…" : ""}`,
      );
    }
    return { importedIds, sharedIds, notes };
  }

  async list(): Promise<CostLedgerEntry[]> {
    const primaryEntries = await this.primary.list();
    if (!this.secondary) return primaryEntries;
    let secondaryEntries: CostLedgerEntry[];
    try {
      secondaryEntries = await this.secondary.list();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new BriefingLabStageError(
        "budget",
        `Unified search ledger secondary (file) unreadable (fail-closed): ${message}`,
      );
    }
    return mergeCostLedgerEntriesById(primaryEntries, secondaryEntries).merged;
  }

  async append(entry: CostLedgerEntry): Promise<void> {
    if (this.readOnly) {
      throw new BriefingLabStageError(
        "budget",
        "Read-only unified ledger refuses append (no persistent mutation).",
      );
    }
    await this.primary.append(entry);
    if (this.secondary && this.mirrorWritesToSecondary) {
      try {
        await this.secondary.append(entry);
      } catch {
        // Primary is authoritative; file mirror failure must not erase DB history.
      }
    }
  }

  async updateEntry(entry: CostLedgerEntry): Promise<void> {
    if (this.readOnly) {
      throw new BriefingLabStageError(
        "budget",
        "Read-only unified ledger refuses updateEntry (no persistent mutation).",
      );
    }
    await this.primary.updateEntry(entry);
    if (this.secondary && this.mirrorWritesToSecondary) {
      try {
        await this.secondary.updateEntry(entry);
      } catch {
        // Primary is authoritative.
      }
    }
  }

  withLock<T>(fn: () => Promise<T>): Promise<T> {
    return this.primary.withLock(fn);
  }
}

export interface LabSpendReading {
  source: string;
  spentUsd: number;
}

/**
 * Reconcile multiple searchable spend histories (e.g. production DB ledger +
 * Lab file ledger). Missing/unreadable sources fail closed when required.
 * Divergent verified readings fail closed unless founder accepts max.
 */
export function reconcileSearchSpendReadings(input: {
  readings: LabSpendReading[];
  requireSources?: string[];
  /** When true, take max on divergence instead of failing. */
  acceptMaxOnDivergence?: boolean;
  divergenceToleranceUsd?: number;
}): {
  historicalSpentUsd: number;
  readings: LabSpendReading[];
  notes: string[];
} {
  const notes: string[] = [];
  const required = input.requireSources ?? [];
  for (const name of required) {
    if (!input.readings.some((r) => r.source === name)) {
      throw new BriefingLabStageError(
        "budget",
        `Search spend history missing required source "${name}" (fail-closed).`,
      );
    }
  }
  if (input.readings.length === 0) {
    throw new BriefingLabStageError(
      "budget",
      "No searchable spend history readings available (fail-closed).",
    );
  }
  for (const r of input.readings) {
    if (!Number.isFinite(r.spentUsd) || r.spentUsd < 0) {
      throw new BriefingLabStageError(
        "budget",
        `Search spend history unverifiable from ${r.source} (fail-closed).`,
      );
    }
    notes.push(`search_history:${r.source}=${r.spentUsd.toFixed(6)}`);
  }

  const amounts = input.readings.map((r) => r.spentUsd);
  const min = Math.min(...amounts);
  const max = Math.max(...amounts);
  const tol = input.divergenceToleranceUsd ?? 0.01;
  if (max - min > tol + 1e-9) {
    const detail = input.readings
      .map((r) => `${r.source}=$${r.spentUsd.toFixed(4)}`)
      .join(", ");
    if (!input.acceptMaxOnDivergence) {
      throw new BriefingLabStageError(
        "budget",
        `Search ledger divergence (${detail}) exceeds $${tol} — fail-closed. Set SIGNAL_LAB_ACCEPT_LEDGER_MAX=true to use the higher reading after founder review.`,
      );
    }
    notes.push(`search_ledger_divergence_accepted_max:${detail}`);
  }

  return {
    historicalSpentUsd: max,
    readings: input.readings,
    notes,
  };
}

export async function readSearchSpendFromLedger(
  source: string,
  ledger: CostLedgerStore,
): Promise<LabSpendReading> {
  try {
    const entries = await ledger.list();
    return {
      source,
      spentUsd: computeSpentUsdFromLedger(entries, "search"),
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new BriefingLabStageError(
      "budget",
      `Search spend history unreadable from ${source} (fail-closed): ${message}`,
    );
  }
}

/**
 * Combined Lab-run ceiling (inference + search this run).
 * Reserves estimated cost before paid work; reconciles against actuals.
 */
export class LabCombinedBudget {
  readonly limitUsd: number;
  private readonly checkpoint: { ledgerIndex: number };
  private searchSpendUsd = 0;
  private reservedUsd = 0;
  readonly notes: string[] = [];

  constructor(limitUsd: number, checkpoint?: { ledgerIndex: number }) {
    this.limitUsd = Math.max(0, limitUsd);
    this.checkpoint = checkpoint ?? beginRunMetrics();
    if (this.limitUsd > 0) {
      const health = getUsageStoreHealth();
      if (!health.ok) {
        throw new BriefingLabStageError(
          "budget",
          `Combined Lab ceiling $${this.limitUsd} requires a readable inference usage ledger (fail-closed): ${health.error ?? "unreadable"}`,
        );
      }
      this.notes.push(`combined_lab_limit_usd:${this.limitUsd}`);
    }
  }

  get checkpointRef(): { ledgerIndex: number } {
    return this.checkpoint;
  }

  inferenceActualUsd(): number {
    return summarizeRunLedger(getRunLedgerDelta(this.checkpoint)).costUsd;
  }

  searchActualUsd(): number {
    return this.searchSpendUsd;
  }

  reservedUsdTotal(): number {
    return this.reservedUsd;
  }

  remainingUsd(): number {
    if (this.limitUsd <= 0) return Number.POSITIVE_INFINITY;
    return Math.max(
      0,
      this.limitUsd -
        this.inferenceActualUsd() -
        this.searchSpendUsd -
        this.reservedUsd,
    );
  }

  /** Reserve estimated cost before a paid call; fail closed if insufficient. */
  reserve(amountUsd: number, stage: string): number {
    const amount = Math.max(0, amountUsd);
    if (this.limitUsd <= 0 || amount === 0) return 0;
    if (this.remainingUsd() + 1e-9 < amount) {
      throw new BriefingLabStageError(
        "budget",
        `Combined Lab ceiling $${this.limitUsd.toFixed(4)} exhausted before ${stage}: remaining $${this.remainingUsd().toFixed(4)} < reserved $${amount.toFixed(4)} (inference $${this.inferenceActualUsd().toFixed(4)} + search $${this.searchSpendUsd.toFixed(4)} + held $${this.reservedUsd.toFixed(4)}). Fail-closed.`,
      );
    }
    this.reservedUsd += amount;
    this.notes.push(
      `combined_reserve:${stage}=${amount.toFixed(6)}:remaining=${this.remainingUsd().toFixed(6)}`,
    );
    return amount;
  }

  /** Release a prior reservation after the call settles (actual already on ledgers). */
  release(amountUsd: number): void {
    this.reservedUsd = Math.max(0, this.reservedUsd - Math.max(0, amountUsd));
  }

  /** Record confirmed search spend for this Lab run. */
  recordSearchSpend(actualUsd: number): void {
    this.searchSpendUsd += Math.max(0, actualUsd);
  }

  /**
   * Reserve from the actual request payload (system + user + JSON schema),
   * not an abbreviated prompt stub. Matches paid OpenAI dispatch sizing.
   */
  estimateInferenceReserve(opts: {
    system: string;
    user: string;
    formatSchema?: Record<string, unknown>;
    numPredict: number;
  }): number {
    const cfg = getLlmConfig();
    const model = cfg.openaiModel;
    const schemaText = opts.formatSchema
      ? JSON.stringify(opts.formatSchema)
      : "";
    const inputTokensEst = estimateTokens(opts.system + opts.user + schemaText);
    return estimateReservedCostUsd(model, inputTokensEst, opts.numPredict);
  }

  assertUsageLedgerHealthy(): void {
    const totals = getUsageTotals();
    if (totals.ledgerCorrupt) {
      throw new BriefingLabStageError(
        "budget",
        `Inference usage ledger corrupt mid-run (fail-closed): ${totals.ledgerError ?? "unreadable"}`,
      );
    }
  }
}

/**
 * Research budget tracker that also enforces LabCombinedBudget before every
 * paid search/health reservation and reconciles actuals on settle.
 */
export class CombinedCeilingBudgetTracker extends ResearchBudgetTracker {
  private readonly combined: LabCombinedBudget;
  private readonly pendingCombined = new Map<string, number>();

  constructor(
    envelope: BudgetEnvelope,
    store: CostLedgerStore,
    combined: LabCombinedBudget,
  ) {
    super(envelope, store);
    this.combined = combined;
  }

  override async reserve(input: {
    stage: CostStage;
    estimatedUsd: number;
    provider: string;
    eventId?: string;
    jobKey?: string;
    notes?: string;
    modelOrSku?: string;
  }): Promise<
    | { ok: true; reservation: BudgetReservation | null }
    | { ok: false; reason: string; code: "disabled" | "budget" }
  > {
    let combinedHeld = 0;
    if (
      input.stage === "search" &&
      input.estimatedUsd > 0 &&
      this.combined.limitUsd > 0
    ) {
      try {
        combinedHeld = this.combined.reserve(
          input.estimatedUsd,
          input.notes ?? "search",
        );
      } catch (err) {
        if (err instanceof BriefingLabStageError && err.stage === "budget") {
          return { ok: false, reason: err.message, code: "budget" };
        }
        throw err;
      }
    }

    const result = await super.reserve(input);
    if (!result.ok) {
      if (combinedHeld > 0) this.combined.release(combinedHeld);
      return result;
    }
    if (result.reservation && combinedHeld > 0) {
      this.pendingCombined.set(result.reservation.entryId, combinedHeld);
    } else if (combinedHeld > 0) {
      // Zero-cost reservation path should not hold combined funds.
      this.combined.release(combinedHeld);
    }
    return result;
  }

  override async settle(input: {
    reservation: BudgetReservation | null;
    outcome: BudgetSettleOutcome;
    actualUsd?: number;
    notes?: string;
  }): Promise<void> {
    await super.settle(input);
    if (!input.reservation) return;
    const held = this.pendingCombined.get(input.reservation.entryId);
    if (held == null) return;
    this.pendingCombined.delete(input.reservation.entryId);
    this.combined.release(held);
    const actual =
      input.outcome === "confirmed"
        ? (input.actualUsd ?? input.reservation.estimatedUsd)
        : input.outcome === "failed_no_charge"
          ? 0
          : (input.actualUsd ?? held);
    this.combined.recordSearchSpend(Math.max(0, actual));
  }
}
