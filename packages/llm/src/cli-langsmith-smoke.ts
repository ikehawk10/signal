/**
 * Synthetic LangSmith smoke CLI — no OpenAI, Tavily, or live LangSmith export.
 *
 *   pnpm --filter @signal/llm langsmith:smoke
 */
import { LANGSMITH_SPAN } from "./langsmith/index.js";
import {
  runSyntheticLangSmithSmoke,
  SYNTHETIC_SMOKE_COMMAND,
} from "./langsmith/synthetic-smoke.js";

async function main(): Promise<void> {
  const result = await runSyntheticLangSmithSmoke();
  console.log(
    JSON.stringify(
      {
        ...result,
        documentedCommand: SYNTHETIC_SMOKE_COMMAND,
      },
      null,
      2,
    ),
  );
  if (
    result.postCount < 4 ||
    !result.hierarchy.includes(LANGSMITH_SPAN.edition) ||
    !result.hierarchy.includes(LANGSMITH_SPAN.searchWeb) ||
    result.liveExport !== false
  ) {
    console.error("Synthetic LangSmith smoke failed hierarchy checks.");
    process.exit(1);
  }
  console.log("Synthetic LangSmith smoke OK (offline mocked transport).");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
