import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  costLedgerLockPath,
  readLockRecord,
  releaseLockIfOwner,
  tryReclaimStaleLock,
  withCrossProcessLock,
  writeLockRecord,
} from "./cross-process-lock.js";

const tmpDirs: string[] = [];

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
});

function tmpLockPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "signal-lock-"));
  tmpDirs.push(dir);
  return costLedgerLockPath(dir);
}

describe("cross-process lock ownership", () => {
  it("releaseLockIfOwner does not delete another holder's lock", () => {
    const lockPath = tmpLockPath();
    writeLockRecord(lockPath, {
      token: "holder-b",
      pid: 2,
      heartbeatAt: Date.now(),
    });
    expect(releaseLockIfOwner(lockPath, "holder-a")).toBe(false);
    expect(fs.existsSync(lockPath)).toBe(true);
    expect(readLockRecord(lockPath)?.token).toBe("holder-b");
  });

  it("does not reclaim an active lock whose heartbeat is still fresh", () => {
    const lockPath = tmpLockPath();
    writeLockRecord(lockPath, {
      token: "active",
      pid: 1,
      heartbeatAt: Date.now(),
    });
    // Age the file mtime far past staleMs — reclaim must use heartbeat, not mtime.
    const past = new Date(Date.now() - 60_000);
    fs.utimesSync(lockPath, past, past);
    expect(tryReclaimStaleLock(lockPath, 5_000)).toBe(false);
    expect(fs.existsSync(lockPath)).toBe(true);
  });

  it("reclaims only when heartbeat is stale, and finishing first holder cannot drop second", async () => {
    const lockPath = tmpLockPath();
    const order: string[] = [];

    const first = withCrossProcessLock(
      lockPath,
      async () => {
        order.push("first-enter");
        // Simulate a long critical section that outlives a short stale window
        // if heartbeats were absent; heartbeats keep ownership valid.
        await new Promise((r) => setTimeout(r, 80));
        order.push("first-exit");
        return "first";
      },
      { staleMs: 30, heartbeatMs: 10, timeoutMs: 5_000 },
    );

    await new Promise((r) => setTimeout(r, 15));

    // Attacker path: mtime looks old, but heartbeat is fresh → must not steal.
    const stolen = tryReclaimStaleLock(lockPath, 30);
    expect(stolen).toBe(false);

    const second = withCrossProcessLock(
      lockPath,
      async () => {
        order.push("second-enter");
        const rec = readLockRecord(lockPath);
        expect(rec).not.toBeNull();
        // Hold briefly; if first's finally blindly unlinked, we'd lose this lock.
        await new Promise((r) => setTimeout(r, 40));
        expect(readLockRecord(lockPath)?.token).toBe(rec!.token);
        order.push("second-exit");
        return "second";
      },
      { staleMs: 30, heartbeatMs: 10, timeoutMs: 5_000 },
    );

    const [a, b] = await Promise.all([first, second]);
    expect(a).toBe("first");
    expect(b).toBe("second");
    expect(order).toEqual([
      "first-enter",
      "first-exit",
      "second-enter",
      "second-exit",
    ]);
    expect(fs.existsSync(lockPath)).toBe(false);
  });

  it("reclaims a truly stale lock by heartbeat age", () => {
    const lockPath = tmpLockPath();
    writeLockRecord(lockPath, {
      token: "dead",
      pid: 9,
      heartbeatAt: Date.now() - 10_000,
    });
    expect(tryReclaimStaleLock(lockPath, 1_000)).toBe(true);
    expect(fs.existsSync(lockPath)).toBe(false);
  });
});
