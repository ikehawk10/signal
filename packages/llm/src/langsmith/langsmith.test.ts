import { describe, expect, it } from "vitest";
import {
  deriveLangSmithProjectName,
  getLangSmithConfig,
  redactForLangSmith,
  summarizeRejectedValue,
  zodIssuesSafe,
  createSignalTracer,
  MockLangSmithTransport,
  recordDirectorValidationFailure,
  recordRecoveryAttempt,
  LANGSMITH_SPAN,
} from "./index.js";

describe("langsmith config", () => {
  it("disables tracing by default even when API key is present", () => {
    const cfg = getLangSmithConfig({
      tracingEnabled: false,
      apiKey: "lsv-test-key-not-real",
    });
    expect(cfg.tracingEnabled).toBe(false);
    expect(cfg.apiKeyPresent).toBe(true);
    expect(cfg.disabledReason).toMatch(/disabled|not true/i);
  });

  it("derives separate lab / development / production projects", () => {
    expect(
      deriveLangSmithProjectName({ base: "signal", deploymentEnv: "lab" }),
    ).toBe("signal-lab");
    expect(
      deriveLangSmithProjectName({
        base: "signal",
        deploymentEnv: "development",
      }),
    ).toBe("signal-development");
    expect(
      deriveLangSmithProjectName({
        base: "signal",
        deploymentEnv: "production",
      }),
    ).toBe("signal-production");
  });

  it("requires opt-in + key to enable", () => {
    const cfg = getLangSmithConfig({
      tracingEnabled: true,
      apiKey: "lsv-test-key-not-real",
      deploymentEnv: "lab",
    });
    expect(cfg.tracingEnabled).toBe(true);
    expect(cfg.projectName).toBe("signal-lab");
  });
});

describe("langsmith redaction", () => {
  it("strips secrets and caps payloads", () => {
    const redacted = redactForLangSmith(
      {
        apiKey: "sk-secret-should-go",
        authorization: "Bearer abc",
        body: "full source body",
        system: "secret prompt text that is long",
        note: "safe",
      },
      {
        allowSourceContent: false,
        allowModelIo: false,
        maxPayloadChars: 10_000,
      },
    ) as Record<string, unknown>;
    expect(redacted.apiKey).toBe("[REDACTED]");
    expect(redacted.authorization).toBe("[REDACTED]");
    expect(redacted.body).toBe("[source_content_omitted]");
    expect(redacted.note).toBe("safe");
    expect(redacted.system).toMatchObject({ omitted: true });
  });

  it("summarizes rejected values and zod paths safely", () => {
    const summary = summarizeRejectedValue({
      tool: "search_web",
      args: { query: "x".repeat(100), api_key: "nope" },
    });
    expect(summary).toMatchObject({ type: "object" });
    const issues = zodIssuesSafe([
      {
        path: ["args", "query"],
        code: "invalid_type",
        message: "Expected string, received number",
      },
    ]);
    expect(issues[0]?.path).toBe("args.query");
  });
});

describe("langsmith tracer fail-open", () => {
  it("sends nothing when tracing is disabled", async () => {
    const mock = new MockLangSmithTransport();
    const tracer = createSignalTracer({
      config: getLangSmithConfig({ tracingEnabled: false, apiKey: "" }),
      transport: mock,
    });
    expect(tracer.enabled).toBe(false);
    const span = await tracer.startSpan({ name: "edition" });
    await span.end({ outputs: { ok: true } });
    expect(mock.events).toHaveLength(0);
  });

  it("swallows transport failures without throwing", async () => {
    const mock = new MockLangSmithTransport();
    mock.failAlways = true;
    const tracer = createSignalTracer({
      transport: mock,
      forceEnableForTest: true,
      config: getLangSmithConfig({
        tracingEnabled: true,
        apiKey: "lsv-test",
      }),
    });
    const span = await tracer.startSpan({ name: "edition" });
    await expect(span.end({ outputs: { ok: true } })).resolves.toBeUndefined();
    expect(tracer.transportErrors.length).toBeGreaterThan(0);
  });

  it("records hierarchical edition > story > agent spans", async () => {
    const mock = new MockLangSmithTransport();
    const tracer = createSignalTracer({
      transport: mock,
      forceEnableForTest: true,
    });
    const edition = await tracer.startSpan({
      name: LANGSMITH_SPAN.edition,
      inputs: { editionId: "ed-1" },
      metadata: { editionId: "ed-1", researchEngine: "v2" },
    });
    const story = await edition.child({
      name: LANGSMITH_SPAN.story,
      inputs: { storyId: "s-1" },
      metadata: { storyId: "s-1" },
    });
    const agent = await story.child({
      name: LANGSMITH_SPAN.investigativeAgent,
      inputs: { storyId: "s-1" },
    });
    await recordDirectorValidationFailure(agent, {
      turn: 0,
      reason: "llm_director_schema_invalid",
      zodIssues: [
        {
          path: ["args"],
          code: "invalid_union",
          message: "Invalid discriminator value",
        },
      ],
      rejectedValue: { tool: "search_web", args: { bad: true } },
      schemaVersion: "lab-v2-director-tool-2",
    });
    await recordRecoveryAttempt(agent, {
      reason: "llm_director_schema_invalid",
      attempt: 1,
      outcome: "held",
    });
    await agent.end({ status: "hold", error: "schema_invalid" });
    await story.end({ status: "hold" });
    await edition.end({ status: "ok" });

    const posts = mock.events.filter((e) => e.op === "post");
    const names = posts.map((e) => e.name);
    expect(names).toContain(LANGSMITH_SPAN.edition);
    expect(names).toContain(LANGSMITH_SPAN.story);
    expect(names).toContain(LANGSMITH_SPAN.investigativeAgent);
    expect(names).toContain(LANGSMITH_SPAN.schemaValidation);
    expect(names).toContain(LANGSMITH_SPAN.recovery);

    const storyPost = posts.find((e) => e.name === LANGSMITH_SPAN.story)!;
    const agentPost = posts.find(
      (e) => e.name === LANGSMITH_SPAN.investigativeAgent,
    )!;
    expect(agentPost.parent_run_id).toBe(storyPost.id);
    expect(agentPost.trace_id).toBe(posts[0]!.trace_id);

    const validation = mock.findByName(LANGSMITH_SPAN.schemaValidation);
    expect(validation.length).toBeGreaterThan(0);
    const patch = mock.events.find(
      (e) =>
        e.name === LANGSMITH_SPAN.schemaValidation && e.op === "patch",
    );
    expect(patch?.error).toMatch(/schema_invalid/);
  });
});
