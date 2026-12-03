export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

export function estimateCostUsd(
  model: string,
  inputTokens: number,
  outputTokens: number,
): number {
  const PRICE: Record<string, { in: number; out: number }> = {
    "gpt-4o-mini": { in: 0.15, out: 0.6 },
    "gpt-4o": { in: 2.5, out: 10 },
    "claude-3-5-haiku-latest": { in: 0.8, out: 4 },
    heuristic: { in: 0, out: 0 },
  };
  // Local Ollama is $0 marginal API cost
  if (model.includes("qwen") || model.includes(":")) {
    return 0;
  }
  const p = PRICE[model] ?? { in: 0.5, out: 1.5 };
  return (inputTokens * p.in + outputTokens * p.out) / 1_000_000;
}
