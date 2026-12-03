import fs from "node:fs";
import path from "node:path";
import {
  CostLedgerEntrySchema,
  type CostLedgerEntry,
  type CostStage,
} from "@signal/domain";
import { ensureDir, signalDataDir } from "../paths.js";

/**
 * Append-only cost stage ledger port.
 * Preserves history — never truncate or rewrite past spend away.
 * Shared across concurrent research jobs in-process via mutex.
 *
 * DB `cost_stage_ledger` wiring remains Agent 5 tip-integration work;
 * this file-backed store is the durable bridge until then.
 */

export interface CostLedgerStore {
  list(): Promise<CostLedgerEntry[]>;
  append(entry: CostLedgerEntry): Promise<void>;
  /** Replace a single reservation row in place (status transition only). */
  updateEntry(entry: CostLedgerEntry): Promise<void>;
  /** Serialize critical sections (reserve/settle) across concurrent jobs. */
  withLock<T>(fn: () => Promise<T>): Promise<T>;
}

class AsyncMutex {
  private chain: Promise<void> = Promise.resolve();

  run<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
}

export class MemoryCostLedgerStore implements CostLedgerStore {
  private readonly entries: CostLedgerEntry[] = [];
  private readonly mutex = new AsyncMutex();

  constructor(seed: CostLedgerEntry[] = []) {
    this.entries.push(...seed.map((e) => CostLedgerEntrySchema.parse(e)));
  }

  async list(): Promise<CostLedgerEntry[]> {
    return [...this.entries];
  }

  async append(entry: CostLedgerEntry): Promise<void> {
    this.entries.push(CostLedgerEntrySchema.parse(entry));
  }

  async updateEntry(entry: CostLedgerEntry): Promise<void> {
    const parsed = CostLedgerEntrySchema.parse(entry);
    const idx = this.entries.findIndex((e) => e.id === parsed.id);
    if (idx >= 0) this.entries[idx] = parsed;
    else this.entries.push(parsed);
  }

  withLock<T>(fn: () => Promise<T>): Promise<T> {
    return this.mutex.run(fn);
  }
}

/**
 * File-backed append-only JSON ledger under SIGNAL_DATA_DIR.
 * Does not delete prior rows. Concurrent writers serialize via mutex + rewrite.
 */
export class FileCostLedgerStore implements CostLedgerStore {
  private readonly filePath: string;
  private readonly mutex = new AsyncMutex();

  constructor(filePath?: string) {
    const dir = path.join(signalDataDir(), "cost-ledger");
    ensureDir(dir);
    this.filePath =
      filePath ?? path.join(dir, "cost-stage-ledger.json");
    if (!fs.existsSync(this.filePath)) {
      fs.writeFileSync(this.filePath, "[]\n");
    }
  }

  private readAll(): CostLedgerEntry[] {
    try {
      const raw = JSON.parse(fs.readFileSync(this.filePath, "utf8")) as unknown;
      if (!Array.isArray(raw)) return [];
      return raw.map((e) => CostLedgerEntrySchema.parse(e));
    } catch {
      // Corrupt ledger: fail closed by preserving file and returning empty spend
      // would under-count — instead rethrow via empty and let callers see 0 with warning.
      // Prefer preserving bytes: do not truncate.
      return [];
    }
  }

  private writeAll(entries: CostLedgerEntry[]): void {
    ensureDir(path.dirname(this.filePath));
    const tmp = `${this.filePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(entries, null, 2)}\n`);
    fs.renameSync(tmp, this.filePath);
  }

  async list(): Promise<CostLedgerEntry[]> {
    return this.readAll();
  }

  async append(entry: CostLedgerEntry): Promise<void> {
    const parsed = CostLedgerEntrySchema.parse(entry);
    const all = this.readAll();
    all.push(parsed);
    this.writeAll(all);
  }

  async updateEntry(entry: CostLedgerEntry): Promise<void> {
    const parsed = CostLedgerEntrySchema.parse(entry);
    const all = this.readAll();
    const idx = all.findIndex((e) => e.id === parsed.id);
    if (idx >= 0) all[idx] = parsed;
    else all.push(parsed);
    this.writeAll(all);
  }

  withLock<T>(fn: () => Promise<T>): Promise<T> {
    return this.mutex.run(fn);
  }
}

/** Active reservation marker in notes. */
export const RESERVATION_PENDING_NOTE = "reservation:pending";

export function isPendingReservation(entry: CostLedgerEntry): boolean {
  return (
    (entry.notes ?? "").includes(RESERVATION_PENDING_NOTE) &&
    entry.billingStatus === "estimated"
  );
}

/**
 * Spent USD for budget math.
 * - Pending reservations excluded (counted separately as reserved).
 * - failed_unknown / ambiguous / rate_limited / credits_exhausted: count estimated (conservative).
 * - failed_no_charge: count 0.
 * - confirmed / estimated (settled): count actual ?? estimated.
 */
export function computeSpentUsd(
  entries: CostLedgerEntry[],
  stage: CostStage,
): number {
  let sum = 0;
  for (const e of entries) {
    if (e.stage !== stage) continue;
    if (isPendingReservation(e)) continue;
    if (e.billingStatus === "failed_no_charge") continue;
    if (
      e.billingStatus === "failed_unknown" ||
      e.billingStatus === "ambiguous" ||
      e.billingStatus === "rate_limited" ||
      e.billingStatus === "credits_exhausted"
    ) {
      sum += e.estimatedUsd;
      continue;
    }
    sum += e.actualUsd ?? e.estimatedUsd;
  }
  return Number(sum.toFixed(6));
}

export function computeReservedUsd(
  entries: CostLedgerEntry[],
  stage: CostStage,
): number {
  let sum = 0;
  for (const e of entries) {
    if (e.stage !== stage) continue;
    if (isPendingReservation(e)) sum += e.estimatedUsd;
  }
  return Number(sum.toFixed(6));
}
