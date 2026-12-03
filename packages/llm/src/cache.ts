import fs from "node:fs";
import path from "node:path";
import { contentHash } from "@signal/domain";
import { getLlmConfig, LLM_CACHE_SCHEMA_VERSION } from "./config.js";
import { signalDataDir } from "./paths.js";

export interface PersistentCacheEntry {
  content: string;
  provider: string;
  model: string;
  promptVersion: string;
  cacheSchemaVersion: string;
  createdAt: string;
  fingerprint: string;
  validated: true;
}

function cacheDir(): string {
  if (process.env.SIGNAL_LLM_CACHE_DIR) return process.env.SIGNAL_LLM_CACHE_DIR;
  return path.join(signalDataDir(), "llm-cache");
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
    LLM_CACHE_SCHEMA_VERSION,
    cfg.provider,
    cfg.provider === "ollama" ? cfg.ollamaModel : cfg.openaiModel,
    cfg.provider === "openai" ? cfg.openaiReasoningEffort : "",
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
    const raw = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<PersistentCacheEntry>;
    if (!raw?.content || raw.fingerprint !== fingerprint) return null;
    // Reject legacy / unvalidated entries so invalid cached JSON cannot poison retries.
    if (
      raw.validated !== true ||
      raw.cacheSchemaVersion !== LLM_CACHE_SCHEMA_VERSION
    ) {
      deletePersistentCache(fingerprint);
      return null;
    }
    return raw as PersistentCacheEntry;
  } catch {
    return null;
  }
}

export function writePersistentCache(entry: PersistentCacheEntry): void {
  if (entry.validated !== true) {
    throw new Error("Refusing to cache unvalidated LLM content");
  }
  if (entry.cacheSchemaVersion !== LLM_CACHE_SCHEMA_VERSION) {
    throw new Error("Refusing to cache with mismatched cache schema version");
  }
  const dir = cacheDir();
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${entry.fingerprint}.json`);
  fs.writeFileSync(file, JSON.stringify(entry, null, 2));
}

export function deletePersistentCache(fingerprint: string): void {
  try {
    const file = path.join(cacheDir(), `${fingerprint}.json`);
    if (fs.existsSync(file)) fs.unlinkSync(file);
  } catch {
    // ignore
  }
}

export function clearPersistentCacheForTests(): void {
  const dir = cacheDir();
  if (!fs.existsSync(dir)) return;
  for (const name of fs.readdirSync(dir)) {
    if (name.endsWith(".json")) fs.unlinkSync(path.join(dir, name));
  }
}
