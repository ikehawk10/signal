import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { FileCostLedgerStore, MemoryCostLedgerStore } from "./ledger.js";
import { ResearchBudgetTracker } from "./budgets.js";
import { BudgetEnvelopeSchema, DEFAULT_BUDGET_ENVELOPE } from "@signal/domain";

describe("FileCostLedgerStore fail-closed", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const d of dirs.splice(0)) {
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  function tmpLedger(contents: string): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "signal-ledger-"));
    dirs.push(dir);
    const file = path.join(dir, "cost-stage-ledger.json");
    fs.writeFileSync(file, contents);
    return file;
  }

  it("throws on malformed JSON and does not truncate the file", async () => {
    const file = tmpLedger("{not-json");
    const before = fs.readFileSync(file, "utf8");
    const store = new FileCostLedgerStore(file);
    await expect(store.list()).rejects.toThrow(/fail-closed|malformed JSON/i);
    expect(fs.readFileSync(file, "utf8")).toBe(before);
  });

  it("throws on non-array root without wiping history bytes", async () => {
    const file = tmpLedger('{"spent": 9.99}\n');
    const before = fs.readFileSync(file, "utf8");
    const store = new FileCostLedgerStore(file);
    await expect(store.list()).rejects.toThrow(/fail-closed|array/i);
    expect(fs.readFileSync(file, "utf8")).toBe(before);
  });

  it("throws on malformed entry shapes (fail-closed)", async () => {
    const file = tmpLedger(
      JSON.stringify([
        {
          id: "ok",
          stage: "search",
          provider: "tavily",
          estimatedUsd: 0.1,
          createdAt: new Date().toISOString(),
          units: 1,
          unitKind: "usd_direct",
          billingStatus: "confirmed",
        },
        { id: "bad", stage: "search" },
      ]),
    );
    const store = new FileCostLedgerStore(file);
    await expect(store.list()).rejects.toThrow(/fail-closed|malformed/i);
  });

  it("refuses budget reserve when ledger is corrupt (does not under-count)", async () => {
    const file = tmpLedger("CORRUPT");
    const store = new FileCostLedgerStore(file);
    const tracker = new ResearchBudgetTracker(
      BudgetEnvelopeSchema.parse({
        ...DEFAULT_BUDGET_ENVELOPE,
        searchEnabled: true,
        searchLimitUsd: 1,
      }),
      store,
    );
    await expect(
      tracker.reserve({
        stage: "search",
        estimatedUsd: 0.2,
        provider: "tavily",
      }),
    ).rejects.toThrow(/fail-closed/i);
  });
});

describe("MemoryCostLedgerStore shared history", () => {
  it("counts prior confirmed spend so a new job cannot ignore shared envelope", async () => {
    const store = new MemoryCostLedgerStore([
      {
        id: "prior",
        stage: "search",
        provider: "tavily",
        estimatedUsd: 0.8,
        actualUsd: 0.8,
        billingStatus: "confirmed",
        createdAt: new Date().toISOString(),
        units: 1,
        unitKind: "usd_direct",
      },
    ]);
    const tracker = new ResearchBudgetTracker(
      BudgetEnvelopeSchema.parse({
        ...DEFAULT_BUDGET_ENVELOPE,
        searchEnabled: true,
        searchLimitUsd: 1,
      }),
      store,
    );
    const gate = await tracker.reserve({
      stage: "search",
      estimatedUsd: 0.5,
      provider: "tavily",
      jobKey: "job_b",
    });
    expect(gate.ok).toBe(false);
  });
});
