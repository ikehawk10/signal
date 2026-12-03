export type LlmProviderId = "ollama" | "openai" | "heuristic";

export const ANALYZE_PROMPT_VERSION = "signal-analyze-v3-ollama-compact";
export const CHAT_PROMPT_VERSION = "signal-chat-v2-ollama-compact";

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
    ollamaTimeoutMs: Math.max(
      5_000,
      Number(process.env.OLLAMA_TIMEOUT_MS ?? 180_000) || 180_000,
    ),
    ollamaMaxRetries: Math.max(0, Number(process.env.OLLAMA_MAX_RETRIES ?? 2) || 2),
    // Conservative context for Intel CPU + 4B
    ollamaNumCtx: Math.max(1024, Number(process.env.OLLAMA_NUM_CTX ?? 4096) || 4096),
    ollamaNumPredict: Math.max(
      128,
      Number(process.env.OLLAMA_NUM_PREDICT ?? 900) || 900,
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
