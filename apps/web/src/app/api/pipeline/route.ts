import { spawn } from "node:child_process";
import path from "node:path";
import { NextResponse } from "next/server";
import { closeDb } from "@signal/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function repoRoot() {
  return path.resolve(process.cwd(), "../..");
}

export async function POST() {
  const root = repoRoot();
  const fixtureOnly = process.env.SIGNAL_DATA_MODE !== "live";

  // PGlite data dirs are single-process: release before the worker opens them.
  await closeDb();

  const result = await new Promise<{ ok: boolean; log: string }>((resolve) => {
    const child = spawn(
      "pnpm",
      [
        "--filter",
        "@signal/worker",
        "pipeline",
        ...(fixtureOnly ? ["--", "--fixture"] : []),
      ],
      {
        cwd: root,
        env: {
          ...process.env,
          SIGNAL_DATA_DIR:
            process.env.SIGNAL_DATA_DIR ?? path.join(root, ".data", "signal"),
        },
        shell: true,
      },
    );
    let log = "";
    child.stdout.on("data", (d) => {
      log += String(d);
    });
    child.stderr.on("data", (d) => {
      log += String(d);
    });
    child.on("close", (code) => {
      resolve({ ok: code === 0, log });
    });
    child.on("error", (err) => {
      resolve({ ok: false, log: String(err) });
    });
  });

  if (!result.ok) {
    return NextResponse.json(
      { ok: false, error: "Pipeline failed", log: result.log.slice(-4000) },
      { status: 500 },
    );
  }
  return NextResponse.json({ ok: true, log: result.log.slice(-2000) });
}
