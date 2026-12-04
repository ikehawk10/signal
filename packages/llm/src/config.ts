export type LlmProviderId = "ollama" | "openai" | "heuristic";

export type OpenAiReasoningEffort =
  | "none"
  | "minimal"
  | "low"
  | "medium"
  | "high"
  | "xhigh"
  | "max";

/** Bump when prompt text or expected output shape changes (invalidates cache). */
export const ANALYZE_PROMPT_VERSION = "signal-analyze-v8-editorial-synthesis";
export const CHAT_PROMPT_VERSION = "signal-chat-v5-packet-aware";

/**
 * Cache schema version — bump when validation/normalization rules change so
 * previously cached invalid JSON cannot poison later attempts.
 */
export const LLM_CACHE_SCHEMA_VERSION = "cache-schema-v5-openai-responses";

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

/** Phase 3.1 commercial experiment defaults (gpt-6.2-sol). */
export const OPENAI_EXPERIMENT_DEFAULTS = {
  model: "gpt-6.2-sol",
  reasoningEffort: "medium" as OpenAiReasoningEffort,
  spendingLimitUsd: 10,
  timeoutMs: 180_000,
  maxRetries: 2,
  /** Conservative max completion tokens used for pre-dispatch budget reservation. */
  maxOutputTokensReserve: 4_096,
  note: "Founder-authorized commercial intelligence experiment; agents must not initiate paid calls.",
} as const;

export interface LlmRuntimeConfig {
  provider: LlmProviderId;
  openaiModel: string;
  openaiReasoningEffort: OpenAiReasoningEffort;
  openaiTimeoutMs: number;
  openaiMaxRetries: number;
  openaiMaxOutputTokens: number;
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

const REASONING_EFFORTS: OpenAiReasoningEffort[] = [
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
];

export function resolveReasoningEffort(
  raw: string | undefined,
): OpenAiReasoningEffort {
  const v = (raw ?? "").trim().toLowerCase() as OpenAiReasoningEffort;
  if (REASONING_EFFORTS.includes(v)) return v;
  return OPENAI_EXPERIMENT_DEFAULTS.reasoningEffort;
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
  // Never select a paid provider merely because OPENAI_API_KEY exists.
  // Explicit SIGNAL_LLM_PROVIDER=openai is required for commercial inference.
  if (process.env.OPENAI_API_KEY) {
    console.warn(
      "[signal-llm] OPENAI_API_KEY is set but SIGNAL_LLM_PROVIDER is unset — using heuristic. Set SIGNAL_LLM_PROVIDER=openai explicitly for paid inference.",
    );
  }
  return "heuristic";
}

export function getLlmConfig(): LlmRuntimeConfig {
  const provider = resolveProvider();
  return {
    provider,
    openaiModel: process.env.OPENAI_MODEL ?? OPENAI_EXPERIMENT_DEFAULTS.model,
    openaiReasoningEffort: resolveReasoningEffort(
      process.env.OPENAI_REASONING_EFFORT,
    ),
    openaiTimeoutMs: Math.max(
      5_000,
      Number(process.env.OPENAI_TIMEOUT_MS ?? OPENAI_EXPERIMENT_DEFAULTS.timeoutMs) ||
        OPENAI_EXPERIMENT_DEFAULTS.timeoutMs,
    ),
    openaiMaxRetries: Math.max(
      0,
      Number(process.env.OPENAI_MAX_RETRIES ?? OPENAI_EXPERIMENT_DEFAULTS.maxRetries) ||
        OPENAI_EXPERIMENT_DEFAULTS.maxRetries,
    ),
    openaiMaxOutputTokens: Math.max(
      256,
      Number(
        process.env.OPENAI_MAX_OUTPUT_TOKENS ??
          OPENAI_EXPERIMENT_DEFAULTS.maxOutputTokensReserve,
      ) || OPENAI_EXPERIMENT_DEFAULTS.maxOutputTokensReserve,
    ),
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
    // Paid OpenAI only when explicitly selected AND key present.
    openaiAuthorized:
      provider === "openai" && Boolean(process.env.OPENAI_API_KEY),
  };
}
