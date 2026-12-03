import { contentHash } from "@signal/domain";
import {
  buildCacheFingerprint,
  readPersistentCache,
  writePersistentCache,
  deletePersistentCache,
  clearPersistentCacheForTests,
} from "./cache.js";
import {
  ANALYZE_PROMPT_VERSION,
  LLM_CACHE_SCHEMA_VERSION,
  getLlmConfig,
  type LlmProviderId,
} from "./config.js";
import { checkOllamaHealth, ollamaChatJson } from "./ollama.js";
import { estimateCostUsd, estimateTokens } from "./tokens.js";

export type ProviderName = LlmProviderId | "cache";

export type LlmFailureClass =
  | "none"
  | "auth"
  | "unavailable"
  | "timeout"
  | "truncated"
  | "empty"
  | "validation"
  | "spending_limit"
  | "provider_error";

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
  /** Fingerprint used for cache — callers commit validated content with this. */
  fingerprint?: string;
  promptVersion?: string;
  doneReason?: string;
  truncated?: boolean;
  evalCount?: number;
  failureClass?: LlmFailureClass;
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
  doneReason?: string;
  truncated?: boolean;
  evalCount?: number;
  failureClass?: LlmFailureClass;
}

export function classifyLlmFailure(error?: string, truncated?: boolean): LlmFailureClass {
  if (truncated) return "truncated";
  if (!error) return "none";
  const e = error.toLowerCase();
  if (/spending limit/.test(e)) return "spending_limit";
  if (/not authorized|api key|401|403/.test(e)) return "auth";
  if (/timeout|aborted|abort/.test(e)) return "timeout";
  if (/truncated|done_reason=length/.test(e)) return "truncated";
  if (/econn|enotfound|unavailable|not found|http 5/.test(e)) return "unavailable";
  if (/empty/.test(e)) return "empty";
  if (/zod|validation|json/.test(e)) return "validation";
  return "provider_error";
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

/**
 * Persist only after caller Zod-validates. Never cache raw/unvalidated model output.
 */
export function commitValidatedCache(input: {
  fingerprint: string;
  content: string;
  provider: string;
  model: string;
  promptVersion: string;
}): void {
  memoryCache.set(input.fingerprint, { content: input.content, at: Date.now() });
  writePersistentCache({
    content: input.content,
    provider: input.provider,
    model: input.model,
    promptVersion: input.promptVersion,
    cacheSchemaVersion: LLM_CACHE_SCHEMA_VERSION,
    createdAt: new Date().toISOString(),
    fingerprint: input.fingerprint,
    validated: true,
  });
}

export function invalidateCacheEntry(fingerprint: string): void {
  memoryCache.delete(fingerprint);
  deletePersistentCache(fingerprint);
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
  formatSchema?: Record<string, unknown>;
  numPredict?: number;
}): Promise<LlmCallResult> {
  const cfg = getLlmConfig();
  const health = await checkOllamaHealth(cfg);
  if (!health.ok || !health.modelAvailable) {
    const error = health.error ?? "Ollama unavailable";
    return {
      content: null,
      provider: "ollama",
      model: cfg.ollamaModel,
      latencyMs: health.latencyMs ?? 0,
      inputTokensEst: 0,
      outputTokensEst: 0,
      estimatedCostUsd: 0,
      degraded: true,
      error,
      failureClass: classifyLlmFailure(error),
    };
  }
  const result = await ollamaChatJson({
    system: input.system,
    user: input.user,
    cfg,
    formatSchema: input.formatSchema,
    numPredict: input.numPredict,
  });
  const tokensPerSecond =
    result.evalCount && result.evalDurationNs
      ? result.evalCount / (result.evalDurationNs / 1e9)
      : undefined;
  if (!result.content) {
    const error = result.error ?? "Empty Ollama response";
    return {
      content: null,
      provider: "ollama",
      model: cfg.ollamaModel,
      latencyMs: result.latencyMs,
      inputTokensEst: result.inputTokensEst,
      outputTokensEst: result.outputTokensEst,
      estimatedCostUsd: 0,
      degraded: true,
      error,
      tokensPerSecond,
      doneReason: result.doneReason,
      truncated: result.truncated,
      evalCount: result.evalCount,
      failureClass: classifyLlmFailure(error, result.truncated),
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
    doneReason: result.doneReason,
    truncated: result.truncated,
    evalCount: result.evalCount,
    failureClass: "none",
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
    doneReason: result.doneReason,
    truncated: false,
    evalCount: result.evalCount,
    failureClass: "none",
  };
}

/**
 * Provider-agnostic JSON completion.
 * Does NOT write persistent cache until `commitValidatedCache` after Zod success.
 * Optional `acceptCached` rejects poisoned legacy entries.
 */
export async function completeJson(input: {
  system: string;
  user: string;
  operation: string;
  cacheParts?: string[];
  promptVersion?: string;
  formatSchema?: Record<string, unknown>;
  numPredict?: number;
  /** Return false to treat a cache hit as a miss and delete it. */
  acceptCached?: (content: string) => boolean;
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
    if (input.acceptCached && !input.acceptCached(mem.content)) {
      invalidateCacheEntry(fingerprint);
    } else {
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
        fingerprint,
        promptVersion,
      };
    }
  }

  const disk = readPersistentCache(fingerprint);
  if (disk) {
    if (input.acceptCached && !input.acceptCached(disk.content)) {
      invalidateCacheEntry(fingerprint);
    } else {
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
        fingerprint,
        promptVersion,
      };
    }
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

  // Intentionally do not write cache here — callers commit after Zod validation.
  return {
    ...result,
    fingerprint,
    promptVersion,
  };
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
