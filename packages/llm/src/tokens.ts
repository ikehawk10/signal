import { OPENAI_EXPERIMENT_DEFAULTS } from "./config.js";

export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

/** List prices USD per 1M tokens (Phase 3.1 experiment). */
export interface TokenPricing {
  inputPerMTok: number;
  outputPerMTok: number;
  cachedInputPerMTok: number;
}

const PRICE: Record<string, TokenPricing> = {
  "gpt-6.2-sol": { inputPerMTok: 2, outputPerMTok: 10, cachedInputPerMTok: 0.1 },
  "gpt-4o-mini": {
    inputPerMTok: 0.15,
    outputPerMTok: 0.6,
    cachedInputPerMTok: 0.075,
  },
  "gpt-4o": { inputPerMTok: 2.5, outputPerMTok: 10, cachedInputPerMTok: 1.25 },
  "claude-3-5-haiku-latest": {
    inputPerMTok: 0.8,
    outputPerMTok: 4,
    cachedInputPerMTok: 0.8,
  },
  heuristic: { inputPerMTok: 0, outputPerMTok: 0, cachedInputPerMTok: 0 },
};

export function pricingForModel(model: string): TokenPricing {
  if (PRICE[model]) return PRICE[model]!;
  // Local Ollama is $0 marginal API cost
  if (model.includes("qwen") || model.includes(":")) {
    return { inputPerMTok: 0, outputPerMTok: 0, cachedInputPerMTok: 0 };
  }
  // Unknown commercial model — use Sol experiment rates so spend is not undercounted.
  if (model.startsWith("gpt-6") || model.includes("sol")) {
    return PRICE["gpt-6.2-sol"]!;
  }
  return { inputPerMTok: 0.5, outputPerMTok: 1.5, cachedInputPerMTok: 0.5 };
}

export function estimateCostUsd(
  model: string,
  inputTokens: number,
  outputTokens: number,
  cachedInputTokens = 0,
): number {
  const p = pricingForModel(model);
  const billableInput = Math.max(0, inputTokens - cachedInputTokens);
  return (
    (billableInput * p.inputPerMTok +
      cachedInputTokens * p.cachedInputPerMTok +
      outputTokens * p.outputPerMTok) /
    1_000_000
  );
}

/** Cost if the same input tokens had zero prompt-cache hits. */
export function estimateUncachedInputCostUsd(
  model: string,
  inputTokens: number,
): number {
  const p = pricingForModel(model);
  return (inputTokens * p.inputPerMTok) / 1_000_000;
}

export function estimateCacheSavingsUsd(
  model: string,
  inputTokens: number,
  cachedInputTokens: number,
): number {
  if (cachedInputTokens <= 0) return 0;
  const p = pricingForModel(model);
  const full = (cachedInputTokens * p.inputPerMTok) / 1_000_000;
  const cached = (cachedInputTokens * p.cachedInputPerMTok) / 1_000_000;
  return Math.max(0, full - cached);
}

/**
 * Conservative pre-dispatch reservation: bill full input + max output at list rates
 * with zero cache credit (worst case).
 */
export function estimateReservedCostUsd(
  model: string,
  inputTokensEst: number,
  maxOutputTokens: number = OPENAI_EXPERIMENT_DEFAULTS.maxOutputTokensReserve,
): number {
  return estimateCostUsd(model, inputTokensEst, maxOutputTokens, 0);
}
