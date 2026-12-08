import { describe, expect, it } from "vitest";
import {
  evaluateLiveSmokeAuthorization,
  LIVE_SMOKE_PROJECT_BASE,
  LIVE_SYNTHETIC_SMOKE_COMMAND,
  runLiveSyntheticLangSmithSmoke,
} from "./live-smoke.js";
import {
  createSignalTracer,
  getLangSmithConfig,
  MockLangSmithTransport,
} from "./index.js";

describe("live synthetic langsmith smoke authorization", () => {
  it("documents the exact live command and dedicated project base", () => {
    expect(LIVE_SYNTHETIC_SMOKE_COMMAND).toBe(
      "pnpm --filter @signal/llm langsmith:smoke:live",
    );
    expect(LIVE_SMOKE_PROJECT_BASE).toBe("signal-langsmith-smoke");
  });

  it("refuses without LANGSMITH_SMOKE_AUTHORIZED", () => {
    const gate = evaluateLiveSmokeAuthorization({
      LANGSMITH_SMOKE_AUTHORIZED: undefined,
      LANGSMITH_TRACING: "true",
      LANGSMITH_API_KEY: "lsv-test-not-real",
    });
    expect(gate.ok).toBe(false);
    expect(gate.reason).toMatch(/LANGSMITH_SMOKE_AUTHORIZED/);
  });

  it("refuses when tracing or API key missing even if authorized", () => {
    expect(
      evaluateLiveSmokeAuthorization({
        LANGSMITH_SMOKE_AUTHORIZED: "true",
        LANGSMITH_TRACING: "false",
        LANGSMITH_API_KEY: "lsv-test",
      }).ok,
    ).toBe(false);
    expect(
      evaluateLiveSmokeAuthorization({
        LANGSMITH_SMOKE_AUTHORIZED: "true",
        LANGSMITH_TRACING: "true",
        LANGSMITH_API_KEY: "",
      }).ok,
    ).toBe(false);
  });

  it("runLiveSyntheticLangSmithSmoke refuses offline without authorization", async () => {
    const result = await runLiveSyntheticLangSmithSmoke({
      forceRefuseForTest: true,
    });
    expect(result.ok).toBe(false);
    expect(result.refused).toBe(true);
    expect(result.liveExport).toBe(false);
    expect(result.openaiCalls).toBe(0);
    expect(result.tavilyCalls).toBe(0);
    expect(result.command).toBe(LIVE_SYNTHETIC_SMOKE_COMMAND);
  });

  it("runLiveSyntheticLangSmithSmoke refuses via env gate without creating export", async () => {
    const result = await runLiveSyntheticLangSmithSmoke({
      env: {
        LANGSMITH_SMOKE_AUTHORIZED: "false",
        LANGSMITH_TRACING: "true",
        LANGSMITH_API_KEY: "lsv-test",
      },
    });
    expect(result.ok).toBe(false);
    expect(result.refused).toBe(true);
    expect(result.liveExport).toBe(false);
  });

  it("authorized path with injected mock tracer stays offline (fabricated only)", async () => {
    const mock = new MockLangSmithTransport();
    const tracer = createSignalTracer({
      transport: mock,
      forceEnableForTest: true,
      config: getLangSmithConfig({
        tracingEnabled: true,
        apiKey: "lsv-test",
        projectBase: LIVE_SMOKE_PROJECT_BASE,
        deploymentEnv: "lab",
      }),
    });
    const result = await runLiveSyntheticLangSmithSmoke({
      env: {
        LANGSMITH_SMOKE_AUTHORIZED: "true",
        LANGSMITH_TRACING: "true",
        LANGSMITH_API_KEY: "lsv-test",
      },
      tracer,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.fabricatedOnly).toBe(true);
    expect(result.openaiCalls).toBe(0);
    expect(result.tavilyCalls).toBe(0);
    expect(result.projectName).toBe("signal-langsmith-smoke-lab");
    expect(mock.events.some((e) => e.op === "post")).toBe(true);
    // Still a mock transport — not a live Client.
    expect(tracer.transport.kind).toBe("mock");
  });
});
