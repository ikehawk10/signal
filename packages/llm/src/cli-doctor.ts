import { getLlmConfig, OPENAI_EXPERIMENT_DEFAULTS } from "./config.js";
import { loadRootEnv } from "./load-env.js";
import { checkOllamaHealth } from "./ollama.js";
import { checkOpenAiAuthorization } from "./openai.js";
import {
  getRemainingBudgetUsd,
  getSpendingLimitUsd,
  getUsageStoreHealth,
  getUsageTotals,
} from "./provider.js";

async function main() {
  loadRootEnv();
  const cfg = getLlmConfig();
  const usage = getUsageTotals();
  console.log("Signal LLM doctor");
  console.log(
    JSON.stringify(
      {
        provider: cfg.provider,
        openaiAuthorized: cfg.openaiAuthorized,
        allowHeuristicFallback: cfg.allowHeuristicFallback,
        openai: {
          model: cfg.openaiModel,
          reasoningEffort: cfg.openaiReasoningEffort,
          timeoutMs: cfg.openaiTimeoutMs,
          maxRetries: cfg.openaiMaxRetries,
          maxOutputTokens: cfg.openaiMaxOutputTokens,
          api: "responses",
          experimentDefaults: OPENAI_EXPERIMENT_DEFAULTS,
        },
        ollama: {
          baseUrl: cfg.ollamaBaseUrl,
          model: cfg.ollamaModel,
          concurrency: cfg.ollamaConcurrency,
          numCtx: cfg.ollamaNumCtx,
          numPredict: cfg.ollamaNumPredict,
          timeoutMs: cfg.ollamaTimeoutMs,
        },
        budget: {
          limitUsd: getSpendingLimitUsd(),
          spentUsd: usage.spentUsd,
          remainingUsd: getRemainingBudgetUsd(),
          inputTokens: usage.inputTokens,
          cachedInputTokens: usage.cachedInputTokens,
          outputTokens: usage.outputTokens,
          reasoningTokens: usage.reasoningTokens,
          cacheSavingsUsd: usage.cacheSavingsUsd,
          validationFailures: usage.validationFailures,
          calls: usage.calls,
          ledger: getUsageStoreHealth(),
          note: "Local JSON usage ledger is a soft single-user cap — not a multi-process hard lock.",
        },
      },
      null,
      2,
    ),
  );

  const ledger = getUsageStoreHealth();
  if (!ledger.ok) {
    process.exitCode = 1;
    console.error(
      `\nFAIL-CLOSED: usage ledger unreadable — paid inference refused.\n  ${ledger.error}`,
    );
  }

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
  }

  if (cfg.provider === "openai" || process.argv.includes("--openai")) {
    const auth = checkOpenAiAuthorization(cfg);
    console.log("OpenAI auth probe:", JSON.stringify(auth, null, 2));
    if (!auth.ok) {
      process.exitCode = 1;
      console.error(
        "\nFix: set SIGNAL_LLM_PROVIDER=openai and OPENAI_API_KEY (founder-authorized).",
      );
      console.error(
        "Doctor does not call the paid Responses API — use pnpm llm:smoke:openai locally after auth.",
      );
      return;
    }
    console.log(
      `\nOK — OpenAI authorized for ${auth.model} (effort=${auth.reasoningEffort}).`,
    );
    console.log(
      `Budget remaining ≈ $${getRemainingBudgetUsd().toFixed(4)} of $${getSpendingLimitUsd()}.`,
    );
    console.log(
      "No paid request was sent from doctor. Run llm:smoke:openai only on the founder machine.",
    );
  }

  if (cfg.provider === "heuristic") {
    console.log(
      "\nTip: set SIGNAL_LLM_PROVIDER=ollama (local) or openai (paid, explicit) for AI inference.",
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
