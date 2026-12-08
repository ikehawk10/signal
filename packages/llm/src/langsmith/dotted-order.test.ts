/**
 * Offline validation that Signal dotted_order matches official RunTree /
 * convertToDottedOrderFormat semantics — no network.
 */
import { describe, expect, it } from "vitest";
import { RunTree } from "langsmith";
import { convertToDottedOrderFormat } from "langsmith/lib/run_trees.js";
import { buildSdkDottedOrder } from "./dotted-order.js";
import {
  createSignalTracer,
  MockLangSmithTransport,
  LANGSMITH_SPAN,
  SdkLangSmithTransport,
  type LangSmithSdkClient,
} from "./index.js";
import { getLangSmithConfig } from "./config.js";

describe("SDK dotted_order formatting", () => {
  it("buildSdkDottedOrder matches convertToDottedOrderFormat / RunTree", () => {
    const start = Date.now();
    const id = "11111111-1111-4111-8111-111111111111";
    const fromHelper = buildSdkDottedOrder({
      startTime: start,
      runId: id,
      executionOrder: 1,
    });
    const fromSdk = convertToDottedOrderFormat(start, id, 1).dottedOrder;
    expect(fromHelper).toBe(fromSdk);

    const tree = new RunTree({
      name: "root",
      run_type: "chain",
      id,
      start_time: start,
      inputs: {},
      tracingEnabled: false,
    });
    expect(tree.dotted_order).toBe(fromSdk);
  });

  it("child dotted_order is parent + '.' + segment (RunTree semantics)", () => {
    const root = new RunTree({
      name: "edition",
      run_type: "chain",
      inputs: {},
      tracingEnabled: false,
    });
    const child = root.createChild({
      name: "story",
      run_type: "chain",
      inputs: {},
    });
    const rebuilt = buildSdkDottedOrder({
      startTime: child.start_time,
      runId: child.id,
      executionOrder: child.execution_order,
      parentDottedOrder: root.dotted_order,
    });
    expect(rebuilt).toBe(child.dotted_order);
    expect(child.dotted_order.startsWith(`${root.dotted_order}.`)).toBe(true);
    expect(child.trace_id).toBe(root.trace_id);
  });

  it("Signal tracer createRun payloads use SDK dotted_order hierarchy", async () => {
    const creates: Array<Record<string, unknown>> = [];
    const client: LangSmithSdkClient = {
      createRun: async (run) => {
        creates.push(structuredClone(run));
      },
      updateRun: async () => undefined,
    };
    const cfg = getLangSmithConfig({
      tracingEnabled: true,
      apiKey: "lsv-offline",
      deploymentEnv: "lab",
      timeoutMs: 1_000,
    });
    const transport = new SdkLangSmithTransport(
      { ...cfg, apiKey: "lsv-offline" },
      { client },
    );
    const tracer = createSignalTracer({
      transport,
      forceEnableForTest: true,
      config: cfg,
    });

    const edition = await tracer.startSpan({ name: LANGSMITH_SPAN.edition });
    const story = await edition.child({ name: LANGSMITH_SPAN.story });
    const agent = await story.child({
      name: LANGSMITH_SPAN.investigativeAgent,
    });
    await agent.end();
    await story.end();
    await edition.end();
    await tracer.flush(1_000);

    expect(creates).toHaveLength(3);
    const [e, s, a] = creates;
    expect(typeof e!.dotted_order).toBe("string");
    expect(typeof s!.dotted_order).toBe("string");
    expect(typeof a!.dotted_order).toBe("string");
    expect(String(s!.dotted_order).startsWith(`${e!.dotted_order}.`)).toBe(
      true,
    );
    expect(String(a!.dotted_order).startsWith(`${s!.dotted_order}.`)).toBe(
      true,
    );
    expect(s!.parent_run_id).toBe(e!.id);
    expect(a!.parent_run_id).toBe(s!.id);
    expect(a!.trace_id).toBe(e!.trace_id);

    // Agent is the first child of story → execution_order 2 (RunTree semantics).
    const fromHelper = buildSdkDottedOrder({
      startTime: String(a!.start_time),
      runId: String(a!.id),
      executionOrder: 2,
      parentDottedOrder: String(s!.dotted_order),
    });
    expect(a!.dotted_order).toBe(fromHelper);
    const agentSeg = String(a!.dotted_order).split(".").pop()!;
    expect(agentSeg).toBe(
      convertToDottedOrderFormat(
        Date.parse(String(a!.start_time)),
        String(a!.id),
        2,
      ).dottedOrder,
    );
  });

  it("mock transport hierarchy preserves SDK dotted_order prefixes", async () => {
    const mock = new MockLangSmithTransport();
    const tracer = createSignalTracer({
      transport: mock,
      forceEnableForTest: true,
    });
    const edition = await tracer.startSpan({ name: LANGSMITH_SPAN.edition });
    const story = await edition.child({ name: LANGSMITH_SPAN.story });
    await story.end();
    await edition.end();
    await tracer.flush();

    const posts = mock.events.filter((e) => e.op === "post");
    expect(posts[1]!.dotted_order!.startsWith(`${posts[0]!.dotted_order}.`)).toBe(
      true,
    );
    // Hand-rolled "uuid.000001" format must not appear.
    expect(posts[0]!.dotted_order).not.toMatch(/^[0-9a-f-]{36}\.\d{6}$/i);
    expect(posts[0]!.dotted_order).toMatch(/Z[0-9a-f-]{36}$/i);
  });
});
