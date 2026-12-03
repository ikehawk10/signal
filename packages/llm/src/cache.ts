import fs from "node:fs";
import path from "node:path";
import { contentHash } from "@signal/domain";
import { getLlmConfig } from "./config.js";

export interface PersistentCacheEntry {
  content: string;
  provider: string;
  model: string;
  promptVersion: string;
  createdAt: string;
  fingerprint: string;
}

function cacheDir(): string {
  if (process.env.SIGNAL_LLM_CACHE_DIR) return process.env.SIGNAL_LLM_CACHE_DIR;
  const root = process.env.SIGNAL_DATA_DIR ?? path.join(process.cwd(), ".data", "signal");
  return path.join(root, "llm-cache");
}

export function buildCacheFingerprint(parts: {
  promptVersion: string;
  operation: string;
  system: string;
  user: string;
  extra?: string[];
}): string {
  const cfg = getLlmConfig();
  return contentHash([
    cfg.provider,
    cfg.provider === "ollama" ? cfg.ollamaModel : cfg.openaiModel,
    String(cfg.ollamaNumCtx),
    String(cfg.ollamaNumPredict),
    parts.promptVersion,
    parts.operation,
    parts.system,
    parts.user,
    ...(parts.extra ?? []),
  ]);
}

export function readPersistentCache(
  fingerprint: string,
): PersistentCacheEntry | null {
  try {
    const file = path.join(cacheDir(), `${fingerprint}.json`);
    if (!fs.existsSync(file)) return null;
    const raw = JSON.parse(fs.readFileSync(file, "utf8")) as PersistentCacheEntry;
    if (!raw?.content || raw.fingerprint !== fingerprint) return null;
    return raw;
  } catch {
    return null;
  }
}

export function writePersistentCache(entry: PersistentCacheEntry): void {
  const dir = cacheDir();
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${entry.fingerprint}.json`);
  fs.writeFileSync(file, JSON.stringify(entry, null, 2));
}

export function clearPersistentCacheForTests(): void {
  const dir = cacheDir();
  if (!fs.existsSync(dir)) return;
  for (const name of fs.readdirSync(dir)) {
    if (name.endsWith(".json")) fs.unlinkSync(path.join(dir, name));
  }
}
