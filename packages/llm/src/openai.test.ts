import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StoryAnalysisSchema } from "@signal/domain";
import { analyzeStory } from "./analyze.js";
import { getLlmConfig, OPENAI_EXPERIMENT_DEFAULTS } from "./config.js";
import { checkOpenAiAuthorization, openaiResponsesJson } from "./openai.js";
import {
  completeJson,
  getRemainingBudgetUsd,
  getSpendingLimitUsd,
  getUsageTotals,
  reserveBudgetUsd,
  resetCostLedgerForTests,
} from "./provider.js";
import {
  estimateCacheSavingsUsd,
  estimateCostUsd,
  estimateReservedCostUsd,
  pricingForModel,
} from "./tokens.js";
import { toOpenAiStrictSchema } from "./analysis-json-schema.js";

const sampleSources = [
  {
    articleId: "a1",
    url: "https://www.reuters.com/fixture/rates",
    title: "Central banks hold rates as inflation cools",
    snippet:
      "Officials signaled patience after data showed consumer prices easing for a third month.",
    publisher: "Reuters",
  },
];

const analysisPayload = {
  whatHappened: "Central banks held rates as inflation cooled.",
  whyItMatters: "Borrowing costs stay elevated for households and firms.",
  implications: "Watch the next CPI print and official guidance.",
  claims: [
    {
      id: "c1",
      text: "Central banks held rates",
      label: "fact",
      citations: [
        {
          articleId: "a1",
          url: "https://www.reuters.com/fixture/rates",
          publisher: "Reuters",
          quoteSpan: "Officials signaled patience",
          title: "Central banks hold rates as inflation cools",
        },
      ],
      uncertaintyNote: "",
      contradictedBy: [],
    },
  ],
  framing: {
    tone: "neutral",
    emotionalLanguage: [],
    selectiveEmphasis: [],
    coverageDifferences: [],
    summary: "Matter-of-fact rate hold coverage.",
    confidence: "medium",
    evidence: [],
  },
  sourceLeans: [],
  events: [],
  comparisonNotes: [],
  horizonNotes: {
    facts: ["Rates held"],
    expertPredictions: [],
    aiAnalysis: [],
    competingPerspectives: [],
    uncertainty: ["Snippet-only"],
    forecasts: [],
  },
  discoveryAngle: {
    whyOverlooked: "",
    curiosityHook: "",
    positiveOrConstructive: false,
    worldviewExpansion: "",
  },
  warnings: [],
};

describe("openai commercial provider (mocked — no paid calls)", () => {
  const prev = { ...process.env };
  let tmp: string;

  afterEach(() => {
    // Clear usage/cache while env still points at this test's tmp paths.
    resetCostLedgerForTests();
    process.env = { ...prev };
    vi.unstubAllGlobals();
    if (tmp && fs.existsSync(tmp)) {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("defaults to gpt-6.2-sol with medium reasoning effort", () => {
    process.env.SIGNAL_LLM_PROVIDER = "openai";
    process.env.OPENAI_API_KEY = "sk-test";
    delete process.env.OPENAI_MODEL;
    delete process.env.OPENAI_REASONING_EFFORT;
    const cfg = getLlmConfig();
    expect(cfg.openaiModel).toBe(OPENAI_EXPERIMENT_DEFAULTS.model);
    expect(cfg.openaiReasoningEffort).toBe("medium");
    expect(cfg.openaiAuthorized).toBe(true);
    expect(getSpendingLimitUsd()).toBe(10);
  });

  it("refuses OpenAI without explicit provider even with key", () => {
    process.env.SIGNAL_LLM_PROVIDER = "ollama";
    process.env.OPENAI_API_KEY = "sk-test";
    expect(getLlmConfig().openaiAuthorized).toBe(false);
    expect(checkOpenAiAuthorization().ok).toBe(false);
  });

  it("prices gpt-6.2-sol with cached input discount", () => {
    const p = pricingForModel("gpt-6.2-sol");
    expect(p.inputPerMTok).toBe(2);
    expect(p.outputPerMTok).toBe(10);
    expect(p.cachedInputPerMTok).toBe(0.1);
    const cost = estimateCostUsd("gpt-6.2-sol", 1_000_000, 1_000_000, 500_000);
    // 500k billable in @ $2 + 500k cached @ $0.10 + 1M out @ $10 = 1 + 0.05 + 10
    expect(cost).toBeCloseTo(11.05, 6);
    expect(estimateCacheSavingsUsd("gpt-6.2-sol", 1_000_000, 500_000)).toBeCloseTo(
      0.95,
      6,
    );
  });

  it("toOpenAiStrictSchema requires every property", () => {
    const schema = toOpenAiStrictSchema({
      type: "object",
      properties: {
        a: { type: "string" },
        b: {
          type: "object",
          properties: { c: { type: "string" } },
          additionalProperties: false,
        },
      },
      additionalProperties: false,
    });
    expect(schema.required).toEqual(["a", "b"]);
    expect((schema.properties as { b: { required: string[] } }).b.required).toEqual([
      "c",
    ]);
  });

  it("toOpenAiStrictSchema strictifies nested anyOf object branches", () => {
    const schema = toOpenAiStrictSchema({
      type: "object",
      properties: {
        args: {
          anyOf: [
            {
              type: "object",
              properties: { query: { type: "string" } },
            },
          ],
        },
      },
    });
    const branch = (
      schema.properties as {
        args: { anyOf: Array<{ additionalProperties: boolean; required: string[] }> };
      }
    ).args.anyOf[0]!;
    expect(branch.additionalProperties).toBe(false);
    expect(branch.required).toEqual(["query"]);
  });

  it("reserves budget before dispatch and blocks when insufficient", () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "signal-openai-"));
    process.env.SIGNAL_DATA_DIR = tmp;
    process.env.SIGNAL_LLM_USAGE_PATH = path.join(tmp, "usage.json");
    process.env.SIGNAL_LLM_SPENDING_LIMIT_USD = "0.000001";
    resetCostLedgerForTests();
    const reserved = estimateReservedCostUsd("gpt-6.2-sol", 2000, 4096);
    expect(reserved).toBeGreaterThan(0.000001);
    expect(reserveBudgetUsd(reserved)).toBe(false);
    expect(getRemainingBudgetUsd()).toBeCloseTo(0.000001, 9);
  });

  it("openaiResponsesJson posts Responses API with strict schema + reasoning", async () => {
    process.env.SIGNAL_LLM_PROVIDER = "openai";
    process.env.OPENAI_API_KEY = "sk-test";
    process.env.OPENAI_MODEL = "gpt-6.2-sol";
    process.env.OPENAI_REASONING_EFFORT = "medium";

    const fetchMock = vi.fn(async (_url: string | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        model?: string;
        reasoning?: { effort?: string };
        text?: { format?: { type?: string; strict?: boolean } };
        max_output_tokens?: number;
      };
      expect(body.model).toBe("gpt-6.2-sol");
      expect(body.reasoning?.effort).toBe("medium");
      expect(body.text?.format?.type).toBe("json_schema");
      expect(body.text?.format?.strict).toBe(true);
      return new Response(
        JSON.stringify({
          status: "completed",
          output_text: JSON.stringify({ ok: true }),
          usage: {
            input_tokens: 100,
            output_tokens: 40,
            total_tokens: 140,
            input_tokens_details: { cached_tokens: 20 },
            output_tokens_details: { reasoning_tokens: 15 },
          },
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await openaiResponsesJson({
      system: "sys",
      user: "user",
      formatSchema: {
        type: "object",
        additionalProperties: false,
        required: ["ok"],
        properties: { ok: { type: "boolean" } },
      },
    });
    expect(result.content).toContain("ok");
    expect(result.usage.cachedInputTokens).toBe(20);
    expect(result.usage.reasoningTokens).toBe(15);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("/v1/responses");
  });

  it("handles refusal without inventing content", async () => {
    process.env.SIGNAL_LLM_PROVIDER = "openai";
    process.env.OPENAI_API_KEY = "sk-test";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            status: "completed",
            output: [
              {
                type: "message",
                content: [{ type: "refusal", refusal: "I cannot assist." }],
              },
            ],
            usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 },
          }),
          { status: 200 },
        ),
      ),
    );
    const result = await openaiResponsesJson({
      system: "sys",
      user: "user",
      formatSchema: {
        type: "object",
        additionalProperties: false,
        required: ["x"],
        properties: { x: { type: "string" } },
      },
    });
    expect(result.content).toBeNull();
    expect(result.refusal).toMatch(/cannot assist/i);
  });

  it("retries on 429 then succeeds", async () => {
    process.env.SIGNAL_LLM_PROVIDER = "openai";
    process.env.OPENAI_API_KEY = "sk-test";
    process.env.OPENAI_MAX_RETRIES = "2";
    let calls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        calls += 1;
        if (calls === 1) {
          return new Response("rate limited", {
            status: 429,
            headers: { "retry-after": "0" },
          });
        }
        return new Response(
          JSON.stringify({
            status: "completed",
            output_text: "{\"x\":\"ok\"}",
            usage: { input_tokens: 5, output_tokens: 3, total_tokens: 8 },
          }),
          { status: 200 },
        );
      }),
    );
    const result = await openaiResponsesJson({
      system: "sys",
      user: "user",
      formatSchema: {
        type: "object",
        additionalProperties: false,
        required: ["x"],
        properties: { x: { type: "string" } },
      },
    });
    expect(result.content).toContain("ok");
    expect(calls).toBe(2);
  });

  it("completeJson OpenAI path records usage and never falls back silently", async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "signal-openai-"));
    process.env.SIGNAL_DATA_DIR = tmp;
    process.env.SIGNAL_LLM_CACHE_DIR = path.join(tmp, "cache");
    process.env.SIGNAL_LLM_USAGE_PATH = path.join(tmp, "usage.json");
    process.env.SIGNAL_LLM_PROVIDER = "openai";
    process.env.OPENAI_API_KEY = "sk-test";
    process.env.SIGNAL_ALLOW_HEURISTIC_FALLBACK = "false";
    process.env.SIGNAL_LLM_SPENDING_LIMIT_USD = "10";
    resetCostLedgerForTests();

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            status: "completed",
            output_text: JSON.stringify(analysisPayload),
            usage: {
              input_tokens: 500,
              output_tokens: 200,
              total_tokens: 700,
              input_tokens_details: { cached_tokens: 100 },
              output_tokens_details: { reasoning_tokens: 50 },
            },
          }),
          { status: 200 },
        ),
      ),
    );

    const result = await completeJson({
      system: "sys",
      user: "user",
      operation: "test_openai",
      formatSchema: {
        type: "object",
        additionalProperties: false,
        required: ["whatHappened"],
        properties: { whatHappened: { type: "string" } },
      },
    });
    expect(result.provider).toBe("openai");
    expect(result.content).toContain("Central banks");
    expect(result.cachedInputTokens).toBe(100);
    expect(result.reasoningTokens).toBe(50);
    expect(result.estimatedCostUsd).toBeGreaterThan(0);
    expect(result.cacheSavingsUsd).toBeGreaterThan(0);
    const usage = getUsageTotals();
    expect(usage.spentUsd).toBeGreaterThan(0);
    expect(usage.inputTokens).toBe(500);
  });

  it("analyzeStory with mocked OpenAI returns llm mode", async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "signal-openai-"));
    process.env.SIGNAL_DATA_DIR = tmp;
    process.env.SIGNAL_LLM_CACHE_DIR = path.join(tmp, "cache");
    process.env.SIGNAL_LLM_USAGE_PATH = path.join(tmp, "usage.json");
    process.env.SIGNAL_LLM_PROVIDER = "openai";
    process.env.OPENAI_API_KEY = "sk-test";
    process.env.SIGNAL_ALLOW_HEURISTIC_FALLBACK = "false";
    resetCostLedgerForTests();

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            status: "completed",
            output_text: JSON.stringify(analysisPayload),
            usage: {
              input_tokens: 400,
              output_tokens: 180,
              total_tokens: 580,
              input_tokens_details: { cached_tokens: 0 },
              output_tokens_details: { reasoning_tokens: 40 },
            },
          }),
          { status: 200 },
        ),
      ),
    );

    const result = await analyzeStory({
      clusterTitle: "Central banks hold rates",
      topics: ["business"],
      sources: sampleSources,
      experienceHints: { horizon: true },
    });
    expect(result.analysis.analysisMode).toBe("llm");
    expect(result.modelInfo).toMatch(/openai:gpt-6\.2-sol/);
    expect(
      result.analysis.warnings.some((w) => /DEGRADED.*heuristic/i.test(w)),
    ).toBe(false);
    expect(StoryAnalysisSchema.parse(result.analysis).claims.length).toBeGreaterThan(
      0,
    );
  });

  it("does not dispatch when spending limit blocks reservation", async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "signal-openai-"));
    process.env.SIGNAL_DATA_DIR = tmp;
    process.env.SIGNAL_LLM_USAGE_PATH = path.join(tmp, "usage.json");
    process.env.SIGNAL_LLM_PROVIDER = "openai";
    process.env.OPENAI_API_KEY = "sk-test";
    process.env.SIGNAL_LLM_SPENDING_LIMIT_USD = "0.0000001";
    resetCostLedgerForTests();

    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const result = await completeJson({
      system: "sys ".repeat(200),
      user: "user ".repeat(200),
      operation: "blocked",
      formatSchema: {
        type: "object",
        additionalProperties: false,
        required: ["x"],
        properties: { x: { type: "string" } },
      },
    });
    expect(result.content).toBeNull();
    expect(result.failureClass).toBe("spending_limit");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
