import {
  assertStageBudget,
  CostLedgerEntrySchema,
  type BudgetEnvelope,
  type CostLedgerEntry,
  type CostStage,
} from "@signal/domain";
import {
  computeReservedUsd,
  computeSpentUsd,
  isPendingReservation,
  MemoryCostLedgerStore,
  RESERVATION_PENDING_NOTE,
  type CostLedgerStore,
} from "./ledger.js";

export type BudgetSettleOutcome =
  | "confirmed"
  | "failed_no_charge"
  | "failed_unknown"
  | "ambiguous"
  | "rate_limited"
  | "credits_exhausted";

export interface BudgetReservation {
  entryId: string;
  stage: CostStage;
  estimatedUsd: number;
}

/**
 * Shared research budget tracker backed by an append-only ledger store.
 * Concurrent jobs must share one instance (or the same durable store + mutex)
 * so they cannot each independently spend the full envelope.
 */
export class ResearchBudgetTracker {
  private readonly envelope: BudgetEnvelope;
  private readonly store: CostLedgerStore;
  private seq = 0;

  constructor(
    envelope: BudgetEnvelope,
    store: CostLedgerStore = new MemoryCostLedgerStore(),
  ) {
    this.envelope = envelope;
    this.store = store;
  }

  getStore(): CostLedgerStore {
    return this.store;
  }

  async getEntries(): Promise<CostLedgerEntry[]> {
    return this.store.list();
  }

  async spentUsd(stage: CostStage): Promise<number> {
    return computeSpentUsd(await this.store.list(), stage);
  }

  async reservedUsd(stage: CostStage): Promise<number> {
    return computeReservedUsd(await this.store.list(), stage);
  }

  /**
   * Atomically reserve worst-case USD before any network I/O.
   * Zero-cost ops succeed without writing a row.
   */
  async reserve(input: {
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
    return this.store.withLock(async () => {
      if (input.estimatedUsd <= 0) {
        return { ok: true as const, reservation: null };
      }
      const entries = await this.store.list();
      const spentUsd = computeSpentUsd(entries, input.stage);
      const reservedUsd = computeReservedUsd(entries, input.stage);
      const gate = assertStageBudget({
        stage: input.stage,
        estimatedUsd: input.estimatedUsd,
        envelope: this.envelope,
        spentUsd,
        reservedUsd,
      });
      if (!gate.ok) return gate;

      this.seq += 1;
      const entryId = `cost_${Date.now()}_${this.seq}_${Math.random().toString(36).slice(2, 8)}`;
      const entry = CostLedgerEntrySchema.parse({
        id: entryId,
        stage: input.stage,
        provider: input.provider,
        modelOrSku: input.modelOrSku,
        estimatedUsd: input.estimatedUsd,
        billingStatus: "estimated",
        unitKind: "usd_direct",
        units: 1,
        eventId: input.eventId,
        jobKey: input.jobKey,
        notes: [RESERVATION_PENDING_NOTE, input.notes]
          .filter(Boolean)
          .join("|"),
        createdAt: new Date().toISOString(),
      });
      await this.store.append(entry);
      return {
        ok: true as const,
        reservation: {
          entryId,
          stage: input.stage,
          estimatedUsd: input.estimatedUsd,
        },
      };
    });
  }

  /**
   * Settle a prior reservation. Never deletes history — transitions status in place.
   * Uncertain/failed outcomes still count conservatively via computeSpentUsd.
   */
  async settle(input: {
    reservation: BudgetReservation | null;
    outcome: BudgetSettleOutcome;
    actualUsd?: number;
    notes?: string;
  }): Promise<void> {
    if (!input.reservation) return;
    await this.store.withLock(async () => {
      const entries = await this.store.list();
      const existing = entries.find((e) => e.id === input.reservation!.entryId);
      if (!existing) return;
      if (!isPendingReservation(existing)) return;

      const baseNotes = (existing.notes ?? "")
        .split("|")
        .filter((n) => n && n !== RESERVATION_PENDING_NOTE);
      if (input.notes) baseNotes.push(input.notes);

      const settled = CostLedgerEntrySchema.parse({
        ...existing,
        billingStatus: input.outcome,
        actualUsd:
          input.outcome === "confirmed"
            ? (input.actualUsd ?? existing.estimatedUsd)
            : input.outcome === "failed_no_charge"
              ? 0
              : input.actualUsd,
        notes: baseNotes.join("|") || undefined,
      });
      await this.store.updateEntry(settled);
    });
  }
}

/** @deprecated Prefer reserve/settle — kept for simple zero-cost authorize paths in tests. */
export type { CostLedgerStore };
