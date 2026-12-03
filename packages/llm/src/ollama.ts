import { getLlmConfig, type LlmRuntimeConfig } from "./config.js";
import { estimateTokens } from "./tokens.js";

export interface OllamaHealth {
  ok: boolean;
  baseUrl: string;
  models: string[];
  modelAvailable: boolean;
  requestedModel: string;
  error?: string;
  latencyMs?: number;
}

export interface OllamaChatResult {
  content: string | null;
  latencyMs: number;
  inputTokensEst: number;
  outputTokensEst: number;
  evalCount?: number;
  promptEvalCount?: number;
  evalDurationNs?: number;
  loadDurationNs?: number;
  /** Ollama stop reason — `length` means output truncated by num_predict. */
  doneReason?: string;
  truncated: boolean;
  error?: string;
}

let queue: Promise<void> = Promise.resolve();

function withConcurrency<T>(fn: () => Promise<T>, concurrency: number): Promise<T> {
  if (concurrency <= 1) {
    const run = queue.then(fn, fn);
    queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
  return fn();
}

export async function checkOllamaHealth(
  cfg: LlmRuntimeConfig = getLlmConfig(),
): Promise<OllamaHealth> {
  const started = Date.now();
  try {
    const res = await fetch(`${cfg.ollamaBaseUrl}/api/tags`, {
      signal: AbortSignal.timeout(Math.min(cfg.ollamaTimeoutMs, 8_000)),
    });
    const latencyMs = Date.now() - started;
    if (!res.ok) {
      return {
        ok: false,
        baseUrl: cfg.ollamaBaseUrl,
        models: [],
        modelAvailable: false,
        requestedModel: cfg.ollamaModel,
        error: `Ollama /api/tags HTTP ${res.status}`,
        latencyMs,
      };
    }
    const data = (await res.json()) as {
      models?: Array<{ name?: string; model?: string }>;
    };
    const models = (data.models ?? [])
      .map((m) => m.name || m.model || "")
      .filter(Boolean);
    // Exact tag match only (qwen3:8b must not satisfy qwen3:4b).
    // Also accept "name:latest" when requested model has no tag and equals base name.
    const requested = cfg.ollamaModel;
    const modelAvailable = models.some((m) => {
      if (m === requested) return true;
      if (!requested.includes(":") && (m === `${requested}:latest` || m.startsWith(`${requested}:`))) {
        return true;
      }
      return false;
    });
    return {
      ok: true,
      baseUrl: cfg.ollamaBaseUrl,
      models,
      modelAvailable,
      requestedModel: cfg.ollamaModel,
      latencyMs,
      error: modelAvailable
        ? undefined
        : `Model ${cfg.ollamaModel} not found. Available: ${models.join(", ") || "(none)"}`,
    };
  } catch (err) {
    return {
      ok: false,
      baseUrl: cfg.ollamaBaseUrl,
      models: [],
      modelAvailable: false,
      requestedModel: cfg.ollamaModel,
      error: err instanceof Error ? err.message : String(err),
      latencyMs: Date.now() - started,
    };
  }
}

/**
 * Native Ollama chat with structured JSON Schema `format` (preferred) or
 * generic JSON mode. Disables thinking when supported.
 * Server-side only — never expose base URL to the browser.
 */
export async function ollamaChatJson(input: {
  system: string;
  user: string;
  cfg?: LlmRuntimeConfig;
  /** Explicit JSON Schema object for Ollama constrained decoding (not `"json"`). */
  formatSchema?: Record<string, unknown>;
  numPredict?: number;
}): Promise<OllamaChatResult> {
  const cfg = input.cfg ?? getLlmConfig();
  return withConcurrency(async () => {
    let lastError = "";
    for (let attempt = 0; attempt <= cfg.ollamaMaxRetries; attempt++) {
      const started = Date.now();
      try {
        const body: Record<string, unknown> = {
          model: cfg.ollamaModel,
          stream: false,
          // Prefer explicit schema so 4B models emit the right field types.
          format: input.formatSchema ?? "json",
          messages: [
            { role: "system", content: input.system },
            { role: "user", content: input.user },
          ],
          options: {
            temperature: 0.1,
            num_ctx: cfg.ollamaNumCtx,
            num_predict: input.numPredict ?? cfg.ollamaNumPredict,
          },
          // Qwen3 / recent Ollama: disable extended thinking for structured jobs
          think: false,
        };
        const res = await fetch(`${cfg.ollamaBaseUrl}/api/chat`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(cfg.ollamaTimeoutMs),
        });
        const latencyMs = Date.now() - started;
        if (!res.ok) {
          lastError = `Ollama HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`;
          continue;
        }
        const data = (await res.json()) as {
          message?: { content?: string };
          eval_count?: number;
          prompt_eval_count?: number;
          eval_duration?: number;
          load_duration?: number;
          done_reason?: string;
        };
        const content = data.message?.content ?? null;
        const doneReason = data.done_reason;
        const truncated = doneReason === "length";
        return {
          content: truncated ? null : content,
          latencyMs,
          inputTokensEst: data.prompt_eval_count ?? estimateTokens(input.system + input.user),
          outputTokensEst: data.eval_count ?? estimateTokens(content ?? ""),
          evalCount: data.eval_count,
          promptEvalCount: data.prompt_eval_count,
          evalDurationNs: data.eval_duration,
          loadDurationNs: data.load_duration,
          doneReason,
          truncated,
          error: truncated
            ? `Ollama truncated output (done_reason=length, eval_count=${data.eval_count ?? "?"}). Incomplete JSON is not publishable — raise OLLAMA_NUM_PREDICT or reduce schema.`
            : undefined,
        };
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
      }
    }
    return {
      content: null,
      latencyMs: 0,
      inputTokensEst: estimateTokens(input.system + input.user),
      outputTokensEst: 0,
      truncated: false,
      error: lastError || "Ollama request failed",
    };
  }, cfg.ollamaConcurrency);
}
