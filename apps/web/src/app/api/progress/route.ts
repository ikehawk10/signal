import { NextResponse } from "next/server";
import { getLlmConfig, readProgress, checkOllamaHealth } from "@signal/llm";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Server-side progress + provider status for the developer panel.
 * Never proxies arbitrary Ollama requests from the browser.
 */
export async function GET() {
  const cfg = getLlmConfig();
  const progress = readProgress();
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
    allowHeuristicFallback: cfg.allowHeuristicFallback,
    connectivity,
    progress,
  });
}
