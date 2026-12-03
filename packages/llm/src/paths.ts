import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Match @signal/db: packages/llm/src → repo root. */
export function signalRepoRoot(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, "../../..");
}

/** Shared data directory for cache, progress, and PGlite (when SIGNAL_DATA_DIR unset). */
export function signalDataDir(): string {
  if (process.env.SIGNAL_DATA_DIR) return process.env.SIGNAL_DATA_DIR;
  return path.join(signalRepoRoot(), ".data", "signal");
}

export function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}
