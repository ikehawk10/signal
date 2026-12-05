/**
 * Lab V2 cost estimates — extract kept separately observable from search.
 */
import type { ResearchProviderId } from "@signal/domain";
import {
  providerCostEstimate,
  worstCaseSearchReserveUsd,
} from "../research/cost-estimates.js";

/** Conservative per-extract reserve (Tavily extract / gated fetch). */
export const LAB_V2_EXTRACT_ATTEMPT_USD: Record<
  ResearchProviderId | "http_fetch",
  number
> = {
  fixture: 0,
  none: 0,
  manual: 0,
  tavily: 0.01,
  exa: 0.01,
  http_fetch: 0,
};

export function worstCaseExtractReserveUsd(
  providerId: ResearchProviderId | "http_fetch" = "tavily",
  maxRetries = 1,
): number {
  const attempt =
    LAB_V2_EXTRACT_ATTEMPT_USD[providerId] ??
    LAB_V2_EXTRACT_ATTEMPT_USD.tavily;
  const attempts = Math.max(1, maxRetries + 1);
  return Number((attempt * attempts).toFixed(6));
}

export function worstCaseSearchReserveForV2(
  providerId: ResearchProviderId,
  maxRetries: number,
): number {
  return worstCaseSearchReserveUsd(providerId, maxRetries);
}

export function searchAttemptUsd(providerId: ResearchProviderId): number {
  return providerCostEstimate(providerId).searchAttemptUsd;
}
