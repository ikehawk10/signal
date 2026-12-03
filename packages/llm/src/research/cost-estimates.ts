import type { ResearchProviderId } from "@signal/domain";

/**
 * Provider-specific worst-case USD estimates for pre-dispatch budget reservation.
 * Tunable; conservative defaults so we never under-reserve before network I/O.
 */
export interface ProviderCostEstimate {
  /** Worst-case USD charged per search request attempt. */
  searchAttemptUsd: number;
  /** Worst-case USD for a health/probe request (often a billable search). */
  healthAttemptUsd: number;
}

export const PROVIDER_COST_ESTIMATES: Record<
  ResearchProviderId,
  ProviderCostEstimate
> = {
  fixture: { searchAttemptUsd: 0, healthAttemptUsd: 0 },
  none: { searchAttemptUsd: 0, healthAttemptUsd: 0 },
  manual: { searchAttemptUsd: 0, healthAttemptUsd: 0 },
  /** Tavily basic search — conservative list estimate. */
  tavily: { searchAttemptUsd: 0.01, healthAttemptUsd: 0.01 },
  /** Exa search — conservative list estimate. */
  exa: { searchAttemptUsd: 0.01, healthAttemptUsd: 0.01 },
};

export function providerCostEstimate(
  providerId: ResearchProviderId,
): ProviderCostEstimate {
  return PROVIDER_COST_ESTIMATES[providerId] ?? {
    searchAttemptUsd: 0.01,
    healthAttemptUsd: 0.01,
  };
}

/**
 * Worst-case cost for a search including bounded retries (each attempt may bill).
 * maxRetries=1 ⇒ up to 2 attempts.
 */
export function worstCaseSearchReserveUsd(
  providerId: ResearchProviderId,
  maxRetries: number,
): number {
  const { searchAttemptUsd } = providerCostEstimate(providerId);
  const attempts = Math.max(1, maxRetries + 1);
  return Number((searchAttemptUsd * attempts).toFixed(6));
}

export function worstCaseHealthReserveUsd(
  providerId: ResearchProviderId,
): number {
  return providerCostEstimate(providerId).healthAttemptUsd;
}
