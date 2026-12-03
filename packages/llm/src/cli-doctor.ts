import { getLlmConfig } from "./config.js";
import { loadRootEnv } from "./load-env.js";
import { checkOllamaHealth } from "./ollama.js";

async function main() {
  loadRootEnv();
  const cfg = getLlmConfig();
  console.log("Signal LLM doctor");
  console.log(JSON.stringify({
    provider: cfg.provider,
    openaiAuthorized: cfg.openaiAuthorized,
    allowHeuristicFallback: cfg.allowHeuristicFallback,
    ollama: {
      baseUrl: cfg.ollamaBaseUrl,
      model: cfg.ollamaModel,
      concurrency: cfg.ollamaConcurrency,
      numCtx: cfg.ollamaNumCtx,
      numPredict: cfg.ollamaNumPredict,
      timeoutMs: cfg.ollamaTimeoutMs,
    },
  }, null, 2));

  if (cfg.provider === "ollama" || process.argv.includes("--ollama")) {
    const health = await checkOllamaHealth(cfg);
    console.log("Ollama health:", JSON.stringify(health, null, 2));
    if (!health.ok || !health.modelAvailable) {
      process.exitCode = 1;
      console.error("\nFix: start Ollama locally, ensure model is pulled:");
      console.error(`  ollama serve`);
      console.error(`  ollama pull ${cfg.ollamaModel}`);
      console.error(`  curl ${cfg.ollamaBaseUrl}/api/tags`);
      return;
    }
    console.log("\nOK — Ollama reachable and model available.");
  } else {
    console.log("\nTip: set SIGNAL_LLM_PROVIDER=ollama to use local Qwen.");
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
