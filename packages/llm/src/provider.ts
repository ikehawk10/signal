import { contentHash } from "@signal/domain";

export type ProviderName = "openai" | "anthropic" | "heuristic";

export interface LlmCallResult {
  content: string | null;
  provider: ProviderName;
  model: string;
  latencyMs: number;
  inputTokensEst: number;
  outputTokensEst: number;
  estimatedCostUsd: number;
  degraded: boolean;
  error?: string;
}

export interface CostLedgerEntry {
  provider: string;
  model: string;
  operation: string;
  inputTokensEst: number;
  outputTokensEst: number;
  latencyMs: number;
  estimatedCostUsd: number;
  cacheHit: boolean;
  at: string;
}

/** Rough public list prices (USD / 1M tokens) — estimates only. */
const PRICE: Record<string, { in: number; out: number }> = {
  "gpt-4o-mini": { in: 0.15, out: 0.6 },
  "gpt-4o": { in: 2.5, out: 10 },
  "claude-3-5-haiku-latest": { in: 0.8, out: 4 },
  heuristic: { in: 0, out: 0 },
};

const cache = new Map<string, { content: string; at: number }>();
const ledger: CostLedgerEntry[] = [];
let spentUsd = 0;

export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

export function estimateCostUsd(
  model: string,
  inputTokens: number,
  outputTokens: number,
): number {
  const p = PRICE[model] ?? { in: 0.5, out: 1.5 };
  return (inputTokens * p.in + outputTokens * p.out) / 1_000_000;
}

export function getSpendingLimitUsd(): number {
  const raw = process.env.SIGNAL_LLM_SPENDING_LIMIT_USD;
  if (!raw) return 5; // soft local default
  const n = Number(raw);
  return Number.isFinite(n) ? n : 5;
}

export function getSpentUsd(): number {
  return spentUsd;
}

export function getCostLedger(): CostLedgerEntry[] {
  return [...ledger];
}

export function resetCostLedgerForTests(): void {
  spentUsd = 0;
  ledger.length = 0;
  cache.clear();
}

function record(entry: CostLedgerEntry) {
  ledger.push(entry);
  if (!entry.cacheHit) spentUsd += entry.estimatedCostUsd;
}

export function cacheKey(parts: string[]): string {
  return contentHash(parts);
}

export async function completeJson(input: {
  system: string;
  user: string;
  operation: string;
  cacheParts?: string[];
}): Promise<LlmCallResult> {
  const key = input.cacheParts ? cacheKey(input.cacheParts) : null;
  if (key && cache.has(key)) {
    const hit = cache.get(key)!;
    record({
      provider: "cache",
      model: "cache",
      operation: input.operation,
      inputTokensEst: 0,
      outputTokensEst: 0,
      latencyMs: 0,
      estimatedCostUsd: 0,
      cacheHit: true,
      at: new Date().toISOString(),
    });
    return {
      content: hit.content,
      provider: "heuristic",
      model: "cache",
      latencyMs: 0,
      inputTokensEst: 0,
      outputTokensEst: 0,
      estimatedCostUsd: 0,
      degraded: false,
    };
  }

  if (spentUsd >= getSpendingLimitUsd()) {
    return {
      content: null,
      provider: "heuristic",
      model: "spending-limit",
      latencyMs: 0,
      inputTokensEst: 0,
      outputTokensEst: 0,
      estimatedCostUsd: 0,
      degraded: true,
      error: `LLM spending limit reached ($${getSpendingLimitUsd()}).`,
    };
  }

  const openaiKey = process.env.OPENAI_API_KEY;
  if (openaiKey) {
    const model = process.env.OPENAI_MODEL ?? "gpt-4o-mini";
    const started = Date.now();
    try {
      const res = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${openaiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model,
          temperature: 0.2,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: input.system },
            { role: "user", content: input.user },
          ],
        }),
      });
      const latencyMs = Date.now() - started;
      if (!res.ok) {
        return {
          content: null,
          provider: "openai",
          model,
          latencyMs,
          inputTokensEst: estimateTokens(input.system + input.user),
          outputTokensEst: 0,
          estimatedCostUsd: 0,
          degraded: true,
          error: `OpenAI HTTP ${res.status}`,
        };
      }
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const content = data.choices?.[0]?.message?.content ?? null;
      const inputTokensEst = estimateTokens(input.system + input.user);
      const outputTokensEst = estimateTokens(content ?? "");
      const estimatedCostUsd = estimateCostUsd(model, inputTokensEst, outputTokensEst);
      record({
        provider: "openai",
        model,
        operation: input.operation,
        inputTokensEst,
        outputTokensEst,
        latencyMs,
        estimatedCostUsd,
        cacheHit: false,
        at: new Date().toISOString(),
      });
      if (key && content) cache.set(key, { content, at: Date.now() });
      return {
        content,
        provider: "openai",
        model,
        latencyMs,
        inputTokensEst,
        outputTokensEst,
        estimatedCostUsd,
        degraded: false,
      };
    } catch (err) {
      return {
        content: null,
        provider: "openai",
        model,
        latencyMs: Date.now() - started,
        inputTokensEst: 0,
        outputTokensEst: 0,
        estimatedCostUsd: 0,
        degraded: true,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  // Anthropic key present but no live call without approval — degrade clearly.
  if (process.env.ANTHROPIC_API_KEY) {
    return {
      content: null,
      provider: "anthropic",
      model: process.env.ANTHROPIC_MODEL ?? "claude-3-5-haiku-latest",
      latencyMs: 0,
      inputTokensEst: 0,
      outputTokensEst: 0,
      estimatedCostUsd: 0,
      degraded: true,
      error:
        "Anthropic adapter reserved; set OPENAI_API_KEY for live LLM or use heuristic. Not live-validated.",
    };
  }

  return {
    content: null,
    provider: "heuristic",
    model: "heuristic-v2",
    latencyMs: 0,
    inputTokensEst: 0,
    outputTokensEst: 0,
    estimatedCostUsd: 0,
    degraded: true,
    error: "No LLM API key configured — heuristic path.",
  };
}

/**
 * Rough monthly cost bands for portfolio docs (not invoices).
 * Assumptions: ~8 briefing stories/day, staged analysis ~2k in / 1k out tokens per story,
 * gpt-4o-mini list prices, 30 days.
 */
export function estimateOperatingCosts(): {
  dau: number;
  monthlyUsdLow: number;
  monthlyUsdHigh: number;
  notes: string;
}[] {
  const perUserStories = 8;
  const days = 30;
  const tokensIn = 2000;
  const tokensOut = 1000;
  const perStory = estimateCostUsd("gpt-4o-mini", tokensIn, tokensOut);
  return [1, 100, 1000].map((dau) => {
    const base = dau * perUserStories * days * perStory;
    return {
      dau,
      monthlyUsdLow: Number((base * 0.6).toFixed(2)),
      monthlyUsdHigh: Number((base * 1.8).toFixed(2)),
      notes:
        "Heuristic-only ≈ $0 LLM. Bands assume gpt-4o-mini staged analysis, cache hits reduce spend, spending limits enforced.",
    };
  });
}
