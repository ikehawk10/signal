/**
 * Authorized synthetic LIVE LangSmith smoke.
 *
 * Exports only fabricated hierarchy data to LangSmith. Never calls OpenAI or
 * Tavily. Refuses unless ALL of:
 *   - LANGSMITH_SMOKE_AUTHORIZED=true
 *   - LANGSMITH_TRACING=true
 *   - LANGSMITH_API_KEY set
 *
 * Uses dedicated project base `signal-langsmith-smoke` (env-suffixed).
 *
 * Exact command (founder-authorized only — agents must NOT run it live):
 *   pnpm --filter @signal/llm langsmith:smoke:live
 */

import {
  createSignalTracer,
  getLangSmithConfig,
  LANGSMITH_SPAN,
  type SignalTracer,
} from "./index.js";

export const LIVE_SYNTHETIC_SMOKE_COMMAND =
  "pnpm --filter @signal/llm langsmith:smoke:live";

export const LIVE_SMOKE_PROJECT_BASE = "signal-langsmith-smoke";

export type LiveSmokeGate = {
  authorized: boolean;
  tracingEnabled: boolean;
  apiKeyPresent: boolean;
  ok: boolean;
  reason?: string;
};

/** Env bag for the live-smoke gate — accepts `process.env` under strict ProcessEnv typings. */
export type LiveSmokeEnv = {
  LANGSMITH_SMOKE_AUTHORIZED?: string;
  LANGSMITH_TRACING?: string;
  LANGSMITH_API_KEY?: string;
  [key: string]: string | undefined;
};

function truthyEnv(raw: string | undefined): boolean {
  const v = (raw ?? "").trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes" || v === "on";
}

/**
 * Pure gate check — safe to call offline / in tests.
 */
export function evaluateLiveSmokeAuthorization(
  env: LiveSmokeEnv = process.env,
): LiveSmokeGate {
  const authorized = truthyEnv(env.LANGSMITH_SMOKE_AUTHORIZED);
  const tracingEnabled = truthyEnv(env.LANGSMITH_TRACING);
  const apiKeyPresent = Boolean((env.LANGSMITH_API_KEY ?? "").trim());
  if (!authorized) {
    return {
      authorized: false,
      tracingEnabled,
      apiKeyPresent,
      ok: false,
      reason:
        "LANGSMITH_SMOKE_AUTHORIZED must be true (refusing live export)",
    };
  }
  if (!tracingEnabled) {
    return {
      authorized: true,
      tracingEnabled: false,
      apiKeyPresent,
      ok: false,
      reason: "LANGSMITH_TRACING must be true for live smoke",
    };
  }
  if (!apiKeyPresent) {
    return {
      authorized: true,
      tracingEnabled: true,
      apiKeyPresent: false,
      ok: false,
      reason: "LANGSMITH_API_KEY required for live smoke",
    };
  }
  return {
    authorized: true,
    tracingEnabled: true,
    apiKeyPresent: true,
    ok: true,
  };
}

export type LiveSyntheticSmokeResult =
  | {
      ok: false;
      refused: true;
      command: string;
      gate: LiveSmokeGate;
      liveExport: false;
      openaiCalls: 0;
      tavilyCalls: 0;
    }
  | {
      ok: true;
      refused: false;
      command: string;
      projectName: string;
      hierarchy: string[];
      liveExport: true;
      openaiCalls: 0;
      tavilyCalls: 0;
      fabricatedOnly: true;
    };

/**
 * Build the fabricated edition>story>agent>tool hierarchy.
 * Shared by live smoke (real SDK transport) and offline tests (injected tracer).
 */
export async function emitFabricatedSmokeHierarchy(
  tracer: SignalTracer,
): Promise<string[]> {
  const edition = await tracer.startSpan({
    name: LANGSMITH_SPAN.edition,
    inputs: {
      editionId: "fabricated-live-smoke",
      fixture: true,
      note: "synthetic fabricated data only",
    },
    metadata: {
      editionId: "fabricated-live-smoke",
      experimentId: "langsmith-live-synthetic-smoke",
      researchEngine: "v2",
    },
    tags: ["synthetic-smoke", "live-authorized", "fabricated-only"],
  });
  const story = await edition.child({
    name: LANGSMITH_SPAN.story,
    inputs: { storyId: "fabricated-story" },
    metadata: { storyId: "fabricated-story" },
  });
  const agent = await story.child({
    name: LANGSMITH_SPAN.investigativeAgent,
    inputs: { storyId: "fabricated-story" },
  });
  const tool = await agent.child({
    name: LANGSMITH_SPAN.searchWeb,
    runType: "tool",
    inputs: { query: "fabricated offline query — not a real search" },
  });
  await tool.end({
    outputs: { resultCount: 0, fixture: true, note: "no Tavily call" },
    status: "ok",
  });
  await agent.end({
    outputs: { held: false, note: "no OpenAI call" },
    status: "ok",
  });
  await story.end({ outputs: { ok: true }, status: "ok" });
  await edition.end({ outputs: { ok: true }, status: "ok" });
  await tracer.flush(3_000);
  return [
    LANGSMITH_SPAN.edition,
    LANGSMITH_SPAN.story,
    LANGSMITH_SPAN.investigativeAgent,
    LANGSMITH_SPAN.searchWeb,
  ];
}

/**
 * Run authorized live smoke, or refuse. Never invokes OpenAI/Tavily.
 * Pass `forceRefuseForTest` / injected tracer only from unit tests.
 */
export async function runLiveSyntheticLangSmithSmoke(input?: {
  env?: LiveSmokeEnv;
  /** Tests only — skip creating a real SDK transport. */
  tracer?: SignalTracer;
  /** Tests only — force the refusal path without env. */
  forceRefuseForTest?: boolean;
}): Promise<LiveSyntheticSmokeResult> {
  const gate = input?.forceRefuseForTest
    ? {
        authorized: false,
        tracingEnabled: false,
        apiKeyPresent: false,
        ok: false,
        reason:
          "LANGSMITH_SMOKE_AUTHORIZED must be true (refusing live export)",
      }
    : evaluateLiveSmokeAuthorization(input?.env ?? process.env);

  if (!gate.ok) {
    return {
      ok: false,
      refused: true,
      command: LIVE_SYNTHETIC_SMOKE_COMMAND,
      gate,
      liveExport: false,
      openaiCalls: 0,
      tavilyCalls: 0,
    };
  }

  const tracer =
    input?.tracer ??
    createSignalTracer({
      config: getLangSmithConfig({
        tracingEnabled: true,
        apiKey: (input?.env?.LANGSMITH_API_KEY ?? process.env.LANGSMITH_API_KEY)!,
        deploymentEnv: "lab",
        projectBase: LIVE_SMOKE_PROJECT_BASE,
        allowModelIoExport: false,
        allowSourceContentExport: false,
      }),
    });

  if (!tracer.enabled || tracer.transport.kind === "noop") {
    return {
      ok: false,
      refused: true,
      command: LIVE_SYNTHETIC_SMOKE_COMMAND,
      gate: {
        ...gate,
        ok: false,
        reason: "tracer inactive — check LANGSMITH_API_KEY / LANGSMITH_TRACING",
      },
      liveExport: false,
      openaiCalls: 0,
      tavilyCalls: 0,
    };
  }

  const hierarchy = await emitFabricatedSmokeHierarchy(tracer);
  return {
    ok: true,
    refused: false,
    command: LIVE_SYNTHETIC_SMOKE_COMMAND,
    projectName: tracer.config.projectName,
    hierarchy,
    liveExport: true,
    openaiCalls: 0,
    tavilyCalls: 0,
    fabricatedOnly: true,
  };
}
