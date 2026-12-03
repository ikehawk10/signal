import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Cross-process exclusive lock via O_EXCL lockfiles.
 * Used by DrizzleCostLedgerStore so reserve/settle cannot race across workers
 * that share the same SIGNAL_DATA_DIR (PGlite is single-writer; this still
 * serializes budget gates before overlapping reopen/refresh windows).
 *
 * Ownership is token-based: only the holder whose token still matches may
 * unlink. Heartbeats refresh while held so an active long critical section
 * is never mistaken for a stale lock.
 */

export type CrossProcessLockRecord = {
  token: string;
  pid: number;
  heartbeatAt: number;
};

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

export function readLockRecord(lockPath: string): CrossProcessLockRecord | null {
  try {
    const raw = JSON.parse(fs.readFileSync(lockPath, "utf8")) as Partial<CrossProcessLockRecord>;
    if (typeof raw.token !== "string" || !raw.token) return null;
    if (typeof raw.heartbeatAt !== "number" || !Number.isFinite(raw.heartbeatAt)) {
      return null;
    }
    return {
      token: raw.token,
      pid: typeof raw.pid === "number" ? raw.pid : 0,
      heartbeatAt: raw.heartbeatAt,
    };
  } catch {
    return null;
  }
}

export function writeLockRecord(
  lockPath: string,
  record: CrossProcessLockRecord,
): void {
  const tmp = `${lockPath}.${record.token}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(record)}\n`);
  fs.renameSync(tmp, lockPath);
}

/** Unlink only when the on-disk token still matches the caller. */
export function releaseLockIfOwner(lockPath: string, token: string): boolean {
  const current = readLockRecord(lockPath);
  if (!current || current.token !== token) return false;
  try {
    fs.unlinkSync(lockPath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Reclaim only when the recorded heartbeat is older than staleMs and the
 * token is unchanged (avoid deleting a lock that just rotated).
 */
export function tryReclaimStaleLock(
  lockPath: string,
  staleMs: number,
  now = Date.now(),
): boolean {
  const current = readLockRecord(lockPath);
  if (!current) {
    try {
      fs.unlinkSync(lockPath);
      return true;
    } catch {
      return false;
    }
  }
  if (now - current.heartbeatAt <= staleMs) return false;
  // Re-read to reduce racing a live heartbeat refresh.
  const again = readLockRecord(lockPath);
  if (!again || again.token !== current.token) return false;
  if (now - again.heartbeatAt <= staleMs) return false;
  return releaseLockIfOwner(lockPath, again.token);
}

export async function withCrossProcessLock<T>(
  lockPath: string,
  fn: () => Promise<T>,
  opts?: { staleMs?: number; timeoutMs?: number; heartbeatMs?: number },
): Promise<T> {
  const staleMs = opts?.staleMs ?? 120_000;
  const timeoutMs = opts?.timeoutMs ?? 15_000;
  const heartbeatMs =
    opts?.heartbeatMs ?? Math.max(1_000, Math.floor(staleMs / 4));
  const started = Date.now();
  const token = `${process.pid}-${crypto.randomBytes(8).toString("hex")}`;

  while (true) {
    try {
      const fd = fs.openSync(lockPath, "wx");
      fs.closeSync(fd);
      let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
      try {
        writeLockRecord(lockPath, {
          token,
          pid: process.pid,
          heartbeatAt: Date.now(),
        });
        heartbeatTimer = setInterval(() => {
          const cur = readLockRecord(lockPath);
          if (!cur || cur.token !== token) return;
          try {
            writeLockRecord(lockPath, {
              token,
              pid: process.pid,
              heartbeatAt: Date.now(),
            });
          } catch {
            /* ignore heartbeat races */
          }
        }, heartbeatMs);
        heartbeatTimer.unref?.();
        return await fn();
      } finally {
        if (heartbeatTimer) clearInterval(heartbeatTimer);
        releaseLockIfOwner(lockPath, token);
      }
    } catch (err) {
      const code =
        err && typeof err === "object" && "code" in err
          ? String((err as { code?: unknown }).code)
          : "";
      if (code !== "EEXIST") throw err;

      tryReclaimStaleLock(lockPath, staleMs);

      if (Date.now() - started > timeoutMs) {
        throw new Error(
          `Timed out waiting for cross-process lock at ${lockPath}`,
        );
      }
      await new Promise((r) => setTimeout(r, 20 + Math.random() * 40));
    }
  }
}
