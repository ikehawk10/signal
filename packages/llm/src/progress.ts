import fs from "node:fs";
import path from "node:path";

export interface PipelineProgress {
  status: "idle" | "running" | "ok" | "failed";
  phase: string;
  message: string;
  current?: number;
  total?: number;
  provider?: string;
  model?: string;
  startedAt?: string;
  updatedAt: string;
  lastError?: string;
  cacheHits?: number;
  validationFailures?: number;
  inferenceMs?: number;
}

function progressPath(): string {
  if (process.env.SIGNAL_PROGRESS_PATH) return process.env.SIGNAL_PROGRESS_PATH;
  const root = process.env.SIGNAL_DATA_DIR ?? path.join(process.cwd(), ".data", "signal");
  return path.join(root, "pipeline-progress.json");
}

export function writeProgress(partial: Partial<PipelineProgress> & { phase: string; message: string }): void {
  const file = progressPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let prev: PipelineProgress | null = null;
  try {
    if (fs.existsSync(file)) {
      prev = JSON.parse(fs.readFileSync(file, "utf8")) as PipelineProgress;
    }
  } catch {
    prev = null;
  }
  const next: PipelineProgress = {
    status: partial.status ?? prev?.status ?? "running",
    phase: partial.phase,
    message: partial.message,
    current: partial.current ?? prev?.current,
    total: partial.total ?? prev?.total,
    provider: partial.provider ?? prev?.provider,
    model: partial.model ?? prev?.model,
    startedAt: partial.startedAt ?? prev?.startedAt,
    updatedAt: new Date().toISOString(),
    lastError: partial.lastError,
    cacheHits: partial.cacheHits ?? prev?.cacheHits,
    validationFailures: partial.validationFailures ?? prev?.validationFailures,
    inferenceMs: partial.inferenceMs ?? prev?.inferenceMs,
  };
  fs.writeFileSync(file, JSON.stringify(next, null, 2));
}

export function readProgress(): PipelineProgress | null {
  try {
    const file = progressPath();
    if (!fs.existsSync(file)) return null;
    return JSON.parse(fs.readFileSync(file, "utf8")) as PipelineProgress;
  } catch {
    return null;
  }
}
