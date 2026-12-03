import { analyzeStory } from "./analyze.js";
import { ANALYZE_PROMPT_VERSION, getLlmConfig } from "./config.js";
import { loadRootEnv } from "./load-env.js";
import { checkOllamaHealth } from "./ollama.js";

async function main() {
  loadRootEnv();
  const cfg = getLlmConfig();
  console.log(`Smoke: provider=${cfg.provider} model=${cfg.ollamaModel}`);

  if (cfg.provider === "ollama") {
    const health = await checkOllamaHealth(cfg);
    if (!health.ok || !health.modelAvailable) {
      console.error("Ollama not ready — aborting smoke (no fabricated success).");
      console.error(health);
      process.exit(1);
    }
  }

  const started = Date.now();
  const result = await analyzeStory({
    clusterTitle: "Central banks hold rates as inflation cools",
    topics: ["business"],
    depth: "short",
    experienceHints: { horizon: true },
    sources: [
      {
        articleId: "a1",
        url: "https://www.reuters.com/fixture/central-banks-hold-rates",
        title: "Major central banks hold interest rates steady as inflation cools",
        snippet:
          "Officials signaled patience after fresh data showed consumer prices easing for a third consecutive month.",
        publisher: "Reuters",
      },
      {
        articleId: "a2",
        url: "https://apnews.com/fixture/central-banks-hold",
        title: "Central banks keep rates unchanged amid cooling inflation",
        snippet: "Policy makers left benchmarks unchanged and emphasized data dependence.",
        publisher: "Associated Press",
      },
    ],
  });
  const wallMs = Date.now() - started;

  const failed = result.analysis.warnings.some((w) =>
    w.startsWith("AI_INFERENCE_FAILED"),
  );
  console.log(
    JSON.stringify(
      {
        promptVersion: ANALYZE_PROMPT_VERSION,
        modelInfo: result.modelInfo,
        analysisMode: result.analysis.analysisMode,
        analysisPass: result.analysis.analysisPass,
        whatHappened: result.analysis.whatHappened,
        implicationsType: typeof result.analysis.implications,
        claimCount: result.analysis.claims.length,
        grounded: result.analysis.evidenceIntegrity?.groundedClaimCount,
        wallMs,
        warnings: result.analysis.warnings,
        failed,
      },
      null,
      2,
    ),
  );
  if (failed) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
