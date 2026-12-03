import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Cross-process exclusive lock via O_EXCL lockfiles.
 * Used by DrizzleCostLedgerStore so reserve/settle cannot race across workers
 * that share the same SIGNAL_DATA_DIR (PGlite is single-writer; this still
 * serializes budget gates before overlapping reopen/refresh windows).
 */

function defaultDataDir(): string {
  if (process.env.SIGNAL_DATA_DIR) return process.env.SIGNAL_DATA_DIR;
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, "../../../.data/signal");
}

export function costLedgerLockPath(dataDir?: string): string {
  const root = dataDir ?? defaultDataDir();
  const lockDir = path.join(root, "locks");
  fs.mkdirSync(lockDir, { recursive: true });
  return path.join(lockDir, "cost-stage-ledger.lock");
}

export async function withCrossProcessLock<T>(
  lockPath: string,
  fn: () => Promise<T>,
  opts?: { staleMs?: number; timeoutMs?: number },
): Promise<T> {
  const staleMs = opts?.staleMs ?? 30_000;
  const timeoutMs = opts?.timeoutMs ?? 15_000;
  const started = Date.now();

  while (true) {
    try {
      const fd = fs.openSync(lockPath, "wx");
      try {
        fs.writeSync(fd, `${process.pid}\n${Date.now()}\n`);
        return await fn();
      } finally {
        try {
          fs.closeSync(fd);
        } catch {
          /* ignore */
        }
        try {
          fs.unlinkSync(lockPath);
        } catch {
          /* ignore */
        }
      }
    } catch (err) {
      const code =
        err && typeof err === "object" && "code" in err
          ? String((err as { code?: unknown }).code)
          : "";
      if (code !== "EEXIST") throw err;

      try {
        const st = fs.statSync(lockPath);
        if (Date.now() - st.mtimeMs > staleMs) {
          fs.unlinkSync(lockPath);
          continue;
        }
      } catch {
        /* retry */
      }

      if (Date.now() - started > timeoutMs) {
        throw new Error(
          `Timed out waiting for cross-process lock at ${lockPath}`,
        );
      }
      await new Promise((r) => setTimeout(r, 20 + Math.random() * 40));
    }
  }
}
