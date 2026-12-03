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
 *
 * Acquire writes a complete lock record through the O_EXCL fd before closing —
 * never publishes an empty/malformed lockfile that another worker could steal.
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

function isEexist(err: unknown): boolean {
  return (
    !!err &&
    typeof err === "object" &&
    "code" in err &&
    String((err as { code?: unknown }).code) === "EEXIST"
  );
}

export function readLockRecord(lockPath: string): CrossProcessLockRecord | null {
  try {
    const raw = JSON.parse(
      fs.readFileSync(lockPath, "utf8"),
    ) as Partial<CrossProcessLockRecord>;
    if (typeof raw.token !== "string" || !raw.token) return null;
    if (
      typeof raw.heartbeatAt !== "number" ||
      !Number.isFinite(raw.heartbeatAt)
    ) {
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

/**
 * Atomically create the lockfile with a complete record (O_EXCL + write via fd).
 * Returns false if another holder already owns the path.
 */
export function tryAcquireLock(
  lockPath: string,
  record: CrossProcessLockRecord,
): boolean {
  let fd: number;
  try {
    fd = fs.openSync(lockPath, "wx");
  } catch (err) {
    if (isEexist(err)) return false;
    throw err;
  }
  try {
    fs.writeSync(fd, `${JSON.stringify(record)}\n`);
    try {
      fs.fsyncSync(fd);
    } catch {
      /* best-effort durability */
    }
    return true;
  } catch (err) {
    // We created the file but failed to publish a valid record — remove it so
    // peers do not observe a permanent empty/malformed lock.
    try {
      fs.unlinkSync(lockPath);
    } catch {
      /* ignore */
    }
    throw err;
  } finally {
    try {
      fs.closeSync(fd);
    } catch {
      /* ignore */
    }
  }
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
 *
 * Malformed/empty lockfiles are NOT immediately stolen — only after a grace
 * window based on mtime, so an in-flight create cannot be yanked mid-write.
 */
export function tryReclaimStaleLock(
  lockPath: string,
  staleMs: number,
  now = Date.now(),
  opts?: { malformedGraceMs?: number },
): boolean {
  const malformedGraceMs =
    opts?.malformedGraceMs ?? Math.min(Math.max(staleMs, 1), 5_000);
  const current = readLockRecord(lockPath);
  if (!current) {
    try {
      const st = fs.statSync(lockPath);
      // Young empty/malformed file → treat as create-in-progress, do not steal.
      if (now - st.mtimeMs <= malformedGraceMs) return false;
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
  const record: CrossProcessLockRecord = {
    token,
    pid: process.pid,
    heartbeatAt: Date.now(),
  };

  while (true) {
    if (tryAcquireLock(lockPath, record)) {
      let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
      try {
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
    }

    tryReclaimStaleLock(lockPath, staleMs);

    if (Date.now() - started > timeoutMs) {
      throw new Error(
        `Timed out waiting for cross-process lock at ${lockPath}`,
      );
    }
    await new Promise((r) => setTimeout(r, 20 + Math.random() * 40));
  }
}
