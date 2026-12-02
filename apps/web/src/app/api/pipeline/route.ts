import { spawn } from "node:child_process";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { closeDb } from "@signal/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function repoRoot() {
  return path.resolve(process.cwd(), "../..");
}

/**
 * Local-only pipeline trigger. Hard-refuses production / public deploy shapes.
 * Allowed when:
 * - NODE_ENV is development (default for `next dev`), or
 * - request sends header `x-signal-pipeline-token` matching SIGNAL_PIPELINE_TOKEN.
 */
function authorizePipeline(req: NextRequest): NextResponse | null {
  const token = process.env.SIGNAL_PIPELINE_TOKEN?.trim();
  const provided =
    req.headers.get("x-signal-pipeline-token") ??
    req.nextUrl.searchParams.get("token") ??
    "";

  if (token) {
    if (provided && provided === token) return null;
    return NextResponse.json(
      {
        ok: false,
        error:
          "Unauthorized. Set header x-signal-pipeline-token to SIGNAL_PIPELINE_TOKEN.",
      },
      { status: 401 },
    );
  }

  if (process.env.NODE_ENV === "production") {
    return NextResponse.json(
      {
        ok: false,
        error:
          "Pipeline API disabled in production without SIGNAL_PIPELINE_TOKEN. Do not publicly deploy this endpoint ungated.",
      },
      { status: 403 },
    );
  }

  // development / test without token: localhost single-user path
  return null;
}

export async function POST(req: NextRequest) {
  const denied = authorizePipeline(req);
  if (denied) return denied;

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
