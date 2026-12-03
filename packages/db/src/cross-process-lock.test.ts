import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  costLedgerLockPath,
  readLockRecord,
  releaseLockIfOwner,
  tryAcquireLock,
  tryReclaimStaleLock,
  withCrossProcessLock,
  writeLockRecord,
} from "./cross-process-lock.js";

const tmpDirs: string[] = [];
const here = path.dirname(fileURLToPath(import.meta.url));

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

function assertExclusiveLog(log: string): void {
  const lines = log
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  let depth = 0;
  for (const line of lines) {
    if (line.startsWith("enter:")) {
      expect(depth).toBe(0);
      depth += 1;
    } else if (line.startsWith("exit:")) {
      expect(depth).toBe(1);
      depth -= 1;
    } else {
      throw new Error(`unexpected log line: ${line}`);
    }
  }
  expect(depth).toBe(0);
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

  it("tryAcquireLock never leaves an empty lockfile that peers can steal", () => {
    const lockPath = tmpLockPath();
    expect(
      tryAcquireLock(lockPath, {
        token: "owner-1",
        pid: 1,
        heartbeatAt: Date.now(),
      }),
    ).toBe(true);
    const rec = readLockRecord(lockPath);
    expect(rec?.token).toBe("owner-1");
    expect(
      tryAcquireLock(lockPath, {
        token: "owner-2",
        pid: 2,
        heartbeatAt: Date.now(),
      }),
    ).toBe(false);
    expect(readLockRecord(lockPath)?.token).toBe("owner-1");
  });

  it("does not reclaim a young empty/malformed lockfile as stale", () => {
    const lockPath = tmpLockPath();
    // Simulate the old race: empty file exists briefly during create.
    fs.writeFileSync(lockPath, "");
    expect(readLockRecord(lockPath)).toBeNull();
    expect(tryReclaimStaleLock(lockPath, 30_000, Date.now(), { malformedGraceMs: 5_000 })).toBe(
      false,
    );
    expect(fs.existsSync(lockPath)).toBe(true);

    // Abandoned empty lock past grace may be cleared.
    const past = new Date(Date.now() - 10_000);
    fs.utimesSync(lockPath, past, past);
    expect(
      tryReclaimStaleLock(lockPath, 30_000, Date.now(), { malformedGraceMs: 5_000 }),
    ).toBe(true);
    expect(fs.existsSync(lockPath)).toBe(false);
  });

  it("reclaims only when heartbeat is stale, and finishing first holder cannot drop second", async () => {
    const lockPath = tmpLockPath();
    const order: string[] = [];

    const first = withCrossProcessLock(
      lockPath,
      async () => {
        order.push("first-enter");
        await new Promise((r) => setTimeout(r, 80));
        order.push("first-exit");
        return "first";
      },
      { staleMs: 30, heartbeatMs: 10, timeoutMs: 5_000 },
    );

    await new Promise((r) => setTimeout(r, 15));

    const stolen = tryReclaimStaleLock(lockPath, 30);
    expect(stolen).toBe(false);

    const second = withCrossProcessLock(
      lockPath,
      async () => {
        order.push("second-enter");
        const rec = readLockRecord(lockPath);
        expect(rec).not.toBeNull();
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

  it("child processes mutually exclude on the same lockfile", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "signal-lock-proc-"));
    tmpDirs.push(dir);
    const lockPath = costLedgerLockPath(dir);
    const counterPath = path.join(dir, "counter.txt");
    const logPath = path.join(dir, "critical.log");
    fs.writeFileSync(counterPath, "0\n");
    fs.writeFileSync(logPath, "");

    const worker = path.join(here, "cross-process-lock.worker.ts");
    const tsxBin = path.resolve(here, "../node_modules/.bin/tsx");
    const workers = 4;
    const children = Array.from({ length: workers }, () =>
      spawn(tsxBin, [worker, lockPath, counterPath, logPath], {
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env },
      }),
    );

    const results = await Promise.all(
      children.map(
        (child) =>
          new Promise<{ code: number | null; stderr: string }>((resolve) => {
            let stderr = "";
            child.stderr?.on("data", (buf: Buffer) => {
              stderr += buf.toString("utf8");
            });
            child.on("close", (code) => resolve({ code, stderr }));
          }),
      ),
    );

    for (const r of results) {
      expect(r.code, r.stderr).toBe(0);
    }
    expect(Number(fs.readFileSync(counterPath, "utf8").trim())).toBe(workers);
    assertExclusiveLog(fs.readFileSync(logPath, "utf8"));
  }, 30_000);
});
