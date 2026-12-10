/**
 * Explicit, idempotent maintenance for the first paid V3 Nvidia run's missed
 * durable search/extract settles ($0.05). Healthcheck ($0.01) was already ledgered.
 *
 * Not a run side-effect — invoke via CLI maintenance only.
 *
 * Method:
 * - Use a fixed entry id so file↔PGlite union-by-id never double-counts.
 * - Skip append when that id already exists on either side of the unified store.
 * - Fail closed if an existing reconcile row has the wrong amount.
 * - Verify cumulative search spend after apply matches expected delta.
 * - Do not invent per-call rows that could collide with future live settles;
 *   one confirmed aggregate adjustment records the historical economic truth.
 */
import type { CostLedgerStore } from "../research/ledger.js";
import { computeSpentUsd } from "../research/ledger.js";

export const V3_NVIDIA_STORY_ID = "6460cbf4-cef3-43c5-82ff-f691c1e5849c";

/** Deterministic id — union merge keys on this, preventing double-count. */
export const V3_NVIDIA_MISSED_RETRIEVAL_RECONCILE_ID =
  "cost_v3_rca_reconcile_6460cbf4_search_extract_005";

/** search $0.02 + extract $0.03 from lab-out-v3-single-6460 (health already on ledger). */
export const V3_NVIDIA_MISSED_RETRIEVAL_USD = 0.05;

export const V3_NVIDIA_MISSED_RETRIEVAL_NOTES =
  "v3_rca_reconcile:6460cbf4:missed_search_extract_settle:search=0.02:extract=0.03:health_already_ledgered:idempotent";

function reconcileAmountUsd(entry: {
  actualUsd?: number | null;
  estimatedUsd: number;
}): number {
  return Number((entry.actualUsd ?? entry.estimatedUsd).toFixed(6));
}

export async function reconcileMissedV3NvidiaRetrievalSpend(
  ledger: CostLedgerStore,
): Promise<{ applied: boolean; notes: string[] }> {
  const notes: string[] = [];
  const entries = await ledger.list();
  const existing = entries.find(
    (e) =>
      e.id === V3_NVIDIA_MISSED_RETRIEVAL_RECONCILE_ID ||
      (e.notes ?? "").includes("v3_rca_reconcile:6460cbf4:missed_search_extract_settle"),
  );
  if (existing) {
    const amount = reconcileAmountUsd(existing);
    if (Math.abs(amount - V3_NVIDIA_MISSED_RETRIEVAL_USD) > 1e-9) {
      throw new Error(
        `v3_rca_reconcile_corrupt:id=${existing.id}:actualUsd=${amount}:expected=${V3_NVIDIA_MISSED_RETRIEVAL_USD}`,
      );
    }
    notes.push(
      `v3_rca_reconcile:already_present:id=${existing.id}:actualUsd=${amount}`,
    );
    return { applied: false, notes };
  }

  await ledger.append({
    id: V3_NVIDIA_MISSED_RETRIEVAL_RECONCILE_ID,
    stage: "search",
    provider: "tavily",
    units: 1,
    unitKind: "usd_direct",
    estimatedUsd: V3_NVIDIA_MISSED_RETRIEVAL_USD,
    actualUsd: V3_NVIDIA_MISSED_RETRIEVAL_USD,
    billingStatus: "confirmed",
    eventId: V3_NVIDIA_STORY_ID,
    createdAt: new Date().toISOString(),
    notes: V3_NVIDIA_MISSED_RETRIEVAL_NOTES,
  });
  notes.push(
    `v3_rca_reconcile:applied:id=${V3_NVIDIA_MISSED_RETRIEVAL_RECONCILE_ID}:usd=${V3_NVIDIA_MISSED_RETRIEVAL_USD}`,
  );
  return { applied: true, notes };
}

/**
 * Explicit maintenance entry point — verify cumulative balance and fail closed.
 * Never call from a normal lab run path.
 */
export async function runV3NvidiaRetrievalReconcileMaintenance(
  ledger: CostLedgerStore,
): Promise<{
  applied: boolean;
  beforeUsd: number;
  afterUsd: number;
  expectedCumulativeDeltaUsd: number;
  notes: string[];
}> {
  const beforeEntries = await ledger.list();
  const beforeUsd = computeSpentUsd(beforeEntries, "search");
  const result = await reconcileMissedV3NvidiaRetrievalSpend(ledger);
  const afterEntries = await ledger.list();
  const afterUsd = computeSpentUsd(afterEntries, "search");

  const entry = afterEntries.find(
    (e) => e.id === V3_NVIDIA_MISSED_RETRIEVAL_RECONCILE_ID,
  );
  if (!entry) {
    throw new Error(
      `v3_rca_reconcile_missing_after_run:id=${V3_NVIDIA_MISSED_RETRIEVAL_RECONCILE_ID}`,
    );
  }
  const entryUsd = reconcileAmountUsd(entry);
  if (Math.abs(entryUsd - V3_NVIDIA_MISSED_RETRIEVAL_USD) > 1e-9) {
    throw new Error(
      `v3_rca_reconcile_amount_mismatch:actualUsd=${entryUsd}:expected=${V3_NVIDIA_MISSED_RETRIEVAL_USD}`,
    );
  }

  const expectedDelta = result.applied ? V3_NVIDIA_MISSED_RETRIEVAL_USD : 0;
  const delta = Number((afterUsd - beforeUsd).toFixed(6));
  if (Math.abs(delta - expectedDelta) > 1e-9) {
    throw new Error(
      `v3_rca_reconcile_balance_mismatch:before=${beforeUsd}:after=${afterUsd}:delta=${delta}:expectedDelta=${expectedDelta}`,
    );
  }

  return {
    applied: result.applied,
    beforeUsd,
    afterUsd,
    expectedCumulativeDeltaUsd: expectedDelta,
    notes: [
      ...result.notes,
      `v3_rca_reconcile:balance_ok:before=${beforeUsd}:after=${afterUsd}:delta=${delta}`,
    ],
  };
}
