/**
 * Offline hierarchical V2 trace tests — mocked LangSmith transport only.
 * No paid inference, search, or live LangSmith export.
 */
import { describe, expect, it } from "vitest";
import {
  createSignalTracer,
  MockLangSmithTransport,
  LANGSMITH_SPAN,
} from "./index.js";
import {
  createScriptedDirector,
  runInvestigativeAgent,
} from "../briefing-lab-v2/index.js";
import { FixtureResearchProvider } from "../research/providers/fixture.js";
import type { LabCandidateCard, LabSlateItem } from "@signal/domain";

const card: LabCandidateCard = {
  id: "story-fed-cut",
  title: "Federal Reserve cuts rates",
  topics: ["economy", "fed"],
  publishers: ["Federal Reserve"],
  sourceCount: 2,
  globalImportance: 0.9,
  discoveryScore: 0.4,
  snippet: "FOMC decision on March 15, 2026",
  previouslyReported: false,
  materialUpdate: true,
  inProductionBriefing: false,
  stratum: "production_anchor",
};

const slateItem: LabSlateItem = {
  id: "story-fed-cut",
  rank: 1,
  theme: "economy",
  groupId: "macro",
  whySelected: "Material monetary policy decision",
  personalVsGlobal: "global",
  researchObjectives: ["primary_source", "development", "evidence_gaps"],
};

describe("hierarchical V2 langsmith traces", () => {
  it("emits edition>story>agent>tools hierarchy from synthetic fixtures", async () => {
    const mock = new MockLangSmithTransport();
    const tracer = createSignalTracer({
      transport: mock,
      forceEnableForTest: true,
    });

    const edition = await tracer.startSpan({
      name: LANGSMITH_SPAN.edition,
      metadata: { experimentId: "offline-fixture", researchEngine: "v2" },
    });
    const story = await edition.child({
      name: LANGSMITH_SPAN.story,
      inputs: { storyId: card.id },
      metadata: { storyId: card.id, researchEngine: "v2" },
    });

    const result = await runInvestigativeAgent({
      card,
      slateItem,
      provider: new FixtureResearchProvider(),
      worldId: "corroborated_primary",
      directorMode: "scripted",
      director: createScriptedDirector({ worldId: "corroborated_primary" }),
      tracer,
      parentSpan: story,
    });

    await story.end({
      outputs: {
        held: result.held,
        evidenceStatus: result.story.evidenceStatus,
      },
      status: result.held ? "hold" : "ok",
    });
    await edition.end({ outputs: { ok: true } });
    await tracer.flush();

    const posts = mock.events.filter((e) => e.op === "post");
    const names = posts.map((e) => e.name);
    expect(names[0]).toBe(LANGSMITH_SPAN.edition);
    expect(names).toContain(LANGSMITH_SPAN.story);
    expect(names).toContain(LANGSMITH_SPAN.investigativeAgent);
    expect(names).toContain(LANGSMITH_SPAN.proposeQuestions);
    expect(names).toContain(LANGSMITH_SPAN.searchWeb);
    expect(names).toContain(LANGSMITH_SPAN.evaluateEvidence);
    expect(names).toContain(LANGSMITH_SPAN.writeNarrative);
    expect(names).toContain(LANGSMITH_SPAN.verifyClaims);
    expect(names).toContain(LANGSMITH_SPAN.publishDecision);

    const agent = posts.find(
      (e) => e.name === LANGSMITH_SPAN.investigativeAgent,
    )!;
    const storyPost = posts.find((e) => e.name === LANGSMITH_SPAN.story)!;
    expect(agent.parent_run_id).toBe(storyPost.id);
    expect(result.held).toBe(false);
  });

  it("surfaces invalid director schema rejection via onValidationEvent", async () => {
    const mock = new MockLangSmithTransport();
    const tracer = createSignalTracer({
      transport: mock,
      forceEnableForTest: true,
    });
    const parent = await tracer.startSpan({
      name: LANGSMITH_SPAN.story,
      metadata: { storyId: card.id, researchEngine: "v2" },
    });

    const result = await runInvestigativeAgent({
      card,
      slateItem,
      provider: new FixtureResearchProvider(),
      worldId: "corroborated_primary",
      directorMode: "llm",
      tracer,
      parentSpan: parent,
      llmDirectorOptions: {
        maxSchemaRepairs: 0,
        completeJsonImpl: async () => ({
          content: JSON.stringify({
            decision: {
              tool: "search_web",
              args: { notAValidField: true },
              rationale: "bad",
            },
          }),
          provider: "heuristic",
          model: "mock-director",
          latencyMs: 1,
          inputTokensEst: 10,
          outputTokensEst: 10,
          estimatedCostUsd: 0,
          degraded: false,
        }),
      },
    });

    await parent.end({
      outputs: { held: result.held },
      status: result.held ? "hold" : "ok",
      error: result.story.holdReason,
    });
    await tracer.flush();

    expect(result.held).toBe(true);
    expect(result.story.holdReason).toMatch(/llm_director_unavailable|schema/i);

    const validation = mock.findByName(LANGSMITH_SPAN.schemaValidation);
    expect(validation.length).toBeGreaterThan(0);
    const recovery = mock.findByName(LANGSMITH_SPAN.recovery);
    expect(recovery.length).toBeGreaterThan(0);

    // Diagnostics persist on host toolTrace even without a concrete tool.
    expect(
      result.diagnostics.toolTrace.some(
        (t) =>
          t.diagnostics &&
          (t.diagnostics as { kind?: string }).kind ===
            "llm_director_schema_invalid",
      ),
    ).toBe(true);
  });

  it("records recovered:true validation events when repair succeeds", async () => {
    const mock = new MockLangSmithTransport();
    const tracer = createSignalTracer({
      transport: mock,
      forceEnableForTest: true,
    });
    const parent = await tracer.startSpan({
      name: LANGSMITH_SPAN.story,
      metadata: { storyId: card.id },
    });

    let calls = 0;
    const result = await runInvestigativeAgent({
      card,
      slateItem,
      provider: new FixtureResearchProvider(),
      worldId: "corroborated_primary",
      directorMode: "llm",
      // Stop after first successful director decision so we don't need a full LLM loop.
      director: undefined,
      tracer,
      parentSpan: parent,
      llmDirectorOptions: {
        maxSchemaRepairs: 1,
        completeJsonImpl: async () => {
          calls += 1;
          if (calls === 1) {
            return {
              content: JSON.stringify({
                decision: {
                  tool: "search_web",
                  args: { notAValidField: true },
                  rationale: "bad",
                },
              }),
              provider: "heuristic",
              model: "mock-director",
              latencyMs: 1,
              inputTokensEst: 10,
              outputTokensEst: 10,
              estimatedCostUsd: 0,
              degraded: false,
            };
          }
          // Repair: stop immediately so agent can HOLD/finish without full research.
          return {
            content: JSON.stringify({
              decision: {
                tool: "stop",
                args: { rationale: "recovered_stop" },
                rationale: "recovered",
              },
            }),
            provider: "heuristic",
            model: "mock-director",
            latencyMs: 1,
            inputTokensEst: 10,
            outputTokensEst: 10,
            estimatedCostUsd: 0,
            degraded: false,
          };
        },
      },
    });

    await parent.end({ outputs: { held: result.held } });
    await tracer.flush();

    const validationPatches = mock.events.filter(
      (e) =>
        e.name === LANGSMITH_SPAN.schemaValidation && e.op === "patch",
    );
    expect(
      validationPatches.some(
        (e) => (e.outputs as { recovered?: boolean } | undefined)?.recovered,
      ),
    ).toBe(true);
    expect(
      result.diagnostics.toolTrace.some(
        (t) =>
          (t.diagnostics as { recovered?: boolean } | undefined)?.recovered ===
          true,
      ),
    ).toBe(true);
  });

  it("does not affect execution when LangSmith transport fails", async () => {
    const mock = new MockLangSmithTransport();
    mock.failAlways = true;
    const tracer = createSignalTracer({
      transport: mock,
      forceEnableForTest: true,
    });
    const story = await tracer.startSpan({ name: LANGSMITH_SPAN.story });

    const result = await runInvestigativeAgent({
      card,
      slateItem,
      provider: new FixtureResearchProvider(),
      worldId: "corroborated_primary",
      directorMode: "scripted",
      director: createScriptedDirector({ worldId: "corroborated_primary" }),
      tracer,
      parentSpan: story,
    });

    await tracer.flush();
    expect(result.held).toBe(false);
    expect(result.story.evidenceStatus).toBeTruthy();
    expect(tracer.transportErrors.length).toBeGreaterThan(0);
  });
});
