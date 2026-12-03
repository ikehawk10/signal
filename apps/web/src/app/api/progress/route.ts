import { NextResponse } from "next/server";
import {
  getLlmConfig,
  readProgress,
  checkOllamaHealth,
  checkOpenAiAuthorization,
  getUsageTotals,
} from "@signal/llm";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Server-side progress + provider status for the developer panel.
 * Never proxies arbitrary Ollama/OpenAI requests from the browser.
 */
export async function GET() {
  const cfg = getLlmConfig();
  const progress = readProgress();
  const usage = getUsageTotals();
  let connectivity: {
    ok: boolean;
    modelAvailable?: boolean;
    error?: string;
    latencyMs?: number;
  } = { ok: cfg.provider !== "ollama" };

  if (cfg.provider === "ollama") {
    const health = await checkOllamaHealth(cfg);
    connectivity = {
      ok: health.ok,
      modelAvailable: health.modelAvailable,
      error: health.error,
      latencyMs: health.latencyMs,
    };
  } else if (cfg.provider === "openai") {
    const auth = checkOpenAiAuthorization(cfg);
    connectivity = {
      ok: auth.ok,
      modelAvailable: auth.ok,
      error: auth.error,
    };
  }

  return NextResponse.json({
    provider: cfg.provider,
    model:
      cfg.provider === "ollama"
        ? cfg.ollamaModel
        : cfg.provider === "openai"
          ? cfg.openaiModel
          : "heuristic-v2",
    openaiAuthorized: cfg.openaiAuthorized,
    openaiReasoningEffort:
      cfg.provider === "openai" ? cfg.openaiReasoningEffort : undefined,
    allowHeuristicFallback: cfg.allowHeuristicFallback,
    connectivity,
    progress,
    usage: {
      spentUsd: usage.spentUsd,
      remainingUsd: usage.remainingUsd,
      limitUsd: usage.limitUsd,
      inputTokens: usage.inputTokens,
      cachedInputTokens: usage.cachedInputTokens,
      outputTokens: usage.outputTokens,
      reasoningTokens: usage.reasoningTokens,
      cacheSavingsUsd: usage.cacheSavingsUsd,
      validationFailures: usage.validationFailures,
    },
  });
}
