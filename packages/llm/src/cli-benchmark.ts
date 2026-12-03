import { tryParseStoryAnalysis } from "./analyze.js";
import { ANALYZE_PROMPT_VERSION, getLlmConfig } from "./config.js";
import { loadRootEnv } from "./load-env.js";
import { checkOllamaHealth, ollamaChatJson } from "./ollama.js";
import { STORY_ANALYSIS_OLLAMA_FORMAT } from "./analysis-json-schema.js";
import { buildCompactAnalyzeSystem, buildCompactAnalyzeUser } from "./prompts.js";
import { resetCostLedgerForTests } from "./provider.js";

async function main() {
  loadRootEnv();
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

  const formatSchema = STORY_ANALYSIS_OLLAMA_FORMAT as unknown as Record<
    string,
    unknown
  >;
  const runs = Math.max(1, Number(process.argv[2] ?? 1) || 1);
  const samples = [];
  for (let i = 0; i < runs; i++) {
    const started = Date.now();
    const result = await ollamaChatJson({
      system,
      user,
      cfg,
      formatSchema,
      numPredict: Math.min(cfg.ollamaNumPredict, 520),
    });
    const wallMs = Date.now() - started;
    const tps =
      result.evalCount && result.evalDurationNs
        ? result.evalCount / (result.evalDurationNs / 1e9)
        : undefined;
    const schema = result.content
      ? tryParseStoryAnalysis(result.content)
      : { ok: false as const, error: result.error ?? "empty" };
    samples.push({
      wallMs,
      latencyMs: result.latencyMs,
      promptEvalCount: result.promptEvalCount,
      evalCount: result.evalCount,
      doneReason: result.doneReason,
      truncated: result.truncated,
      tokensPerSecond: tps,
      /** Actual Zod schema validation after coerce — not “starts with `{`”. */
      jsonOk: schema.ok && !result.truncated,
      schemaError: schema.ok ? undefined : schema.error.slice(0, 240),
      error: result.error,
      loadDurationMs: result.loadDurationNs
        ? result.loadDurationNs / 1e6
        : undefined,
      note: "Live numbers only valid on founder machine; agents must not fabricate.",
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
        format: "json_schema",
        runs,
        jsonSuccessRate: ok / samples.length,
        schemaValidation: "StoryAnalysisSchema after coerce",
        samples,
        estimates: {
          avgWallMsPerStory: avgWall,
          estimatedFullBriefingMinutesAt10Stories: Number(
            briefingEstimateMin.toFixed(2),
          ),
          note: "TTFT requires streaming; wall/eval metrics reported instead. Not fabricated. jsonOk = Zod schema validation.",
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
