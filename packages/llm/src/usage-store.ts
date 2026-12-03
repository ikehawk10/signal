import fs from "node:fs";
import path from "node:path";
import { signalDataDir, ensureDir } from "./paths.js";

/**
 * Persistent cumulative spend for the commercial experiment.
 * Survives process restarts so SIGNAL_LLM_SPENDING_LIMIT_USD is enforceable.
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

export function readUsageStore(): UsageStoreSnapshot {
  try {
    const file = storePath();
    if (!fs.existsSync(file)) return { ...EMPTY };
    const raw = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<UsageStoreSnapshot>;
    return {
      spentUsd: Number(raw.spentUsd) || 0,
      reservedUsd: Number(raw.reservedUsd) || 0,
      inputTokens: Number(raw.inputTokens) || 0,
      cachedInputTokens: Number(raw.cachedInputTokens) || 0,
      outputTokens: Number(raw.outputTokens) || 0,
      reasoningTokens: Number(raw.reasoningTokens) || 0,
      calls: Number(raw.calls) || 0,
      validationFailures: Number(raw.validationFailures) || 0,
      cacheSavingsUsd: Number(raw.cacheSavingsUsd) || 0,
      updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : EMPTY.updatedAt,
    };
  } catch {
    return { ...EMPTY };
  }
}

export function writeUsageStore(snapshot: UsageStoreSnapshot): void {
  const file = storePath();
  ensureDir(path.dirname(file));
  const next: UsageStoreSnapshot = {
    ...snapshot,
    updatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(file, JSON.stringify(next, null, 2));
}

export function clearUsageStoreForTests(): void {
  try {
    const file = storePath();
    if (fs.existsSync(file)) fs.unlinkSync(file);
  } catch {
    // ignore
  }
}
