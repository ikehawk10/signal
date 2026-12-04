import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveProvider, getLlmConfig } from "./config.js";
import {
  beginRunMetrics,
  completeJson,
  getRemainingBudgetUsd,
  getRunLedgerDelta,
  getUsageStoreHealth,
  getUsageTotals,
  rehydrateUsageFromDiskForTests,
  resetCostLedgerForTests,
  summarizeRunLedger,
} from "./provider.js";
import { readUsageStore } from "./usage-store.js";

describe("commercial inference safety", () => {
  const prev = { ...process.env };
  let tmp: string;

  afterEach(() => {
    resetCostLedgerForTests();
    process.env = { ...prev };
    vi.unstubAllGlobals();
    if (tmp && fs.existsSync(tmp)) {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("requires SIGNAL_LLM_PROVIDER=openai explicitly (key alone is not enough)", () => {
    delete process.env.SIGNAL_LLM_PROVIDER;
    process.env.OPENAI_API_KEY = "sk-test";
    expect(resolveProvider()).toBe("heuristic");
    expect(getLlmConfig().openaiAuthorized).toBe(false);
  });

  it("authorizes openai only with explicit provider + key", () => {
    process.env.SIGNAL_LLM_PROVIDER = "openai";
    process.env.OPENAI_API_KEY = "sk-test";
    expect(resolveProvider()).toBe("openai");
    expect(getLlmConfig().openaiAuthorized).toBe(true);
  });

  it("refuses resetCostLedgerForTests outside the test environment", () => {
    const vitest = process.env.VITEST;
    const nodeEnv = process.env.NODE_ENV;
    delete process.env.VITEST;
    process.env.NODE_ENV = "production";
    expect(() => resetCostLedgerForTests()).toThrow(/test-only/i);
    if (vitest === undefined) delete process.env.VITEST;
    else process.env.VITEST = vitest;
    if (nodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = nodeEnv;
  });

  it("compare CLI source never calls resetCostLedgerForTests", () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const src = fs.readFileSync(path.join(here, "cli-compare.ts"), "utf8");
    expect(src).not.toMatch(/resetCostLedgerForTests/);
    expect(src).toMatch(/beginRunMetrics/);
    expect(src).toMatch(/getRunLedgerDelta/);
  });

  it("pipeline scopes edition inference costs via beginRunMetrics", () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const src = fs.readFileSync(
      path.join(here, "../../../apps/worker/src/pipeline.ts"),
      "utf8",
    );
    expect(src).toMatch(/beginRunMetrics/);
    expect(src).toMatch(/getRunLedgerDelta/);
    expect(src).toMatch(/summarizeRunLedger/);
    expect(src).toMatch(/cumulativeSpendUsd/);
    expect(src).toMatch(/runtimeProvider/);
    expect(src).toMatch(/researchQueriesForTier/);
    expect(src).toMatch(/shouldIssuePaidResearch/);
    expect(src).toMatch(/accountEditionResearchSpend/);
    expect(src).toMatch(/search_cached_packet_cost/);
  });

  it("benchmark CLI source never calls resetCostLedgerForTests", () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const src = fs.readFileSync(path.join(here, "cli-benchmark.ts"), "utf8");
    expect(src).not.toMatch(/resetCostLedgerForTests/);
  });

  it("preserves cumulative spend across successive calls without reset", async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "signal-safety-"));
    process.env.SIGNAL_DATA_DIR = tmp;
    process.env.SIGNAL_LLM_USAGE_PATH = path.join(tmp, "usage.json");
    process.env.SIGNAL_LLM_CACHE_DIR = path.join(tmp, "cache");
    process.env.SIGNAL_LLM_PROVIDER = "openai";
    process.env.OPENAI_API_KEY = "sk-test";
    process.env.SIGNAL_LLM_SPENDING_LIMIT_USD = "10";
    resetCostLedgerForTests();

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            status: "completed",
            output_text: JSON.stringify({ x: "ok" }),
            usage: {
              input_tokens: 1_000,
              output_tokens: 500,
              total_tokens: 1_500,
              input_tokens_details: { cached_tokens: 0 },
              output_tokens_details: { reasoning_tokens: 100 },
            },
          }),
          { status: 200 },
        ),
      ),
    );

    const schema = {
      type: "object",
      additionalProperties: false,
      required: ["x"],
      properties: { x: { type: "string" } },
    };

    const first = await completeJson({
      system: "sys",
      user: "user-1",
      operation: "safety_first",
      formatSchema: schema,
    });
    expect(first.degraded).toBe(false);
    const afterFirst = getUsageTotals().spentUsd;
    expect(afterFirst).toBeGreaterThan(0);

    // Compare-harness style: checkpoint only — never reset persistent spend.
    const checkpoint = beginRunMetrics();
    const second = await completeJson({
      system: "sys",
      user: "user-2",
      operation: "safety_second",
      formatSchema: schema,
    });
    expect(second.degraded).toBe(false);
    const runDelta = summarizeRunLedger(getRunLedgerDelta(checkpoint));
    expect(runDelta.costUsd).toBeGreaterThan(0);

    const afterSecond = getUsageTotals().spentUsd;
    expect(afterSecond).toBeGreaterThan(afterFirst);
    expect(afterSecond).toBeCloseTo(afterFirst + runDelta.costUsd, 8);

    const disk = readUsageStore();
    expect(disk.ok).toBe(true);
    if (disk.ok) {
      expect(disk.snapshot.spentUsd).toBeCloseTo(afterSecond, 8);
    }

    // Simulate process restart: rehydrate from disk without wiping the file.
    rehydrateUsageFromDiskForTests();
    expect(getUsageTotals().spentUsd).toBeCloseTo(afterSecond, 8);
    expect(getRemainingBudgetUsd()).toBeCloseTo(10 - afterSecond, 8);
  });

  it("fails closed on corrupt usage ledger and refuses paid dispatch", async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "signal-safety-"));
    const usagePath = path.join(tmp, "usage.json");
    process.env.SIGNAL_DATA_DIR = tmp;
    process.env.SIGNAL_LLM_USAGE_PATH = usagePath;
    process.env.SIGNAL_LLM_CACHE_DIR = path.join(tmp, "cache");
    process.env.SIGNAL_LLM_PROVIDER = "openai";
    process.env.OPENAI_API_KEY = "sk-test";
    process.env.SIGNAL_LLM_SPENDING_LIMIT_USD = "10";
    resetCostLedgerForTests();

    // Seed a real spend, then corrupt the on-disk ledger and rehydrate.
    writeSeedSpend(usagePath, 3.25);
    rehydrateUsageFromDiskForTests();
    expect(getUsageTotals().spentUsd).toBeCloseTo(3.25, 8);

    fs.writeFileSync(usagePath, "{not-valid-json");
    rehydrateUsageFromDiskForTests();

    const health = getUsageStoreHealth();
    expect(health.ok).toBe(false);
    expect(health.error).toMatch(/parse|unreadable|ledger/i);
    expect(getRemainingBudgetUsd()).toBe(0);

    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const result = await completeJson({
      system: "sys",
      user: "user",
      operation: "blocked_corrupt",
      formatSchema: {
        type: "object",
        additionalProperties: false,
        required: ["x"],
        properties: { x: { type: "string" } },
      },
    });
    expect(result.content).toBeNull();
    expect(result.failureClass).toBe("spending_limit");
    expect(result.error).toMatch(/fail-closed/i);
    expect(fetchMock).not.toHaveBeenCalled();

    // Corrupt file must remain (not overwritten with zeros).
    expect(fs.readFileSync(usagePath, "utf8")).toBe("{not-valid-json");
  });

  it("fails closed when spentUsd field is non-numeric", () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "signal-safety-"));
    const usagePath = path.join(tmp, "usage.json");
    process.env.SIGNAL_LLM_USAGE_PATH = usagePath;
    resetCostLedgerForTests();
    fs.writeFileSync(
      usagePath,
      JSON.stringify({ spentUsd: "wipe-me", inputTokens: 1 }),
    );
    const direct = readUsageStore();
    expect(direct.ok).toBe(false);
    if (!direct.ok) expect(direct.failClosed).toBe(true);

    rehydrateUsageFromDiskForTests();
    expect(getUsageStoreHealth().ok).toBe(false);
    expect(getRemainingBudgetUsd()).toBe(0);
  });
});

function writeSeedSpend(usagePath: string, spentUsd: number): void {
  fs.mkdirSync(path.dirname(usagePath), { recursive: true });
  fs.writeFileSync(
    usagePath,
    JSON.stringify({
      spentUsd,
      reservedUsd: 0,
      inputTokens: 100,
      cachedInputTokens: 0,
      outputTokens: 50,
      reasoningTokens: 10,
      calls: 1,
      validationFailures: 0,
      cacheSavingsUsd: 0,
      updatedAt: new Date().toISOString(),
    }),
  );
}
