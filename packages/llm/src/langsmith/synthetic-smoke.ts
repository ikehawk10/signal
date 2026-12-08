/**
 * Synthetic LangSmith smoke — offline only.
 *
 * Builds a hierarchical edition > story > agent > tool trace against a
 * mocked transport. Never calls OpenAI, Tavily, or the live LangSmith API.
 *
 * Exact command (from repo root):
 *   pnpm --filter @signal/llm langsmith:smoke
 *
 * Equivalent:
 *   pnpm exec tsx packages/llm/src/cli-langsmith-smoke.ts
 */

import {
  createSignalTracer,
  getLangSmithConfig,
  LANGSMITH_SPAN,
  MockLangSmithTransport,
  type SignalTracer,
} from "./index.js";

export type SyntheticSmokeResult = {
  ok: true;
  command: string;
  projectName: string;
  postCount: number;
  patchCount: number;
  hierarchy: string[];
  transportKind: string;
  liveExport: false;
  openaiCalls: 0;
  tavilyCalls: 0;
};

export const SYNTHETIC_SMOKE_COMMAND =
  "pnpm --filter @signal/llm langsmith:smoke";

/**
 * Run the synthetic smoke path. Injectable tracer for unit tests.
 */
export async function runSyntheticLangSmithSmoke(input?: {
  tracer?: SignalTracer;
  transport?: MockLangSmithTransport;
}): Promise<SyntheticSmokeResult> {
  const transport = input?.transport ?? new MockLangSmithTransport();
  const tracer =
    input?.tracer ??
    createSignalTracer({
      transport,
      forceEnableForTest: true,
      config: getLangSmithConfig({
        tracingEnabled: true,
        apiKey: "lsv-synthetic-offline-only",
        deploymentEnv: "lab",
        projectBase: "signal",
        allowModelIoExport: false,
        allowSourceContentExport: false,
      }),
    });

  const edition = await tracer.startSpan({
    name: LANGSMITH_SPAN.edition,
    inputs: { editionId: "synthetic-smoke", fixture: true },
    metadata: {
      editionId: "synthetic-smoke",
      experimentId: "langsmith-synthetic-smoke",
      researchEngine: "v2",
    },
    tags: ["synthetic-smoke"],
  });
  const story = await edition.child({
    name: LANGSMITH_SPAN.story,
    inputs: { storyId: "synthetic-story" },
    metadata: { storyId: "synthetic-story" },
  });
  const agent = await story.child({
    name: LANGSMITH_SPAN.investigativeAgent,
    inputs: { storyId: "synthetic-story" },
  });
  const tool = await agent.child({
    name: LANGSMITH_SPAN.searchWeb,
    runType: "tool",
    inputs: { query: "synthetic offline query" },
  });
  await tool.end({
    outputs: { resultCount: 0, offline: true },
    status: "ok",
  });
  await agent.end({ outputs: { held: false }, status: "ok" });
  await story.end({ outputs: { ok: true }, status: "ok" });
  await edition.end({ outputs: { ok: true }, status: "ok" });
  await tracer.flush(1_000);

  const events =
    transport instanceof MockLangSmithTransport ? transport.events : [];
  const posts = events.filter((e) => e.op === "post");
  const patches = events.filter((e) => e.op === "patch");
  const hierarchy = posts.map((p) => p.name);

  return {
    ok: true,
    command: SYNTHETIC_SMOKE_COMMAND,
    projectName: tracer.config.projectName,
    postCount: posts.length,
    patchCount: patches.length,
    hierarchy,
    transportKind: tracer.transport.kind,
    liveExport: false,
    openaiCalls: 0,
    tavilyCalls: 0,
  };
}
