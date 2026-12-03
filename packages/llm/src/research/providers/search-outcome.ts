import type { ResearchResult } from "@signal/domain";
import type { BudgetSettleOutcome } from "../budgets.js";

/** Local extension of ResearchProvider.search result for billing settlement. */
export interface SearchOutcome {
  results: ResearchResult[];
  /** Estimated billable USD for attempts made (may be >0 even on failure). */
  costUsd: number;
  warnings: string[];
  attempts: number;
  billingHint: BudgetSettleOutcome;
}
