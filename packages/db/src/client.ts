import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import * as schema from "./schema.js";

export type SignalDb = ReturnType<typeof drizzle<typeof schema>>;

let singleton: { db: SignalDb; client: PGlite; openedAt: number } | null = null;

function repoRoot(): string {
  // packages/db/src -> repo root
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, "../../..");
}

function dataDir(): string {
  if (process.env.SIGNAL_DATA_DIR) return process.env.SIGNAL_DATA_DIR;
  return path.join(repoRoot(), ".data", "signal");
}

function refreshStampPath(): string {
  return path.join(dataDir(), ".refresh");
}

/** Worker calls this after writing so other processes reopen PGlite. */
export function touchDbRefresh(): void {
  const dir = dataDir();
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(refreshStampPath(), String(Date.now()));
}

function refreshStampMs(): number {
  try {
    return fs.statSync(refreshStampPath()).mtimeMs;
  } catch {
    return 0;
  }
}

export async function getDb(): Promise<SignalDb> {
  // PGlite data dirs are single-process; reopen when worker stamps a refresh.
  if (singleton && refreshStampMs() > singleton.openedAt) {
    await closeDb();
  }
  if (singleton) return singleton.db;

  if (process.env.DATABASE_URL?.startsWith("postgres")) {
    console.warn(
      "[signal/db] DATABASE_URL set, but Phase 1 runtime uses embedded PGlite. Schema is Postgres-compatible for future cutover.",
    );
  }

  const dir = dataDir();
  fs.mkdirSync(dir, { recursive: true });
  const openedAt = Date.now();
  const client = new PGlite(dir);
  await client.waitReady;
  const db = drizzle(client, { schema });
  singleton = { db, client, openedAt };
  return db;
}

export async function getPGlite(): Promise<PGlite> {
  await getDb();
  return singleton!.client;
}

export async function closeDb(): Promise<void> {
  if (singleton) {
    await singleton.client.close();
    singleton = null;
  }
}

export { schema };
