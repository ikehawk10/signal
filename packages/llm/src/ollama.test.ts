import { afterEach, describe, expect, it, vi } from "vitest";
import { StoryAnalysisSchema } from "@signal/domain";
import {
  analyzeStory,
  coerceLlmAnalysisJson,
  tryParseStoryAnalysis,
} from "./analyze.js";
import {
  buildCacheFingerprint,
  clearPersistentCacheForTests,
  writePersistentCache,
  readPersistentCache,
} from "./cache.js";
import {
  getLlmConfig,
  LLM_CACHE_SCHEMA_VERSION,
  ANALYZE_PROMPT_VERSION,
} from "./config.js";
import { checkOllamaHealth } from "./ollama.js";
import {
  resetCostLedgerForTests,
  completeJson,
  commitValidatedCache,
} from "./provider.js";
import { shortlistClusterIds } from "./shortlist.js";
import { writeProgress, readProgress } from "./progress.js";
import { joinStringField } from "./analysis-json-schema.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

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

describe("ollama provider contract (mocked)", () => {
  const prev = { ...process.env };
  let tmp: string;

  afterEach(() => {
    process.env = { ...prev };
    resetCostLedgerForTests();
    vi.unstubAllGlobals();
    if (tmp && fs.existsSync(tmp)) {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("resolves SIGNAL_LLM_PROVIDER=ollama", () => {
    process.env.SIGNAL_LLM_PROVIDER = "ollama";
    delete process.env.OPENAI_API_KEY;
    expect(getLlmConfig().provider).toBe("ollama");
    expect(getLlmConfig().ollamaModel).toBe("qwen3:4b");
    expect(getLlmConfig().allowHeuristicFallback).toBe(false);
  });

  it("does not authorize OpenAI without explicit provider", () => {
    process.env.SIGNAL_LLM_PROVIDER = "ollama";
    process.env.OPENAI_API_KEY = "sk-test";
    expect(getLlmConfig().openaiAuthorized).toBe(false);
  });

  it("typo provider does not enable OpenAI spend", () => {
    process.env.SIGNAL_LLM_PROVIDER = "ollmaa";
    process.env.OPENAI_API_KEY = "sk-test";
    expect(getLlmConfig().provider).toBe("heuristic");
    expect(getLlmConfig().openaiAuthorized).toBe(false);
  });

  it("checkOllamaHealth parses tags", async () => {
    process.env.SIGNAL_LLM_PROVIDER = "ollama";
    process.env.OLLAMA_MODEL = "qwen3:4b";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ models: [{ name: "qwen3:4b" }] }), {
          status: 200,
        }),
      ),
    );
    const health = await checkOllamaHealth(getLlmConfig());
    expect(health.ok).toBe(true);
    expect(health.modelAvailable).toBe(true);
  });

  it("checkOllamaHealth rejects sibling tags", async () => {
    process.env.SIGNAL_LLM_PROVIDER = "ollama";
    process.env.OLLAMA_MODEL = "qwen3:4b";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ models: [{ name: "qwen3:8b" }] }), {
          status: 200,
        }),
      ),
    );
    const health = await checkOllamaHealth(getLlmConfig());
    expect(health.ok).toBe(true);
    expect(health.modelAvailable).toBe(false);
  });

  it("completeJson uses Ollama native chat; caches only after commitValidatedCache", async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "signal-llm-"));
    process.env.SIGNAL_LLM_PROVIDER = "ollama";
    process.env.SIGNAL_LLM_CACHE_DIR = path.join(tmp, "cache");
    process.env.SIGNAL_DATA_DIR = tmp;
    delete process.env.OPENAI_API_KEY;

    const payload = {
      whatHappened: "Central banks held rates as inflation cooled.",
      whyItMatters: "Borrowing costs stay elevated.",
      implications: "Watch the next CPI print.",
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
            },
          ],
        },
      ],
      framing: {
        tone: "neutral",
        summary: "Matter-of-fact rate hold coverage.",
        coverageDifferences: [],
      },
    };

    const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const u = String(url);
      if (u.endsWith("/api/tags")) {
        return new Response(JSON.stringify({ models: [{ name: "qwen3:4b" }] }), {
          status: 200,
        });
      }
      if (u.endsWith("/api/chat")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          format?: unknown;
        };
        expect(body.format).toBeTruthy();
        expect(body.format).not.toBe("json");
        expect(typeof body.format).toBe("object");
        return new Response(
          JSON.stringify({
            message: { content: JSON.stringify(payload) },
            eval_count: 40,
            prompt_eval_count: 200,
            eval_duration: 2_000_000_000,
          }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const first = await completeJson({
      system: "sys",
      user: "user",
      operation: "test",
      formatSchema: { type: "object", properties: { whatHappened: { type: "string" } } },
    });
    expect(first.content).toContain("Central banks");
    expect(first.provider).toBe("ollama");
    expect(first.degraded).toBe(false);
    expect(first.fingerprint).toBeTruthy();

    // Without commitValidatedCache, second call must hit the network again.
    const secondBeforeCommit = await completeJson({
      system: "sys",
      user: "user",
      operation: "test",
      formatSchema: { type: "object", properties: { whatHappened: { type: "string" } } },
    });
    expect(secondBeforeCommit.cacheHit).toBeFalsy();

    commitValidatedCache({
      fingerprint: first.fingerprint!,
      content: first.content!,
      provider: String(first.provider),
      model: first.model,
      promptVersion: first.promptVersion ?? ANALYZE_PROMPT_VERSION,
    });

    const second = await completeJson({
      system: "sys",
      user: "user",
      operation: "test",
      formatSchema: { type: "object", properties: { whatHappened: { type: "string" } } },
    });
    expect(second.cacheHit).toBe(true);
    const chatCalls = fetchMock.mock.calls.filter((c) =>
      String(c[0]).endsWith("/api/chat"),
    );
    expect(chatCalls.length).toBe(2);
  });

  it("analyzeStory with mocked Ollama returns llm mode and no silent heuristic", async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "signal-llm-"));
    process.env.SIGNAL_LLM_PROVIDER = "ollama";
    process.env.SIGNAL_LLM_CACHE_DIR = path.join(tmp, "cache");
    resetCostLedgerForTests();

    const payload = {
      whatHappened: "Banks held rates.",
      whyItMatters: "Credit conditions.",
      implications: "Watch CPI.",
      claims: [
        {
          id: "c1",
          text: "Banks held rates",
          label: "fact",
          citations: [
            {
              articleId: "a1",
              url: sampleSources[0]!.url,
              publisher: "Reuters",
              quoteSpan: "Officials signaled patience",
            },
          ],
        },
      ],
      framing: { tone: "neutral", summary: "Calm coverage" },
      horizonNotes: {
        facts: ["Rates held"],
        expertPredictions: [],
        aiAnalysis: ["Trajectory depends on CPI"],
        competingPerspectives: [],
        uncertainty: ["Snippet-only evidence"],
      },
    };

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL) => {
        const u = String(url);
        if (u.endsWith("/api/tags")) {
          return new Response(JSON.stringify({ models: [{ name: "qwen3:4b" }] }), {
            status: 200,
          });
        }
        return new Response(
          JSON.stringify({ message: { content: JSON.stringify(payload) } }),
          { status: 200 },
        );
      }),
    );

    const result = await analyzeStory({
      clusterTitle: "Central banks hold rates",
      topics: ["business"],
      sources: sampleSources,
      experienceHints: { horizon: true },
    });
    expect(result.analysis.analysisMode).toBe("llm");
    expect(result.modelInfo).toMatch(/ollama/);
    expect(result.analysis.warnings.some((w) => /DEGRADED.*heuristic/i.test(w))).toBe(
      false,
    );
    expect(StoryAnalysisSchema.parse(result.analysis).claims.length).toBeGreaterThan(0);
  });

  it("rejects truncated Ollama output as non-publishable failure", async () => {
    process.env.SIGNAL_LLM_PROVIDER = "ollama";
    delete process.env.SIGNAL_ALLOW_HEURISTIC_FALLBACK;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL) => {
        const u = String(url);
        if (u.endsWith("/api/tags")) {
          return new Response(JSON.stringify({ models: [{ name: "qwen3:4b" }] }), {
            status: 200,
          });
        }
        return new Response(
          JSON.stringify({
            message: { content: '{"whatHappened":"partial' },
            done_reason: "length",
            eval_count: 700,
          }),
          { status: 200 },
        );
      }),
    );
    const result = await analyzeStory({
      clusterTitle: "Central banks hold rates",
      topics: ["business"],
      sources: sampleSources,
    });
    expect(result.analysis.analysisMode).toBe("llm");
    expect(result.analysis.warnings.some((w) => w.startsWith("AI_INFERENCE_FAILED"))).toBe(
      true,
    );
    expect(result.analysis.warnings.some((w) => /truncated/i.test(w))).toBe(true);
    expect(result.analysis.warnings.some((w) => /NOT silently substituted/i.test(w))).toBe(
      true,
    );
  });

  it("does not silently substitute heuristic when Ollama is down", async () => {
    process.env.SIGNAL_LLM_PROVIDER = "ollama";
    delete process.env.SIGNAL_ALLOW_HEURISTIC_FALLBACK;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("ECONNREFUSED");
      }),
    );
    const result = await analyzeStory({
      clusterTitle: "Central banks hold rates",
      topics: ["business"],
      sources: sampleSources,
    });
    expect(result.analysis.analysisMode).toBe("llm");
    expect(result.analysis.warnings.some((w) => w.startsWith("AI_INFERENCE_FAILED"))).toBe(
      true,
    );
    expect(result.analysis.warnings.some((w) => /NOT silently substituted/i.test(w))).toBe(
      true,
    );
  });

  it("coerceLlmAnalysisJson fills framing defaults", () => {
    const coerced = coerceLlmAnalysisJson({
      whatHappened: "x",
      whyItMatters: "y",
      implications: "z",
      claims: [{ text: "a fact", label: "fact" }],
    }) as Record<string, unknown>;
    expect((coerced.framing as { tone: string }).tone).toBe("unknown");
    const parsed = StoryAnalysisSchema.parse(coerced);
    expect(parsed.claims[0]?.id).toBeTruthy();
  });

  it("normalizes implications-as-array to string (Qwen3 regression)", () => {
    expect(joinStringField(["Watch CPI", "Watch Fed minutes"])).toBe(
      "Watch CPI Watch Fed minutes",
    );
    const coerced = coerceLlmAnalysisJson({
      whatHappened: ["Banks held rates.", "Inflation cooled."],
      whyItMatters: "Credit conditions.",
      implications: ["Watch the next CPI print.", "Avoid over-extrapolating."],
      claims: [
        {
          id: "c1",
          text: "Banks held rates",
          label: "fact",
          citations: [
            {
              articleId: "a1",
              url: "https://www.reuters.com/fixture/rates",
              publisher: "Reuters",
              quoteSpan: "Officials signaled patience",
            },
          ],
        },
      ],
      framing: { tone: "neutral", summary: "Calm" },
    }) as Record<string, unknown>;
    expect(typeof coerced.implications).toBe("string");
    expect(typeof coerced.whatHappened).toBe("string");
    const parsed = StoryAnalysisSchema.parse(coerced);
    expect(parsed.implications).toContain("Watch the next CPI print.");
    expect(parsed.whatHappened).toContain("Banks held rates.");
  });

  it("tryParseStoryAnalysis rejects invalid and accepts normalized array fields", () => {
    const bad = tryParseStoryAnalysis(`{"whatHappened":"only"}`);
    expect(bad.ok).toBe(false);

    const good = tryParseStoryAnalysis(
      JSON.stringify({
        whatHappened: "Banks held rates.",
        whyItMatters: "Credit.",
        implications: ["Watch CPI", "Watch wages"],
        claims: [
          {
            id: "c1",
            text: "Held rates",
            label: "fact",
            citations: [
              {
                articleId: "a1",
                url: "https://www.reuters.com/fixture/rates",
                publisher: "Reuters",
              },
            ],
          },
        ],
        framing: { tone: "neutral", summary: "Calm" },
      }),
    );
    expect(good.ok).toBe(true);
    if (good.ok) {
      expect(typeof good.analysis.implications).toBe("string");
      expect(good.analysis.implications).toContain("Watch CPI");
    }
  });

  it("rejects legacy unvalidated cache entries", () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "signal-cache-"));
    process.env.SIGNAL_LLM_CACHE_DIR = path.join(tmp, "cache");
    const fp = "deadbeef";
    const dir = path.join(tmp, "cache");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, `${fp}.json`),
      JSON.stringify({
        content: '{"implications":["poison"]}',
        provider: "ollama",
        model: "qwen3:4b",
        promptVersion: "old",
        createdAt: new Date().toISOString(),
        fingerprint: fp,
        // missing validated + cacheSchemaVersion
      }),
    );
    expect(readPersistentCache(fp)).toBeNull();
    expect(fs.existsSync(path.join(dir, `${fp}.json`))).toBe(false);
  });

  it("analyzeStory succeeds when model returns implications as array", async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "signal-llm-"));
    process.env.SIGNAL_LLM_PROVIDER = "ollama";
    process.env.SIGNAL_LLM_CACHE_DIR = path.join(tmp, "cache");
    resetCostLedgerForTests();

    const payload = {
      whatHappened: "Banks held rates.",
      whyItMatters: "Credit conditions.",
      // Reproduce the founder failure mode: Qwen3 returns an array.
      implications: ["Watch CPI.", "Watch wage data."],
      claims: [
        {
          id: "c1",
          text: "Banks held rates",
          label: "fact",
          citations: [
            {
              articleId: "a1",
              url: sampleSources[0]!.url,
              publisher: "Reuters",
              quoteSpan: "Officials signaled patience",
            },
          ],
        },
      ],
      framing: { tone: "neutral", summary: "Calm coverage" },
    };

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL, init?: RequestInit) => {
        const u = String(url);
        if (u.endsWith("/api/tags")) {
          return new Response(JSON.stringify({ models: [{ name: "qwen3:4b" }] }), {
            status: 200,
          });
        }
        if (u.endsWith("/api/chat")) {
          const body = JSON.parse(String(init?.body ?? "{}")) as {
            format?: { required?: string[] };
          };
          expect(body.format && typeof body.format).toBe("object");
          expect(body.format?.required).toContain("implications");
        }
        return new Response(
          JSON.stringify({ message: { content: JSON.stringify(payload) } }),
          { status: 200 },
        );
      }),
    );

    const result = await analyzeStory({
      clusterTitle: "Central banks hold rates",
      topics: ["business"],
      sources: sampleSources,
    });
    expect(result.analysis.analysisMode).toBe("llm");
    expect(result.analysis.warnings.some((w) => w.startsWith("AI_INFERENCE_FAILED"))).toBe(
      false,
    );
    expect(typeof result.analysis.implications).toBe("string");
    expect(result.analysis.implications).toContain("Watch CPI.");
    StoryAnalysisSchema.parse(result.analysis);

    // Second call should hit validated cache (no silent poison).
    const second = await analyzeStory({
      clusterTitle: "Central banks hold rates",
      topics: ["business"],
      sources: sampleSources,
    });
    expect(second.analysis.warnings.some((w) => /persistent inference cache/i.test(w))).toBe(
      true,
    );
  });

  it("does not cache invalid responses; acceptCached drops poison", async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "signal-llm-"));
    process.env.SIGNAL_LLM_PROVIDER = "ollama";
    process.env.SIGNAL_LLM_CACHE_DIR = path.join(tmp, "cache");
    resetCostLedgerForTests();

    const invalid = JSON.stringify({ whatHappened: "only" });
    const fingerprint = buildCacheFingerprint({
      promptVersion: ANALYZE_PROMPT_VERSION,
      operation: "poison-test",
      system: "s",
      user: "u",
    });
    // Simulate a mistakenly validated-but-schema-invalid entry.
    writePersistentCache({
      content: invalid,
      provider: "ollama",
      model: "qwen3:4b",
      promptVersion: ANALYZE_PROMPT_VERSION,
      cacheSchemaVersion: LLM_CACHE_SCHEMA_VERSION,
      createdAt: new Date().toISOString(),
      fingerprint,
      validated: true,
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("ECONNREFUSED");
      }),
    );

    const live = await completeJson({
      system: "s",
      user: "u",
      operation: "poison-test",
      promptVersion: ANALYZE_PROMPT_VERSION,
      acceptCached: (content) => tryParseStoryAnalysis(content).ok,
    });
    expect(live.cacheHit).toBeFalsy();
    expect(live.content).toBeNull();
    expect(readPersistentCache(fingerprint)).toBeNull();
  });

  it("shortlists by importance and discovery", () => {
    const ids = shortlistClusterIds(
      [
        { id: "a", globalImportance: 0.9, discoveryScore: 0.1 },
        { id: "b", globalImportance: 0.8, discoveryScore: 0.2 },
        { id: "c", globalImportance: 0.1, discoveryScore: 0.95 },
        { id: "d", globalImportance: 0.7, discoveryScore: 0.05 },
        { id: "e", globalImportance: 0.6, discoveryScore: 0.05 },
        { id: "f", globalImportance: 0.05, discoveryScore: 0.01 },
      ],
      { briefingLength: 3, horizonCount: 3, discoveryCount: 1 },
    );
    expect(ids).toContain("a");
    expect(ids).toContain("c");
    expect(ids.length).toBeLessThanOrEqual(5);
  });

  it("writes and reads progress", () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "signal-prog-"));
    process.env.SIGNAL_PROGRESS_PATH = path.join(tmp, "progress.json");
    writeProgress({
      status: "running",
      phase: "analyze",
      message: "story 1/3",
      current: 1,
      total: 3,
      provider: "ollama",
      model: "qwen3:4b",
    });
    const p = readProgress();
    expect(p?.phase).toBe("analyze");
    expect(p?.current).toBe(1);
  });

  it("cache fingerprint includes provider and model", () => {
    process.env.SIGNAL_LLM_PROVIDER = "ollama";
    process.env.OLLAMA_MODEL = "qwen3:4b";
    const a = buildCacheFingerprint({
      promptVersion: "v1",
      operation: "op",
      system: "s",
      user: "u",
    });
    process.env.OLLAMA_MODEL = "other:7b";
    const b = buildCacheFingerprint({
      promptVersion: "v1",
      operation: "op",
      system: "s",
      user: "u",
    });
    expect(a).not.toBe(b);
    clearPersistentCacheForTests();
  });
});
