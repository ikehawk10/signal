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
  OPENAI_EXPERIMENT_DEFAULTS,
  getLlmConfig,
  type LlmProviderId,
} from "./config.js";
import { checkOllamaHealth, ollamaChatJson } from "./ollama.js";
import { checkOpenAiAuthorization, openaiResponsesJson } from "./openai.js";
import {
  estimateCacheSavingsUsd,
  estimateCostUsd,
  estimateReservedCostUsd,
  estimateTokens,
} from "./tokens.js";
import {
  clearUsageStoreForTests,
  isTestEnvironment,
  readUsageStore,
  writeUsageStore,
  type UsageStoreSnapshot,
} from "./usage-store.js";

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
  | "rate_limit"
  | "refusal"
  | "incomplete"
  | "provider_error";

export interface LlmCallResult {
  content: string | null;
  provider: ProviderName;
  model: string;
  latencyMs: number;
  inputTokensEst: number;
  outputTokensEst: number;
  cachedInputTokens?: number;
  reasoningTokens?: number;
  estimatedCostUsd: number;
  cacheSavingsUsd?: number;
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
  refusal?: string;
}

export interface CostLedgerEntry {
  provider: string;
  model: string;
  operation: string;
  inputTokensEst: number;
  outputTokensEst: number;
  cachedInputTokens?: number;
  reasoningTokens?: number;
  latencyMs: number;
  estimatedCostUsd: number;
  cacheSavingsUsd?: number;
  cacheHit: boolean;
  at: string;
  doneReason?: string;
  truncated?: boolean;
  evalCount?: number;
  failureClass?: LlmFailureClass;
  reservedUsd?: number;
}

const memoryCache = new Map<string, { content: string; at: number }>();
const ledger: CostLedgerEntry[] = [];
let spentUsd = 0;
let reservedUsd = 0;
let validationFailures = 0;
let sessionInputTokens = 0;
let sessionCachedInputTokens = 0;
let sessionOutputTokens = 0;
let sessionReasoningTokens = 0;
let sessionCacheSavingsUsd = 0;
let sessionCalls = 0;
let hydrated = false;
let usageStoreCorrupt = false;
let usageStoreCorruptError: string | undefined;

export { estimateTokens, estimateCostUsd, clearPersistentCacheForTests };

function hydrateFromDisk(): void {
  if (hydrated) return;
  hydrated = true;
  const result = readUsageStore();
  if (!result.ok) {
    // Fail closed: treat budget as exhausted and refuse paid dispatch.
    usageStoreCorrupt = true;
    usageStoreCorruptError = result.error;
    spentUsd = getSpendingLimitUsd();
    reservedUsd = 0;
    console.error(
      `[signal-llm] ${result.error} (path=${result.path}). Fail-closed: refusing further paid inference until the ledger is repaired.`,
    );
    return;
  }
  usageStoreCorrupt = false;
  usageStoreCorruptError = undefined;
  const snap = result.snapshot;
  spentUsd = snap.spentUsd;
  reservedUsd = 0; // in-flight reservations do not survive process death
  validationFailures = Math.max(validationFailures, snap.validationFailures);
  sessionInputTokens = snap.inputTokens;
  sessionCachedInputTokens = snap.cachedInputTokens;
  sessionOutputTokens = snap.outputTokens;
  sessionReasoningTokens = snap.reasoningTokens;
  sessionCacheSavingsUsd = snap.cacheSavingsUsd;
  sessionCalls = snap.calls;
}

function persistUsage(): void {
  hydrateFromDisk();
  // Never overwrite a corrupt ledger with zeros — keep evidence for repair.
  if (usageStoreCorrupt) return;
  const snap: UsageStoreSnapshot = {
    spentUsd,
    reservedUsd,
    inputTokens: sessionInputTokens,
    cachedInputTokens: sessionCachedInputTokens,
    outputTokens: sessionOutputTokens,
    reasoningTokens: sessionReasoningTokens,
    calls: sessionCalls,
    validationFailures,
    cacheSavingsUsd: sessionCacheSavingsUsd,
    updatedAt: new Date().toISOString(),
  };
  writeUsageStore(snap);
}

export function getSpendingLimitUsd(): number {
  const raw = process.env.SIGNAL_LLM_SPENDING_LIMIT_USD;
  if (!raw) return OPENAI_EXPERIMENT_DEFAULTS.spendingLimitUsd;
  const n = Number(raw);
  return Number.isFinite(n) ? n : OPENAI_EXPERIMENT_DEFAULTS.spendingLimitUsd;
}

export function getSpentUsd(): number {
  hydrateFromDisk();
  return spentUsd;
}

export function getReservedUsd(): number {
  hydrateFromDisk();
  return reservedUsd;
}

export function getRemainingBudgetUsd(): number {
  hydrateFromDisk();
  return Math.max(0, getSpendingLimitUsd() - spentUsd - reservedUsd);
}

export function getCostLedger(): CostLedgerEntry[] {
  return [...ledger];
}

export function getValidationFailureCount(): number {
  return validationFailures;
}

export function getUsageTotals(): {
  spentUsd: number;
  reservedUsd: number;
  remainingUsd: number;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  cacheSavingsUsd: number;
  validationFailures: number;
  limitUsd: number;
  calls: number;
  ledgerCorrupt: boolean;
  ledgerError?: string;
} {
  hydrateFromDisk();
  return {
    spentUsd,
    reservedUsd,
    remainingUsd: getRemainingBudgetUsd(),
    inputTokens: sessionInputTokens,
    cachedInputTokens: sessionCachedInputTokens,
    outputTokens: sessionOutputTokens,
    reasoningTokens: sessionReasoningTokens,
    cacheSavingsUsd: sessionCacheSavingsUsd,
    validationFailures,
    limitUsd: getSpendingLimitUsd(),
    calls: sessionCalls,
    ledgerCorrupt: usageStoreCorrupt,
    ledgerError: usageStoreCorruptError,
  };
}

export function getUsageStoreHealth(): {
  ok: boolean;
  error?: string;
} {
  hydrateFromDisk();
  if (usageStoreCorrupt) {
    return { ok: false, error: usageStoreCorruptError };
  }
  return { ok: true };
}

/**
 * Run-level metrics checkpoint for compare/smoke reporting.
 * Does NOT reset persistent cumulative spend.
 */
export function beginRunMetrics(): { ledgerIndex: number } {
  hydrateFromDisk();
  return { ledgerIndex: ledger.length };
}

/** Entries recorded since a `beginRunMetrics` checkpoint (in-memory only). */
export function getRunLedgerDelta(checkpoint: { ledgerIndex: number }): CostLedgerEntry[] {
  return ledger.slice(checkpoint.ledgerIndex);
}

export function summarizeRunLedger(entries: CostLedgerEntry[]): {
  costUsd: number;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  cacheSavingsUsd: number;
  calls: number;
  cacheHits: number;
  latencyMs: number;
} {
  return {
    costUsd: entries.reduce((s, e) => s + e.estimatedCostUsd, 0),
    inputTokens: entries.reduce((s, e) => s + e.inputTokensEst, 0),
    cachedInputTokens: entries.reduce((s, e) => s + (e.cachedInputTokens ?? 0), 0),
    outputTokens: entries.reduce((s, e) => s + e.outputTokensEst, 0),
    reasoningTokens: entries.reduce((s, e) => s + (e.reasoningTokens ?? 0), 0),
    cacheSavingsUsd: entries.reduce((s, e) => s + (e.cacheSavingsUsd ?? 0), 0),
    calls: entries.filter((e) => !e.cacheHit && e.provider !== "cache").length,
    cacheHits: entries.filter((e) => e.cacheHit).length,
    latencyMs: entries.reduce((s, e) => s + e.latencyMs, 0),
  };
}

export function recordValidationFailure(): void {
  validationFailures += 1;
  persistUsage();
}

/**
 * Test-only reset. Throws outside Vitest / NODE_ENV=test so production CLIs
 * (compare, smoke, benchmark, pipeline) cannot wipe the cumulative spend ledger.
 */
export function resetCostLedgerForTests(): void {
  if (!isTestEnvironment()) {
    throw new Error(
      "resetCostLedgerForTests is test-only and must not run from production CLIs",
    );
  }
  spentUsd = 0;
  reservedUsd = 0;
  ledger.length = 0;
  memoryCache.clear();
  validationFailures = 0;
  sessionInputTokens = 0;
  sessionCachedInputTokens = 0;
  sessionOutputTokens = 0;
  sessionReasoningTokens = 0;
  sessionCacheSavingsUsd = 0;
  sessionCalls = 0;
  usageStoreCorrupt = false;
  usageStoreCorruptError = undefined;
  hydrated = true;
  clearUsageStoreForTests();
  clearPersistentCacheForTests();
}

/**
 * Test-only: append a realistic unpaid inference ledger entry so budget
 * wrappers can settle usage deltas without paid provider calls.
 */
export function recordSimulatedInferenceForTests(input: {
  operation: string;
  estimatedCostUsd: number;
  inputTokensEst?: number;
  outputTokensEst?: number;
  model?: string;
}): void {
  if (!isTestEnvironment()) {
    throw new Error(
      "recordSimulatedInferenceForTests is test-only and must not run from production CLIs",
    );
  }
  const cfg = getLlmConfig();
  record({
    provider: "simulated",
    model: input.model ?? cfg.openaiModel,
    operation: input.operation,
    inputTokensEst: input.inputTokensEst ?? 0,
    outputTokensEst: input.outputTokensEst ?? 0,
    latencyMs: 0,
    estimatedCostUsd: Math.max(0, input.estimatedCostUsd),
    cacheHit: false,
    at: new Date().toISOString(),
    failureClass: "none",
  });
}

/**
 * Test-only: drop in-memory hydrate state and reload from disk
 * (simulates process restart without wiping the ledger file).
 */
export function rehydrateUsageFromDiskForTests(): void {
  if (!isTestEnvironment()) {
    throw new Error(
      "rehydrateUsageFromDiskForTests is test-only and must not run from production CLIs",
    );
  }
  hydrated = false;
  usageStoreCorrupt = false;
  usageStoreCorruptError = undefined;
  ledger.length = 0;
  memoryCache.clear();
  hydrateFromDisk();
}

function record(entry: CostLedgerEntry) {
  hydrateFromDisk();
  ledger.push(entry);
  if (!entry.cacheHit) {
    spentUsd += entry.estimatedCostUsd;
    sessionInputTokens += entry.inputTokensEst;
    sessionCachedInputTokens += entry.cachedInputTokens ?? 0;
    sessionOutputTokens += entry.outputTokensEst;
    sessionReasoningTokens += entry.reasoningTokens ?? 0;
    sessionCacheSavingsUsd += entry.cacheSavingsUsd ?? 0;
    if (entry.provider !== "cache") sessionCalls += 1;
  }
  persistUsage();
}

/**
 * Reserve estimated max cost before a paid dispatch. Returns false if budget
 * would be exceeded — caller must not call the paid API.
 */
export function reserveBudgetUsd(amount: number): boolean {
  hydrateFromDisk();
  if (usageStoreCorrupt) return false;
  if (amount <= 0) return true;
  if (spentUsd + reservedUsd + amount > getSpendingLimitUsd() + 1e-9) {
    return false;
  }
  reservedUsd += amount;
  persistUsage();
  return true;
}

export function releaseReservation(amount: number): void {
  hydrateFromDisk();
  reservedUsd = Math.max(0, reservedUsd - Math.max(0, amount));
  persistUsage();
}

export function classifyLlmFailure(
  error?: string,
  truncated?: boolean,
): LlmFailureClass {
  if (truncated) return "truncated";
  if (!error) return "none";
  const e = error.toLowerCase();
  if (/spending limit|budget/.test(e)) return "spending_limit";
  if (/refusal|model refusal/.test(e)) return "refusal";
  if (/incomplete/.test(e)) return "incomplete";
  if (/rate.?limit|http 429/.test(e)) return "rate_limit";
  if (/not authorized|api key|401|403/.test(e)) return "auth";
  if (/timeout|aborted|abort/.test(e)) return "timeout";
  if (/truncated|done_reason=length|max_output_tokens/.test(e)) return "truncated";
  if (/econn|enotfound|unavailable|not found|http 5/.test(e)) return "unavailable";
  if (/empty/.test(e)) return "empty";
  if (/zod|validation|json/.test(e)) return "validation";
  return "provider_error";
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
  formatSchema?: Record<string, unknown>;
  numPredict?: number;
  schemaName?: string;
}): Promise<LlmCallResult> {
  const cfg = getLlmConfig();
  const auth = checkOpenAiAuthorization(cfg);
  if (!auth.ok || !cfg.openaiAuthorized) {
    const error =
      auth.error ??
      "OpenAI not authorized. Set SIGNAL_LLM_PROVIDER=openai and OPENAI_API_KEY explicitly. No paid calls otherwise.";
    return {
      content: null,
      provider: "openai",
      model: cfg.openaiModel,
      latencyMs: 0,
      inputTokensEst: 0,
      outputTokensEst: 0,
      estimatedCostUsd: 0,
      degraded: true,
      error,
      failureClass: "auth",
    };
  }

  if (!input.formatSchema) {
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
        "OpenAI Responses path requires a strict JSON Schema (formatSchema). Refusing unstructured paid call.",
      failureClass: "validation",
    };
  }

  const ledgerHealth = getUsageStoreHealth();
  if (!ledgerHealth.ok) {
    return {
      content: null,
      provider: "openai",
      model: "usage-ledger-corrupt",
      latencyMs: 0,
      inputTokensEst: 0,
      outputTokensEst: 0,
      estimatedCostUsd: 0,
      degraded: true,
      error: `Usage ledger fail-closed: ${ledgerHealth.error ?? "unreadable"}. Refusing paid dispatch (will not reset spend to zero).`,
      failureClass: "spending_limit",
    };
  }

  const model = cfg.openaiModel;
  // Include JSON schema in the reservation — it ships with the paid request.
  const schemaText = input.formatSchema
    ? JSON.stringify(input.formatSchema)
    : "";
  const inputTokensEst = estimateTokens(input.system + input.user + schemaText);
  const maxOut = input.numPredict ?? cfg.openaiMaxOutputTokens;
  const reserved = estimateReservedCostUsd(model, inputTokensEst, maxOut);

  if (!reserveBudgetUsd(reserved)) {
    return {
      content: null,
      provider: "openai",
      model: "spending-limit",
      latencyMs: 0,
      inputTokensEst,
      outputTokensEst: 0,
      estimatedCostUsd: 0,
      degraded: true,
      error: `LLM spending limit: remaining $${getRemainingBudgetUsd().toFixed(4)} insufficient for reserved $${reserved.toFixed(4)} (limit $${getSpendingLimitUsd()}). No paid dispatch.`,
      failureClass: "spending_limit",
    };
  }

  try {
    const result = await openaiResponsesJson({
      system: input.system,
      user: input.user,
      formatSchema: input.formatSchema,
      schemaName: input.schemaName ?? input.operation.replace(/[^a-z0-9_]/gi, "_").slice(0, 64),
      cfg,
      maxOutputTokens: maxOut,
    });

    const usage = result.usage;
    const inTok = usage.inputTokens || inputTokensEst;
    const outTok = usage.outputTokens;
    const cachedTok = usage.cachedInputTokens;
    const reasoningTok = usage.reasoningTokens;
    const estimatedCostUsd = estimateCostUsd(model, inTok, outTok, cachedTok);
    const cacheSavingsUsd = estimateCacheSavingsUsd(model, inTok, cachedTok);

    if (!result.content) {
      const error = result.error ?? "Empty OpenAI response";
      const failureClass = classifyLlmFailure(error, result.truncated);
      // Failed paid attempts still consume tokens when usage was reported.
      if (inTok > 0 || outTok > 0) {
        record({
          provider: "openai",
          model,
          operation: input.operation,
          inputTokensEst: inTok,
          outputTokensEst: outTok,
          cachedInputTokens: cachedTok,
          reasoningTokens: reasoningTok,
          latencyMs: result.latencyMs,
          estimatedCostUsd,
          cacheSavingsUsd,
          cacheHit: false,
          at: new Date().toISOString(),
          truncated: result.truncated,
          failureClass,
          reservedUsd: reserved,
        });
      }
      return {
        content: null,
        provider: "openai",
        model,
        latencyMs: result.latencyMs,
        inputTokensEst: inTok,
        outputTokensEst: outTok,
        cachedInputTokens: cachedTok,
        reasoningTokens: reasoningTok,
        estimatedCostUsd,
        cacheSavingsUsd,
        degraded: true,
        error,
        truncated: result.truncated,
        failureClass,
        refusal: result.refusal,
      };
    }

    record({
      provider: "openai",
      model,
      operation: input.operation,
      inputTokensEst: inTok,
      outputTokensEst: outTok,
      cachedInputTokens: cachedTok,
      reasoningTokens: reasoningTok,
      latencyMs: result.latencyMs,
      estimatedCostUsd,
      cacheSavingsUsd,
      cacheHit: false,
      at: new Date().toISOString(),
      failureClass: "none",
      reservedUsd: reserved,
    });

    return {
      content: result.content,
      provider: "openai",
      model,
      latencyMs: result.latencyMs,
      inputTokensEst: inTok,
      outputTokensEst: outTok,
      cachedInputTokens: cachedTok,
      reasoningTokens: reasoningTok,
      estimatedCostUsd,
      cacheSavingsUsd,
      degraded: false,
      failureClass: "none",
    };
  } finally {
    releaseReservation(reserved);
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
  schemaName?: string;
  /** Return false to treat a cache hit as a miss and delete it. */
  acceptCached?: (content: string) => boolean;
  /**
   * Recovery mode: serve durable cache hits only. On miss, fail closed without
   * any paid provider / network dispatch.
   */
  cacheOnly?: boolean;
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

  if (input.cacheOnly) {
    return {
      content: null,
      provider: cfg.provider,
      model: "cache-only-miss",
      latencyMs: 0,
      inputTokensEst: 0,
      outputTokensEst: 0,
      estimatedCostUsd: 0,
      degraded: true,
      error: `Cache-only recovery: no durable LLM cache entry for ${input.operation} (refusing paid dispatch).`,
      failureClass: "provider_error",
      fingerprint,
      promptVersion,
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
  const perStory = estimateCostUsd("gpt-6.2-sol", tokensIn, tokensOut);
  return [1, 100, 1000].map((dau) => {
    const base = dau * perUserStories * days * perStory;
    return {
      dau,
      monthlyUsdLow: Number((base * 0.6).toFixed(2)),
      monthlyUsdHigh: Number((base * 1.8).toFixed(2)),
      notes:
        "Ollama local ≈ $0 API. OpenAI bands assume gpt-6.2-sol list prices ($2/$10/MTok; cached input $0.10/MTok). Heuristic ≈ $0.",
    };
  });
}

export { checkOllamaHealth, checkOpenAiAuthorization, getLlmConfig };
