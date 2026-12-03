import { ANALYZE_PROMPT_VERSION, getLlmConfig } from "./config.js";
import { checkOllamaHealth, ollamaChatJson } from "./ollama.js";
import { buildCompactAnalyzeSystem, buildCompactAnalyzeUser } from "./prompts.js";
import { resetCostLedgerForTests } from "./provider.js";

async function main() {
  const cfg = getLlmConfig();
  if (cfg.provider !== "ollama") {
    console.error("Set SIGNAL_LLM_PROVIDER=ollama for benchmarks.");
    process.exit(1);
  }
  const health = await checkOllamaHealth(cfg);
  if (!health.ok || !health.modelAvailable) {
    console.error("Ollama unavailable — not fabricating measurements.");
    console.error(health);
    process.exit(1);
  }

  resetCostLedgerForTests();
  const system = buildCompactAnalyzeSystem("short");
  const user = buildCompactAnalyzeUser({
    clusterTitle: "Central banks hold rates as inflation cools",
    topics: ["business"],
    allowedUrls: ["https://www.reuters.com/fixture/rates"],
    sources: [
      {
        articleId: "a1",
        url: "https://www.reuters.com/fixture/rates",
        title: "Central banks hold rates as inflation cools",
        snippet:
          "Officials signaled patience after data showed prices easing for a third month.",
        publisher: "Reuters",
      },
    ],
    horizon: true,
    discovery: false,
  });

  const runs = Math.max(1, Number(process.argv[2] ?? 1) || 1);
  const samples = [];
  for (let i = 0; i < runs; i++) {
    const started = Date.now();
    const result = await ollamaChatJson({ system, user, cfg });
    const wallMs = Date.now() - started;
    const tps =
      result.evalCount && result.evalDurationNs
        ? result.evalCount / (result.evalDurationNs / 1e9)
        : undefined;
    // Approximate TTFT unavailable without streaming; report wall + eval metrics instead.
    samples.push({
      wallMs,
      latencyMs: result.latencyMs,
      promptEvalCount: result.promptEvalCount,
      evalCount: result.evalCount,
      tokensPerSecond: tps,
      jsonOk: Boolean(result.content && result.content.trim().startsWith("{")),
      error: result.error,
      loadDurationMs: result.loadDurationNs
        ? result.loadDurationNs / 1e6
        : undefined,
    });
  }

  const ok = samples.filter((s) => s.jsonOk).length;
  const avgWall = samples.reduce((a, s) => a + s.wallMs, 0) / samples.length;
  const briefingEstimateMin = (avgWall * 10) / 60_000;

  console.log(
    JSON.stringify(
      {
        verifiedLive: true,
        promptVersion: ANALYZE_PROMPT_VERSION,
        model: cfg.ollamaModel,
        numCtx: cfg.ollamaNumCtx,
        runs,
        jsonSuccessRate: ok / samples.length,
        samples,
        estimates: {
          avgWallMsPerStory: avgWall,
          estimatedFullBriefingMinutesAt10Stories: Number(
            briefingEstimateMin.toFixed(2),
          ),
          note: "TTFT requires streaming; wall/eval metrics reported instead. Not fabricated.",
        },
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
