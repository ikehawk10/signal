export type LlmProviderId = "ollama" | "openai" | "heuristic";

/** Bump when prompt text or expected output shape changes (invalidates cache). */
export const ANALYZE_PROMPT_VERSION = "signal-analyze-v6-adaptive-depth";
export const CHAT_PROMPT_VERSION = "signal-chat-v4-epistemic";

/**
 * Cache schema version — bump when validation/normalization rules change so
 * previously cached invalid JSON cannot poison later attempts.
 */
export const LLM_CACHE_SCHEMA_VERSION = "cache-schema-v4-adaptive-reasoning";

/**
 * One observed founder MacBook success (smoke ~147s, one repair).
 * Defaults — not a fabricated multi-run benchmark. Override via env.
 */
export const FOUNDER_OLLAMA_BASELINE = {
  numPredict: 2048,
  numCtx: 8192,
  timeoutMs: 600_000,
  note: "Single observed successful local smoke; not a representative latency claim.",
} as const;

export interface LlmRuntimeConfig {
  provider: LlmProviderId;
  openaiModel: string;
  ollamaBaseUrl: string;
  ollamaModel: string;
  ollamaConcurrency: number;
  ollamaTimeoutMs: number;
  ollamaMaxRetries: number;
  ollamaNumCtx: number;
  ollamaNumPredict: number;
  allowHeuristicFallback: boolean;
  openaiAuthorized: boolean;
}

export function resolveProvider(): LlmProviderId {
  const raw = (process.env.SIGNAL_LLM_PROVIDER ?? "").trim().toLowerCase();
  if (raw === "ollama" || raw === "openai" || raw === "heuristic") return raw;
  if (raw) {
    // Unknown/typo values must not quietly enable paid OpenAI.
    console.warn(
      `[signal-llm] Unknown SIGNAL_LLM_PROVIDER="${raw}" — using heuristic. Valid: ollama|openai|heuristic.`,
    );
    return "heuristic";
  }
  // Back-compat only when unset: OpenAI key → openai.
  if (process.env.OPENAI_API_KEY) return "openai";
  return "heuristic";
}

export function getLlmConfig(): LlmRuntimeConfig {
  const provider = resolveProvider();
  return {
    provider,
    openaiModel: process.env.OPENAI_MODEL ?? "gpt-4o-mini",
    ollamaBaseUrl: (process.env.OLLAMA_BASE_URL ?? "http://localhost:11434").replace(
      /\/$/,
      "",
    ),
    ollamaModel: process.env.OLLAMA_MODEL ?? "qwen3:4b",
    ollamaConcurrency: Math.max(1, Number(process.env.OLLAMA_CONCURRENCY ?? 1) || 1),
    // Align defaults to one observed founder success; do not starve schema completion.
    ollamaTimeoutMs: Math.max(
      5_000,
      Number(process.env.OLLAMA_TIMEOUT_MS ?? FOUNDER_OLLAMA_BASELINE.timeoutMs) ||
        FOUNDER_OLLAMA_BASELINE.timeoutMs,
    ),
    ollamaMaxRetries: Math.max(0, Number(process.env.OLLAMA_MAX_RETRIES ?? 2) || 2),
    ollamaNumCtx: Math.max(
      1024,
      Number(process.env.OLLAMA_NUM_CTX ?? FOUNDER_OLLAMA_BASELINE.numCtx) ||
        FOUNDER_OLLAMA_BASELINE.numCtx,
    ),
    ollamaNumPredict: Math.max(
      256,
      Number(process.env.OLLAMA_NUM_PREDICT ?? FOUNDER_OLLAMA_BASELINE.numPredict) ||
        FOUNDER_OLLAMA_BASELINE.numPredict,
    ),
    // Never silently fall back when an AI provider is selected unless explicitly allowed.
    allowHeuristicFallback:
      process.env.SIGNAL_ALLOW_HEURISTIC_FALLBACK === "true" ||
      provider === "heuristic",
    // Paid OpenAI only when explicitly selected (or legacy key+unset provider).
    openaiAuthorized:
      provider === "openai" && Boolean(process.env.OPENAI_API_KEY),
  };
}
