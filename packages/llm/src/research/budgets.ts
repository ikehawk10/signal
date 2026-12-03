import {
  assertStageBudget,
  CostLedgerEntrySchema,
  type BudgetEnvelope,
  type CostLedgerEntry,
  type CostStage,
} from "@signal/domain";

/**
 * In-memory append-only stage spend tracker for research orchestration.
 * Does not wipe history — callers may also persist to cost_stage_ledger.
 */
export class ResearchBudgetTracker {
  private readonly entries: CostLedgerEntry[] = [];
  private readonly envelope: BudgetEnvelope;

  constructor(envelope: BudgetEnvelope, seed: CostLedgerEntry[] = []) {
    this.envelope = envelope;
    this.entries.push(...seed);
  }

  getEntries(): CostLedgerEntry[] {
    return [...this.entries];
  }

  spentUsd(stage: CostStage): number {
    return this.entries
      .filter((e) => e.stage === stage)
      .reduce((s, e) => s + (e.actualUsd ?? e.estimatedUsd), 0);
  }

  /**
   * Gate a paid search/retrieval spend. Zero-cost fixture searches always pass.
   */
  authorize(input: {
    stage: CostStage;
    estimatedUsd: number;
    provider: string;
    eventId?: string;
    jobKey?: string;
    notes?: string;
  }):
    | { ok: true; entry: CostLedgerEntry | null }
    | { ok: false; reason: string; code: "disabled" | "budget" } {
    if (input.estimatedUsd <= 0) {
      return { ok: true, entry: null };
    }
    const gate = assertStageBudget({
      stage: input.stage,
      estimatedUsd: input.estimatedUsd,
      envelope: this.envelope,
      spentUsd: this.spentUsd(input.stage),
    });
    if (!gate.ok) return gate;

    const entry = CostLedgerEntrySchema.parse({
      id: `cost_${Date.now()}_${this.entries.length}`,
      stage: input.stage,
      provider: input.provider,
      estimatedUsd: input.estimatedUsd,
      actualUsd: input.estimatedUsd,
      billingStatus: "estimated",
      unitKind: "usd_direct",
      units: 1,
      eventId: input.eventId,
      jobKey: input.jobKey,
      notes: input.notes,
      createdAt: new Date().toISOString(),
    });
    this.entries.push(entry);
    return { ok: true, entry };
  }
}
