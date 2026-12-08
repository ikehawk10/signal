/**
 * Offline SDK-level integration tests.
 * Injects a recording langsmith Client — never hits the network.
 * Validates createRun / updateRun payloads and parent/trace hierarchy.
 */
import { describe, expect, it } from "vitest";
import {
  createSignalTracer,
  getLangSmithConfig,
  LANGSMITH_SPAN,
  SdkLangSmithTransport,
  type LangSmithSdkClient,
} from "./index.js";

type CreateCall = Record<string, unknown>;
type UpdateCall = { id: string; run: Record<string, unknown> };

function recordingClient(): {
  client: LangSmithSdkClient;
  creates: CreateCall[];
  updates: UpdateCall[];
} {
  const creates: CreateCall[] = [];
  const updates: UpdateCall[] = [];
  const client: LangSmithSdkClient = {
    createRun: async (run) => {
      creates.push(structuredClone(run));
      return undefined;
    },
    updateRun: async (id, run) => {
      updates.push({ id, run: structuredClone(run) });
      return undefined;
    },
  };
  return { client, creates, updates };
}

describe("SdkLangSmithTransport createRun/updateRun payloads", () => {
  it("emits hierarchical createRun then updateRun with parent linkage", async () => {
    const { client, creates, updates } = recordingClient();
    const cfg = getLangSmithConfig({
      tracingEnabled: true,
      apiKey: "lsv-offline-test",
      deploymentEnv: "lab",
      projectBase: "signal",
      timeoutMs: 1_000,
      allowModelIoExport: false,
      allowSourceContentExport: false,
    });
    const transport = new SdkLangSmithTransport(
      { ...cfg, apiKey: "lsv-offline-test" },
      { client },
    );
    const tracer = createSignalTracer({
      transport,
      forceEnableForTest: true,
      config: cfg,
    });

    const edition = await tracer.startSpan({
      name: LANGSMITH_SPAN.edition,
      inputs: {
        editionId: "ed-sdk",
        system: "prompt should summarize",
        body: "source body must omit",
      },
      metadata: { editionId: "ed-sdk", researchEngine: "v2" },
    });
    const story = await edition.child({
      name: LANGSMITH_SPAN.story,
      inputs: { storyId: "s-sdk" },
      metadata: { storyId: "s-sdk" },
    });
    const agent = await story.child({
      name: LANGSMITH_SPAN.investigativeAgent,
      runType: "chain",
      inputs: { storyId: "s-sdk" },
    });
    await agent.end({
      status: "hold",
      error: "schema_invalid Bearer sk-abcdefg12345678",
      outputs: { held: true, excerpt: "should omit" },
    });
    await story.end({ status: "hold" });
    await edition.end({ status: "ok", outputs: { stories: 1 } });
    await tracer.flush(1_500);

    expect(creates.length).toBe(3);
    expect(updates.length).toBe(3);

    const editionCreate = creates.find(
      (c) => c.name === LANGSMITH_SPAN.edition,
    )!;
    const storyCreate = creates.find((c) => c.name === LANGSMITH_SPAN.story)!;
    const agentCreate = creates.find(
      (c) => c.name === LANGSMITH_SPAN.investigativeAgent,
    )!;

    expect(editionCreate).toMatchObject({
      run_type: "chain",
      session_name: "signal-lab",
      trace_id: editionCreate.id,
    });
    expect(editionCreate.parent_run_id).toBeUndefined();
    expect(storyCreate.parent_run_id).toBe(editionCreate.id);
    expect(storyCreate.trace_id).toBe(editionCreate.trace_id);
    expect(agentCreate.parent_run_id).toBe(storyCreate.id);
    expect(agentCreate.trace_id).toBe(editionCreate.trace_id);

    // Redaction applied on the createRun inputs path.
    const editionInputs = editionCreate.inputs as Record<string, unknown>;
    expect(editionInputs.body).toBe("[source_content_omitted]");
    expect(editionInputs.system).toMatchObject({ omitted: true });

    const agentUpdate = updates.find((u) => u.id === agentCreate.id)!;
    expect(agentUpdate.run.error).toContain("[REDACTED_SECRET]");
    expect(
      (agentUpdate.run.outputs as Record<string, unknown>).excerpt,
    ).toBe("[source_content_omitted]");
    expect(agentUpdate.run.end_time).toBeTruthy();
  });

  it("toCreateRunPayload / toUpdateRunPayload keep hierarchy fields", () => {
    const create = SdkLangSmithTransport.toCreateRunPayload(
      {
        id: "run-1",
        name: "signal.story",
        run_type: "chain",
        trace_id: "trace-1",
        parent_run_id: "run-0",
        dotted_order: "run-0.000001",
        start_time: "2026-01-01T00:00:00.000Z",
        inputs: { storyId: "s1" },
        extra: { metadata: { storyId: "s1" } },
        tags: ["signal"],
        session_name: "signal-lab",
        op: "post",
      },
      "signal-lab",
    );
    expect(create).toMatchObject({
      id: "run-1",
      parent_run_id: "run-0",
      trace_id: "trace-1",
      dotted_order: "run-0.000001",
      session_name: "signal-lab",
    });

    const patch = SdkLangSmithTransport.toUpdateRunPayload({
      id: "run-1",
      name: "signal.story",
      run_type: "chain",
      trace_id: "trace-1",
      dotted_order: "parent.child",
      start_time: "2026-01-01T00:00:00.000Z",
      end_time: "2026-01-01T00:00:01.000Z",
      outputs: { ok: true },
      error: "boom",
      extra: { status: "error" },
      tags: ["signal"],
      op: "patch",
    });
    expect(patch).toEqual({
      end_time: "2026-01-01T00:00:01.000Z",
      outputs: { ok: true },
      error: "boom",
      extra: { status: "error" },
      tags: ["signal"],
      trace_id: "trace-1",
      dotted_order: "parent.child",
    });
  });

  it("times out stuck createRun without throwing to the agent path", async () => {
    const client: LangSmithSdkClient = {
      createRun: async () =>
        new Promise((resolve) => {
          setTimeout(resolve, 5_000);
        }),
      updateRun: async () => undefined,
    };
    const cfg = getLangSmithConfig({
      tracingEnabled: true,
      apiKey: "lsv-offline-test",
      timeoutMs: 500,
    });
    // Bypass config floor so the SDK transport's per-send bound stays tight.
    const transport = new SdkLangSmithTransport(
      { ...cfg, apiKey: "lsv-offline-test", timeoutMs: 40 },
      { client },
    );
    const tracer = createSignalTracer({
      transport,
      forceEnableForTest: true,
      config: { ...cfg, timeoutMs: 500 },
    });
    const t0 = Date.now();
    await tracer.startSpan({ name: LANGSMITH_SPAN.edition });
    // Agent path returns immediately; must not wait on the stuck createRun.
    expect(Date.now() - t0).toBeLessThan(100);
    // Flush deadline is far below the hung createRun (5s).
    await tracer.flush(80);
    expect(Date.now() - t0).toBeLessThan(400);
    // Allow the per-send 40ms timeout to surface on the tracer.
    await tracer.flush(300);
    expect(
      tracer.transportErrors.some((e) => /langsmith_timeout_/i.test(e)),
    ).toBe(true);
  });
});
