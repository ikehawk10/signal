import { describe, expect, it } from "vitest";
import {
  runSyntheticLangSmithSmoke,
  SYNTHETIC_SMOKE_COMMAND,
} from "./synthetic-smoke.js";
import { LANGSMITH_SPAN, MockLangSmithTransport } from "./index.js";

describe("synthetic langsmith smoke", () => {
  it("documents the exact offline command", () => {
    expect(SYNTHETIC_SMOKE_COMMAND).toBe(
      "pnpm --filter @signal/llm langsmith:smoke",
    );
  });

  it("builds hierarchy without OpenAI/Tavily/live export", async () => {
    const transport = new MockLangSmithTransport();
    const result = await runSyntheticLangSmithSmoke({ transport });
    expect(result.ok).toBe(true);
    expect(result.liveExport).toBe(false);
    expect(result.openaiCalls).toBe(0);
    expect(result.tavilyCalls).toBe(0);
    expect(result.command).toBe(SYNTHETIC_SMOKE_COMMAND);
    expect(result.hierarchy).toEqual([
      LANGSMITH_SPAN.edition,
      LANGSMITH_SPAN.story,
      LANGSMITH_SPAN.investigativeAgent,
      LANGSMITH_SPAN.searchWeb,
    ]);
    expect(result.postCount).toBe(4);
    expect(result.patchCount).toBe(4);
    expect(result.transportKind).toBe("mock");

    const agent = transport.events.find(
      (e) => e.name === LANGSMITH_SPAN.investigativeAgent && e.op === "post",
    )!;
    const story = transport.events.find(
      (e) => e.name === LANGSMITH_SPAN.story && e.op === "post",
    )!;
    expect(agent.parent_run_id).toBe(story.id);
  });
});
