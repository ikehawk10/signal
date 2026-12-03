import fs from "node:fs";
import path from "node:path";
import { signalRepoRoot } from "./paths.js";

/**
 * Load root `.env` / `.env.local` into process.env without overriding
 * already-set variables (CLI flags / shell win). Safe no-op if missing.
 */
export function loadRootEnv(options?: { root?: string }): void {
  const root = options?.root ?? signalRepoRoot();
  for (const name of [".env", ".env.local"]) {
    const file = path.join(root, name);
    if (!fs.existsSync(file)) continue;
    applyEnvFile(fs.readFileSync(file, "utf8"));
  }
}

function applyEnvFile(raw: string): void {
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    if (process.env[key] !== undefined) continue;
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}
