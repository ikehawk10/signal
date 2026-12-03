import fs from "node:fs";
import path from "node:path";
import { signalDataDir, ensureDir } from "./paths.js";

/**
 * Persistent cumulative spend for the commercial experiment.
 * Survives process restarts so SIGNAL_LLM_SPENDING_LIMIT_USD is enforceable
 * within a single local process lineage.
 *
 * NOT a multi-process hard cap: concurrent workers sharing this JSON file can
 * race. Treat it as a soft single-user ledger, not distributed accounting.
 */

export interface UsageStoreSnapshot {
  spentUsd: number;
  reservedUsd: number;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  calls: number;
  validationFailures: number;
  cacheSavingsUsd: number;
  updatedAt: string;
}

export type UsageStoreReadResult =
  | { ok: true; snapshot: UsageStoreSnapshot; path: string }
  | { ok: false; error: string; path: string; failClosed: true };

const EMPTY: UsageStoreSnapshot = {
  spentUsd: 0,
  reservedUsd: 0,
  inputTokens: 0,
  cachedInputTokens: 0,
  outputTokens: 0,
  reasoningTokens: 0,
  calls: 0,
  validationFailures: 0,
  cacheSavingsUsd: 0,
  updatedAt: new Date(0).toISOString(),
};

function storePath(): string {
  if (process.env.SIGNAL_LLM_USAGE_PATH) return process.env.SIGNAL_LLM_USAGE_PATH;
  return path.join(signalDataDir(), "llm-usage.json");
}

function nonNegNumber(value: unknown, field: string): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) {
    throw new Error(`Invalid ${field}: ${String(value)}`);
  }
  return n;
}

/**
 * Read the persistent usage ledger.
 * - Missing file → empty snapshot (first run).
 * - Corrupt / unreadable file → failClosed (caller must refuse paid spend).
 */
export function readUsageStore(): UsageStoreReadResult {
  const file = storePath();
  if (!fs.existsSync(file)) {
    return { ok: true, snapshot: { ...EMPTY }, path: file };
  }
  try {
    const text = fs.readFileSync(file, "utf8");
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch (err) {
      return {
        ok: false,
        path: file,
        failClosed: true,
        error: `Usage ledger JSON parse failed: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return {
        ok: false,
        path: file,
        failClosed: true,
        error: "Usage ledger root must be a JSON object",
      };
    }
    const obj = raw as Record<string, unknown>;
    const snapshot: UsageStoreSnapshot = {
      spentUsd: nonNegNumber(obj.spentUsd ?? 0, "spentUsd"),
      reservedUsd: nonNegNumber(obj.reservedUsd ?? 0, "reservedUsd"),
      inputTokens: nonNegNumber(obj.inputTokens ?? 0, "inputTokens"),
      cachedInputTokens: nonNegNumber(
        obj.cachedInputTokens ?? 0,
        "cachedInputTokens",
      ),
      outputTokens: nonNegNumber(obj.outputTokens ?? 0, "outputTokens"),
      reasoningTokens: nonNegNumber(obj.reasoningTokens ?? 0, "reasoningTokens"),
      calls: nonNegNumber(obj.calls ?? 0, "calls"),
      validationFailures: nonNegNumber(
        obj.validationFailures ?? 0,
        "validationFailures",
      ),
      cacheSavingsUsd: nonNegNumber(obj.cacheSavingsUsd ?? 0, "cacheSavingsUsd"),
      updatedAt:
        typeof obj.updatedAt === "string" ? obj.updatedAt : EMPTY.updatedAt,
    };
    return { ok: true, snapshot, path: file };
  } catch (err) {
    return {
      ok: false,
      path: file,
      failClosed: true,
      error: `Usage ledger unreadable: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export function writeUsageStore(snapshot: UsageStoreSnapshot): void {
  const file = storePath();
  ensureDir(path.dirname(file));
  const next: UsageStoreSnapshot = {
    ...snapshot,
    updatedAt: new Date().toISOString(),
  };
  // Atomic-ish replace within one process; still not a multi-process hard cap.
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2));
  fs.renameSync(tmp, file);
}

export function isTestEnvironment(): boolean {
  return process.env.VITEST === "true" || process.env.NODE_ENV === "test";
}

/** Test-only. Throws outside Vitest / NODE_ENV=test. */
export function clearUsageStoreForTests(): void {
  if (!isTestEnvironment()) {
    throw new Error(
      "clearUsageStoreForTests is test-only and must not run from production CLIs",
    );
  }
  try {
    const file = storePath();
    if (fs.existsSync(file)) fs.unlinkSync(file);
  } catch {
    // ignore
  }
}

export function emptyUsageSnapshot(): UsageStoreSnapshot {
  return { ...EMPTY };
}
