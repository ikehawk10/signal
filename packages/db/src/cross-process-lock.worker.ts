/**
 * Child-process worker for cross-process lock mutual-exclusion tests.
 * Usage: tsx cross-process-lock.worker.ts <lockPath> <counterPath> <logPath>
 */
import fs from "node:fs";
import { withCrossProcessLock } from "./cross-process-lock.js";

const lockPath = process.argv[2];
const counterPath = process.argv[3];
const logPath = process.argv[4];

if (!lockPath || !counterPath || !logPath) {
  console.error("usage: worker <lockPath> <counterPath> <logPath>");
  process.exit(2);
}

await withCrossProcessLock(
  lockPath,
  async () => {
    fs.appendFileSync(logPath, `enter:${process.pid}\n`);
    const raw = fs.existsSync(counterPath)
      ? fs.readFileSync(counterPath, "utf8").trim()
      : "0";
    const n = Number(raw);
    if (!Number.isFinite(n)) {
      throw new Error(`invalid counter: ${raw}`);
    }
    // Hold the critical section long enough that overlapping workers would
    // interleave without a real cross-process lock.
    await new Promise((r) => setTimeout(r, 75));
    fs.writeFileSync(counterPath, `${n + 1}\n`);
    fs.appendFileSync(logPath, `exit:${process.pid}\n`);
  },
  { staleMs: 5_000, heartbeatMs: 200, timeoutMs: 20_000 },
);
