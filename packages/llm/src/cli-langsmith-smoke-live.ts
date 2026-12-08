/**
 * Authorized synthetic LIVE LangSmith smoke CLI.
 *
 * Refuses unless LANGSMITH_SMOKE_AUTHORIZED=true + LANGSMITH_TRACING=true +
 * LANGSMITH_API_KEY. Exports fabricated data only — no OpenAI / Tavily.
 *
 *   pnpm --filter @signal/llm langsmith:smoke:live
 *
 * Cloud agents and CI must NOT run this with authorization enabled.
 */
import {
  LIVE_SYNTHETIC_SMOKE_COMMAND,
  runLiveSyntheticLangSmithSmoke,
} from "./langsmith/live-smoke.js";

async function main(): Promise<void> {
  const result = await runLiveSyntheticLangSmithSmoke();
  console.log(JSON.stringify({ ...result, documentedCommand: LIVE_SYNTHETIC_SMOKE_COMMAND }, null, 2));
  if (!result.ok || result.refused) {
    const reason =
      "gate" in result && result.gate.reason
        ? result.gate.reason
        : "Live synthetic LangSmith smoke refused (authorization required).";
    console.error(reason);
    process.exit(2);
  }
  console.log(
    `Live synthetic LangSmith smoke OK → project ${result.projectName} (fabricated data only; no OpenAI/Tavily).`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
