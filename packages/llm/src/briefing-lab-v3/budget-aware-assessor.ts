/**
 * Shared budget-aware semantic assessor wrapper.
 * Every underlying assess() call: reserve → execute → settle → record.
 * Used for claim-evidence, narrative coverage, headline/body, and corroboration.
 * Settles usage-ledger deltas even when the provider throws.
 */
import type { LabV3StageName } from "@signal/domain";
import {
  buildSemanticAssessRequest,
  type SemanticClaimAssessor,
  type SemanticClaimAssessment,
} from "../briefing-lab-v2/semantic.js";
import type { LabCombinedBudget } from "../briefing-lab-budget.js";
import { getUsageTotals } from "../provider.js";
import type { LabV3StageBudgetTracker } from "./stage-budget.js";

export type BudgetAwareAssessorStats = {
  callsAttempted: number;
  callsCompleted: number;
  callsBlocked: number;
  callsThrown: number;
  reservedUsdTotal: number;
  actualUsdTotal: number;
  lastBlockReason?: string;
};

export type BudgetAwareSemanticAssessor = SemanticClaimAssessor & {
  readonly stats: BudgetAwareAssessorStats;
  readonly blocked: boolean;
  readonly blockReason: string | null;
};

export type CreateBudgetAwareSemanticAssessorOptions = {
  inner: SemanticClaimAssessor;
  stage: LabV3StageName;
  stageBudgets: LabV3StageBudgetTracker;
  combinedBudget?: LabCombinedBudget;
  labelPrefix: string;
  /**
   * Per-call estimated inference $ before provider invocation.
   * Defaults to content-based reserve (serialized request + schema + numPredict)
   * when combinedBudget is present; otherwise offlineEstimateUsd.
   */
  estimateCallUsd?: (input: {
    claims: Array<{ id: string; text: string; sourceIds: string[] }>;
    excerpts: Array<{ sourceDocumentId: string; text: string }>;
  }) => number;
  /** Offline/test fixed estimate when no combined budget (default $0.001). */
  offlineEstimateUsd?: number;
};

export function createBudgetAwareSemanticAssessor(
  opts: CreateBudgetAwareSemanticAssessorOptions,
): BudgetAwareSemanticAssessor {
  const stats: BudgetAwareAssessorStats = {
    callsAttempted: 0,
    callsCompleted: 0,
    callsBlocked: 0,
    callsThrown: 0,
    reservedUsdTotal: 0,
    actualUsdTotal: 0,
  };
  let blocked = false;
  let blockReason: string | null = null;
  const offlineEst = opts.offlineEstimateUsd ?? 0.001;

  const estimateUsd = (input: {
    claims: Array<{ id: string; text: string; sourceIds: string[] }>;
    excerpts: Array<{ sourceDocumentId: string; text: string }>;
  }): number => {
    if (opts.estimateCallUsd) return opts.estimateCallUsd(input);
    if (opts.combinedBudget) {
      const req = buildSemanticAssessRequest(input);
      return opts.combinedBudget.estimateInferenceReserve(req);
    }
    return Math.min(offlineEst, opts.stageBudgets.snapshot(opts.stage).remInferenceUsd);
  };

  const assessor: BudgetAwareSemanticAssessor = {
    get stats() {
      return { ...stats };
    },
    get blocked() {
      return blocked;
    },
    get blockReason() {
      return blockReason;
    },
    async assess(input): Promise<SemanticClaimAssessment[]> {
      stats.callsAttempted += 1;

      const estimatedUsd = estimateUsd(input);

      const stageBlocked = opts.stageBudgets.assertAllow(opts.stage, "inference", {
        estimatedInferenceUsd: estimatedUsd,
        toolCall: true,
      });
      if (stageBlocked) {
        stats.callsBlocked += 1;
        blocked = true;
        blockReason = stageBlocked;
        throw new Error(`v3_assessor_budget_blocked:${stageBlocked}`);
      }

      let reservedCombined = 0;
      if (opts.combinedBudget && estimatedUsd > 0) {
        try {
          reservedCombined = opts.combinedBudget.reserve(
            estimatedUsd,
            `${opts.labelPrefix}:assess:${stats.callsAttempted}`,
          );
          stats.reservedUsdTotal = Number(
            (stats.reservedUsdTotal + reservedCombined).toFixed(6),
          );
        } catch (err) {
          const reason =
            err instanceof Error ? err.message : "combined_budget_reserve_failed";
          stats.callsBlocked += 1;
          blocked = true;
          blockReason = reason;
          throw new Error(`v3_assessor_budget_blocked:${reason}`);
        }
      } else if (estimatedUsd > 0) {
        stats.reservedUsdTotal = Number(
          (stats.reservedUsdTotal + estimatedUsd).toFixed(6),
        );
      }

      const usageBefore = getUsageTotals().spentUsd;
      let settled = false;
      const settle = (success: boolean) => {
        if (settled) return;
        settled = true;
        const ledgerActual = Number(
          Math.max(0, getUsageTotals().spentUsd - usageBefore).toFixed(6),
        );
        // Paid / simulated ledger path: always reconcile ledger delta (incl. throws).
        // Offline mock path (no combined budget): burn estimate only on success so
        // stage caps still enforce multi-call verify including corroboration.
        const recordedUsd =
          ledgerActual > 0
            ? ledgerActual
            : success && !opts.combinedBudget
              ? estimatedUsd
              : 0;
        opts.stageBudgets.record(opts.stage, {
          kind: "inference",
          usd: recordedUsd,
          toolCall: true,
        });
        stats.actualUsdTotal = Number(
          (stats.actualUsdTotal + recordedUsd).toFixed(6),
        );
        if (success) stats.callsCompleted += 1;
        else stats.callsThrown += 1;
      };

      try {
        const result = await opts.inner.assess(input);
        settle(true);
        return result;
      } catch (err) {
        settle(false);
        throw err;
      } finally {
        if (reservedCombined > 0) {
          opts.combinedBudget?.release(reservedCombined);
        }
      }
    },
  };

  return assessor;
}
