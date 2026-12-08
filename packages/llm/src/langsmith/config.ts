/**
 * LangSmith observability config for Signal.
 *
 * Tracing is DISABLED by default. Opt-in requires LANGSMITH_TRACING=true
 * plus LANGSMITH_API_KEY. Failures never interrupt Signal execution.
 */

export type LangSmithDeploymentEnv = "lab" | "development" | "production";

export type LangSmithRuntimeConfig = {
  /** Master switch — false unless explicitly opted in. */
  tracingEnabled: boolean;
  apiKeyPresent: boolean;
  /** Resolved project name (never logs the API key). */
  projectName: string;
  /** Base project from LANGSMITH_PROJECT or default "signal". */
  projectBase: string;
  deploymentEnv: LangSmithDeploymentEnv;
  endpoint: string;
  /** Bound HTTP timeout for LangSmith API calls (ms). */
  timeoutMs: number;
  /** Max serialized JSON chars for a single inputs/outputs payload. */
  maxPayloadChars: number;
  /** Whether source body text may be exported (still redacted). */
  allowSourceContentExport: boolean;
  /** Whether model prompts/completions may be exported (still redacted). */
  allowModelIoExport: boolean;
  /** Git commit SHA if available (env or injected). */
  gitCommit: string | undefined;
  /** Why tracing is inactive when tracingEnabled is false. */
  disabledReason?: string;
};

const DEFAULT_ENDPOINT = "https://api.smith.langchain.com";
const DEFAULT_TIMEOUT_MS = 2_500;
const DEFAULT_MAX_PAYLOAD_CHARS = 24_000;

function truthyEnv(raw: string | undefined): boolean {
  const v = (raw ?? "").trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes" || v === "on";
}

export function resolveLangSmithDeploymentEnv(
  raw?: string,
): LangSmithDeploymentEnv {
  const v = (raw ?? process.env.SIGNAL_ENV ?? process.env.NODE_ENV ?? "lab")
    .trim()
    .toLowerCase();
  if (v === "production" || v === "prod") return "production";
  if (v === "development" || v === "dev" || v === "test") return "development";
  return "lab";
}

/**
 * Derive environment-separated project names so Lab traces never mix with prod.
 * Explicit LANGSMITH_PROJECT wins as the base; env suffix is appended unless
 * the base already ends with the env segment.
 */
export function deriveLangSmithProjectName(input?: {
  base?: string;
  deploymentEnv?: LangSmithDeploymentEnv;
}): string {
  const deploymentEnv = input?.deploymentEnv ?? resolveLangSmithDeploymentEnv();
  const base = (
    input?.base ??
    process.env.LANGSMITH_PROJECT ??
    "signal"
  ).trim() || "signal";
  const suffix = `-${deploymentEnv}`;
  if (base.endsWith(suffix) || base.endsWith(`_${deploymentEnv}`)) return base;
  // Allow fully-qualified overrides like "signal-lab-v2-debug"
  if (/-lab$|-development$|-production$|_lab$|_development$|_production$/i.test(base)) {
    return base;
  }
  return `${base}${suffix}`;
}

export function getLangSmithConfig(overrides?: {
  tracingEnabled?: boolean;
  apiKey?: string | null;
  projectBase?: string;
  deploymentEnv?: LangSmithDeploymentEnv;
  endpoint?: string;
  timeoutMs?: number;
  maxPayloadChars?: number;
  allowSourceContentExport?: boolean;
  allowModelIoExport?: boolean;
  gitCommit?: string;
}): LangSmithRuntimeConfig {
  const apiKey =
    overrides?.apiKey === null
      ? ""
      : (overrides?.apiKey ?? process.env.LANGSMITH_API_KEY ?? "").trim();
  const apiKeyPresent = apiKey.length > 0;
  const optIn =
    overrides?.tracingEnabled ?? truthyEnv(process.env.LANGSMITH_TRACING);
  const deploymentEnv =
    overrides?.deploymentEnv ?? resolveLangSmithDeploymentEnv();
  const projectBase = (
    overrides?.projectBase ??
    process.env.LANGSMITH_PROJECT ??
    "signal"
  ).trim() || "signal";
  const projectName = deriveLangSmithProjectName({
    base: projectBase,
    deploymentEnv,
  });

  let tracingEnabled = optIn && apiKeyPresent;
  let disabledReason: string | undefined;
  if (!optIn) {
    tracingEnabled = false;
    disabledReason = "LANGSMITH_TRACING not set to true (disabled by default)";
  } else if (!apiKeyPresent) {
    tracingEnabled = false;
    disabledReason = "LANGSMITH_API_KEY missing";
  }

  // Hard safety: never auto-enable from presence of key alone.
  if (!optIn && apiKeyPresent) {
    disabledReason =
      "LANGSMITH_API_KEY present but LANGSMITH_TRACING is not true — tracing stays off";
  }

  return {
    tracingEnabled,
    apiKeyPresent,
    projectName,
    projectBase,
    deploymentEnv,
    endpoint: (
      overrides?.endpoint ??
      process.env.LANGSMITH_ENDPOINT ??
      DEFAULT_ENDPOINT
    ).replace(/\/$/, ""),
    timeoutMs: Math.max(
      500,
      Number(overrides?.timeoutMs ?? process.env.LANGSMITH_TIMEOUT_MS) ||
        DEFAULT_TIMEOUT_MS,
    ),
    maxPayloadChars: Math.max(
      1_000,
      Number(
        overrides?.maxPayloadChars ?? process.env.LANGSMITH_MAX_PAYLOAD_CHARS,
      ) || DEFAULT_MAX_PAYLOAD_CHARS,
    ),
    allowSourceContentExport:
      overrides?.allowSourceContentExport ??
      truthyEnv(process.env.LANGSMITH_ALLOW_SOURCE_CONTENT),
    allowModelIoExport:
      overrides?.allowModelIoExport ??
      truthyEnv(process.env.LANGSMITH_ALLOW_MODEL_IO),
    gitCommit:
      overrides?.gitCommit ??
      process.env.SIGNAL_GIT_COMMIT ??
      process.env.GITHUB_SHA ??
      process.env.GIT_COMMIT ??
      undefined,
    disabledReason,
  };
}

/** Safe summary for logs — never includes the API key. */
export function describeLangSmithConfig(
  cfg: LangSmithRuntimeConfig,
): Record<string, unknown> {
  return {
    tracingEnabled: cfg.tracingEnabled,
    apiKeyPresent: cfg.apiKeyPresent,
    projectName: cfg.projectName,
    deploymentEnv: cfg.deploymentEnv,
    endpoint: cfg.endpoint,
    timeoutMs: cfg.timeoutMs,
    maxPayloadChars: cfg.maxPayloadChars,
    allowSourceContentExport: cfg.allowSourceContentExport,
    allowModelIoExport: cfg.allowModelIoExport,
    gitCommit: cfg.gitCommit ?? null,
    disabledReason: cfg.disabledReason ?? null,
  };
}
