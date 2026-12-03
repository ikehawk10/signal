import { contentHash } from "@signal/domain";
import {
  buildCacheFingerprint,
  readPersistentCache,
  writePersistentCache,
  clearPersistentCacheForTests,
} from "./cache.js";
import { ANALYZE_PROMPT_VERSION, getLlmConfig, type LlmProviderId } from "./config.js";
import { checkOllamaHealth, ollamaChatJson } from "./ollama.js";
import { estimateCostUsd, estimateTokens } from "./tokens.js";

export type ProviderName = LlmProviderId | "cache";

export interface LlmCallResult {
  content: string | null;
  provider: ProviderName;
  model: string;
  latencyMs: number;
  inputTokensEst: number;
  outputTokensEst: number;
  estimatedCostUsd: number;
  degraded: boolean;
  cacheHit?: boolean;
  error?: string;
  tokensPerSecond?: number;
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

const memoryCache = new Map<string, { content: string; at: number }>();
const ledger: CostLedgerEntry[] = [];
let spentUsd = 0;
let validationFailures = 0;

export { estimateTokens, estimateCostUsd, clearPersistentCacheForTests };

export function getSpendingLimitUsd(): number {
  const raw = process.env.SIGNAL_LLM_SPENDING_LIMIT_USD;
  if (!raw) return 5;
  const n = Number(raw);
  return Number.isFinite(n) ? n : 5;
}

export function getSpentUsd(): number {
  return spentUsd;
}

export function getCostLedger(): CostLedgerEntry[] {
  return [...ledger];
}

export function getValidationFailureCount(): number {
  return validationFailures;
}

export function recordValidationFailure(): void {
  validationFailures += 1;
}

export function resetCostLedgerForTests(): void {
  spentUsd = 0;
  ledger.length = 0;
  memoryCache.clear();
  validationFailures = 0;
  clearPersistentCacheForTests();
}

function record(entry: CostLedgerEntry) {
  ledger.push(entry);
  if (!entry.cacheHit) spentUsd += entry.estimatedCostUsd;
}

export function cacheKey(parts: string[]): string {
  return contentHash(parts);
}

async function completeOpenAi(input: {
  system: string;
  user: string;
  operation: string;
}): Promise<LlmCallResult> {
  const cfg = getLlmConfig();
  if (!cfg.openaiAuthorized) {
    return {
      content: null,
      provider: "openai",
      model: cfg.openaiModel,
      latencyMs: 0,
      inputTokensEst: 0,
      outputTokensEst: 0,
      estimatedCostUsd: 0,
      degraded: true,
      error:
        "OpenAI not authorized. Set SIGNAL_LLM_PROVIDER=openai and OPENAI_API_KEY explicitly. No paid calls otherwise.",
    };
  }
  if (spentUsd >= getSpendingLimitUsd()) {
    return {
      content: null,
      provider: "openai",
      model: "spending-limit",
      latencyMs: 0,
      inputTokensEst: 0,
      outputTokensEst: 0,
      estimatedCostUsd: 0,
      degraded: true,
      error: `LLM spending limit reached ($${getSpendingLimitUsd()}).`,
    };
  }
  const model = cfg.openaiModel;
  const started = Date.now();
  try {
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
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

async function completeOllama(input: {
  system: string;
  user: string;
  operation: string;
}): Promise<LlmCallResult> {
  const cfg = getLlmConfig();
  const health = await checkOllamaHealth(cfg);
  if (!health.ok || !health.modelAvailable) {
    return {
      content: null,
      provider: "ollama",
      model: cfg.ollamaModel,
      latencyMs: health.latencyMs ?? 0,
      inputTokensEst: 0,
      outputTokensEst: 0,
      estimatedCostUsd: 0,
      degraded: true,
      error: health.error ?? "Ollama unavailable",
    };
  }
  const result = await ollamaChatJson({
    system: input.system,
    user: input.user,
    cfg,
  });
  const tokensPerSecond =
    result.evalCount && result.evalDurationNs
      ? result.evalCount / (result.evalDurationNs / 1e9)
      : undefined;
  if (!result.content) {
    return {
      content: null,
      provider: "ollama",
      model: cfg.ollamaModel,
      latencyMs: result.latencyMs,
      inputTokensEst: result.inputTokensEst,
      outputTokensEst: 0,
      estimatedCostUsd: 0,
      degraded: true,
      error: result.error ?? "Empty Ollama response",
      tokensPerSecond,
    };
  }
  record({
    provider: "ollama",
    model: cfg.ollamaModel,
    operation: input.operation,
    inputTokensEst: result.inputTokensEst,
    outputTokensEst: result.outputTokensEst,
    latencyMs: result.latencyMs,
    estimatedCostUsd: 0,
    cacheHit: false,
    at: new Date().toISOString(),
  });
  return {
    content: result.content,
    provider: "ollama",
    model: cfg.ollamaModel,
    latencyMs: result.latencyMs,
    inputTokensEst: result.inputTokensEst,
    outputTokensEst: result.outputTokensEst,
    estimatedCostUsd: 0,
    degraded: false,
    tokensPerSecond,
  };
}

/**
 * Provider-agnostic JSON completion with persistent cache.
 * Paid OpenAI only when SIGNAL_LLM_PROVIDER=openai + key.
 */
export async function completeJson(input: {
  system: string;
  user: string;
  operation: string;
  cacheParts?: string[];
  promptVersion?: string;
}): Promise<LlmCallResult> {
  const cfg = getLlmConfig();
  const promptVersion = input.promptVersion ?? ANALYZE_PROMPT_VERSION;
  const fingerprint = buildCacheFingerprint({
    promptVersion,
    operation: input.operation,
    system: input.system,
    user: input.user,
    extra: input.cacheParts,
  });

  const mem = memoryCache.get(fingerprint);
  if (mem) {
    record({
      provider: "cache",
      model: "memory",
      operation: input.operation,
      inputTokensEst: 0,
      outputTokensEst: 0,
      latencyMs: 0,
      estimatedCostUsd: 0,
      cacheHit: true,
      at: new Date().toISOString(),
    });
    return {
      content: mem.content,
      provider: "cache",
      model: "memory",
      latencyMs: 0,
      inputTokensEst: 0,
      outputTokensEst: 0,
      estimatedCostUsd: 0,
      degraded: false,
      cacheHit: true,
    };
  }

  const disk = readPersistentCache(fingerprint);
  if (disk) {
    memoryCache.set(fingerprint, { content: disk.content, at: Date.now() });
    record({
      provider: "cache",
      model: disk.model,
      operation: input.operation,
      inputTokensEst: 0,
      outputTokensEst: 0,
      latencyMs: 0,
      estimatedCostUsd: 0,
      cacheHit: true,
      at: new Date().toISOString(),
    });
    return {
      content: disk.content,
      provider: "cache",
      model: disk.model,
      latencyMs: 0,
      inputTokensEst: 0,
      outputTokensEst: 0,
      estimatedCostUsd: 0,
      degraded: false,
      cacheHit: true,
    };
  }

  let result: LlmCallResult;
  if (cfg.provider === "ollama") {
    result = await completeOllama(input);
  } else if (cfg.provider === "openai") {
    result = await completeOpenAi(input);
  } else {
    result = {
      content: null,
      provider: "heuristic",
      model: "heuristic-v2",
      latencyMs: 0,
      inputTokensEst: 0,
      outputTokensEst: 0,
      estimatedCostUsd: 0,
      degraded: true,
      error: "SIGNAL_LLM_PROVIDER=heuristic — no remote/local model call.",
    };
  }

  if (result.content) {
    memoryCache.set(fingerprint, { content: result.content, at: Date.now() });
    writePersistentCache({
      content: result.content,
      provider: String(result.provider),
      model: result.model,
      promptVersion,
      createdAt: new Date().toISOString(),
      fingerprint,
    });
  }
  return result;
}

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
        "Ollama local ≈ $0 API. OpenAI bands assume gpt-4o-mini; cache reduces spend. Heuristic ≈ $0.",
    };
  });
}

export { checkOllamaHealth, getLlmConfig };
