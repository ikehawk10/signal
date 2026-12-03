import {
  getLlmConfig,
  type LlmRuntimeConfig,
  type OpenAiReasoningEffort,
} from "./config.js";
import { estimateTokens } from "./tokens.js";

export interface OpenAiUsageBreakdown {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  totalTokens: number;
}

export interface OpenAiChatResult {
  content: string | null;
  latencyMs: number;
  usage: OpenAiUsageBreakdown;
  status?: string;
  incompleteReason?: string;
  refusal?: string;
  truncated: boolean;
  error?: string;
  httpStatus?: number;
  /** True when a retryable rate-limit / 5xx occurred on the last attempt. */
  rateLimited?: boolean;
}

function emptyUsage(): OpenAiUsageBreakdown {
  return {
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    totalTokens: 0,
  };
}

function parseUsage(data: {
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    total_tokens?: number;
    input_tokens_details?: { cached_tokens?: number };
    output_tokens_details?: { reasoning_tokens?: number };
  };
}): OpenAiUsageBreakdown {
  const u = data.usage;
  if (!u) return emptyUsage();
  return {
    inputTokens: u.input_tokens ?? 0,
    cachedInputTokens: u.input_tokens_details?.cached_tokens ?? 0,
    outputTokens: u.output_tokens ?? 0,
    reasoningTokens: u.output_tokens_details?.reasoning_tokens ?? 0,
    totalTokens: u.total_tokens ?? 0,
  };
}

function extractOutput(data: {
  output_text?: string;
  output?: Array<{
    type?: string;
    content?: Array<{ type?: string; text?: string; refusal?: string }>;
  }>;
  status?: string;
  incomplete_details?: { reason?: string };
}): {
  content: string | null;
  refusal?: string;
  truncated: boolean;
  incompleteReason?: string;
} {
  const incompleteReason = data.incomplete_details?.reason;
  const truncated =
    data.status === "incomplete" &&
    (incompleteReason === "max_output_tokens" || incompleteReason === "content_filter");

  // Prefer structured message inspection for refusals.
  for (const item of data.output ?? []) {
    if (item.type !== "message") continue;
    for (const part of item.content ?? []) {
      if (part.type === "refusal" && part.refusal) {
        return {
          content: null,
          refusal: part.refusal,
          truncated: false,
          incompleteReason,
        };
      }
    }
  }

  if (truncated) {
    return {
      content: null,
      truncated: true,
      incompleteReason,
    };
  }

  if (typeof data.output_text === "string" && data.output_text.trim()) {
    return { content: data.output_text, truncated: false, incompleteReason };
  }

  for (const item of data.output ?? []) {
    if (item.type !== "message") continue;
    for (const part of item.content ?? []) {
      if (part.type === "output_text" && part.text) {
        return { content: part.text, truncated: false, incompleteReason };
      }
    }
  }

  return { content: null, truncated: false, incompleteReason };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function retryAfterMs(res: Response, attempt: number): number {
  const header = res.headers.get("retry-after");
  if (header) {
    const sec = Number(header);
    if (Number.isFinite(sec) && sec >= 0) return Math.min(30_000, sec * 1000);
  }
  // Bounded exponential backoff: 1s, 2s, 4s…
  return Math.min(30_000, 1000 * 2 ** attempt);
}

/**
 * OpenAI Responses API with native structured outputs (strict JSON Schema)
 * and configurable reasoning effort. Server-side only.
 */
export async function openaiResponsesJson(input: {
  system: string;
  user: string;
  formatSchema: Record<string, unknown>;
  schemaName?: string;
  cfg?: LlmRuntimeConfig;
  maxOutputTokens?: number;
  reasoningEffort?: OpenAiReasoningEffort;
}): Promise<OpenAiChatResult> {
  const cfg = input.cfg ?? getLlmConfig();
  const model = cfg.openaiModel;
  const effort = input.reasoningEffort ?? cfg.openaiReasoningEffort;
  const maxOutputTokens = input.maxOutputTokens ?? cfg.openaiMaxOutputTokens;
  const apiKey = process.env.OPENAI_API_KEY;

  if (!apiKey) {
    return {
      content: null,
      latencyMs: 0,
      usage: emptyUsage(),
      truncated: false,
      error:
        "OPENAI_API_KEY missing — paid Responses API call refused (no silent substitute).",
    };
  }

  let lastError = "";
  let lastHttp = 0;
  let rateLimited = false;

  for (let attempt = 0; attempt <= cfg.openaiMaxRetries; attempt++) {
    const started = Date.now();
    try {
      const body: Record<string, unknown> = {
        model,
        input: [
          { role: "system", content: input.system },
          { role: "user", content: input.user },
        ],
        max_output_tokens: maxOutputTokens,
        reasoning: { effort },
        text: {
          format: {
            type: "json_schema",
            name: input.schemaName ?? "signal_story_analysis",
            strict: true,
            schema: input.formatSchema,
          },
        },
      };

      const res = await fetch("https://api.openai.com/v1/responses", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(cfg.openaiTimeoutMs),
      });
      const latencyMs = Date.now() - started;
      lastHttp = res.status;

      if (res.status === 429 || res.status >= 500) {
        rateLimited = res.status === 429;
        lastError = `OpenAI HTTP ${res.status}: ${(await res.text()).slice(0, 240)}`;
        if (attempt < cfg.openaiMaxRetries) {
          await sleep(retryAfterMs(res, attempt));
          continue;
        }
        return {
          content: null,
          latencyMs,
          usage: emptyUsage(),
          truncated: false,
          error: lastError,
          httpStatus: res.status,
          rateLimited,
        };
      }

      if (!res.ok) {
        const text = (await res.text()).slice(0, 400);
        return {
          content: null,
          latencyMs,
          usage: emptyUsage(),
          truncated: false,
          error: `OpenAI HTTP ${res.status}: ${text}`,
          httpStatus: res.status,
        };
      }

      const data = (await res.json()) as {
        output_text?: string;
        output?: Array<{
          type?: string;
          content?: Array<{ type?: string; text?: string; refusal?: string }>;
        }>;
        status?: string;
        incomplete_details?: { reason?: string };
        usage?: OpenAiChatResult["usage"] extends infer _U
          ? {
              input_tokens?: number;
              output_tokens?: number;
              total_tokens?: number;
              input_tokens_details?: { cached_tokens?: number };
              output_tokens_details?: { reasoning_tokens?: number };
            }
          : never;
        error?: { message?: string };
      };

      if (data.error?.message) {
        return {
          content: null,
          latencyMs,
          usage: parseUsage(data),
          truncated: false,
          error: data.error.message,
          httpStatus: res.status,
        };
      }

      const extracted = extractOutput(data);
      const usage = parseUsage(data);

      if (extracted.refusal) {
        return {
          content: null,
          latencyMs,
          usage,
          status: data.status,
          refusal: extracted.refusal,
          truncated: false,
          error: `Model refusal: ${extracted.refusal}`,
          httpStatus: res.status,
        };
      }

      if (extracted.truncated) {
        return {
          content: null,
          latencyMs,
          usage,
          status: data.status,
          incompleteReason: extracted.incompleteReason,
          truncated: true,
          error: `Incomplete OpenAI response (reason=${extracted.incompleteReason ?? "unknown"}). Raise OPENAI_MAX_OUTPUT_TOKENS or reduce schema.`,
          httpStatus: res.status,
        };
      }

      if (!extracted.content) {
        return {
          content: null,
          latencyMs,
          usage,
          status: data.status,
          truncated: false,
          error: "Empty OpenAI Responses output",
          httpStatus: res.status,
        };
      }

      return {
        content: extracted.content,
        latencyMs,
        usage,
        status: data.status,
        truncated: false,
        httpStatus: res.status,
      };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      const timeout = /timeout|aborted|abort/i.test(lastError);
      if (!timeout && attempt >= cfg.openaiMaxRetries) break;
      if (attempt < cfg.openaiMaxRetries) {
        await sleep(Math.min(8_000, 500 * 2 ** attempt));
        continue;
      }
    }
  }

  return {
    content: null,
    latencyMs: 0,
    usage: {
      ...emptyUsage(),
      inputTokens: estimateTokens(input.system + input.user),
    },
    truncated: false,
    error: lastError || "OpenAI Responses request failed",
    httpStatus: lastHttp || undefined,
    rateLimited,
  };
}

/** Lightweight auth/config probe — does not call the paid API. */
export function checkOpenAiAuthorization(
  cfg: LlmRuntimeConfig = getLlmConfig(),
): {
  ok: boolean;
  authorized: boolean;
  model: string;
  reasoningEffort: OpenAiReasoningEffort;
  error?: string;
} {
  if (cfg.provider !== "openai") {
    return {
      ok: false,
      authorized: false,
      model: cfg.openaiModel,
      reasoningEffort: cfg.openaiReasoningEffort,
      error: `Provider is ${cfg.provider}; set SIGNAL_LLM_PROVIDER=openai for commercial inference.`,
    };
  }
  if (!cfg.openaiAuthorized) {
    return {
      ok: false,
      authorized: false,
      model: cfg.openaiModel,
      reasoningEffort: cfg.openaiReasoningEffort,
      error:
        "OpenAI not authorized. Set SIGNAL_LLM_PROVIDER=openai and OPENAI_API_KEY explicitly.",
    };
  }
  return {
    ok: true,
    authorized: true,
    model: cfg.openaiModel,
    reasoningEffort: cfg.openaiReasoningEffort,
  };
}
