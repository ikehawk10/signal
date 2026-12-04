import {
  BudgetEnvelopeSchema,
  DEFAULT_BUDGET_ENVELOPE,
  DEFAULT_RESEARCH_BOUNDS,
  ResearchBoundsSchema,
  ResearchProviderIdSchema,
  type BudgetEnvelope,
  type ResearchBounds,
  type ResearchProviderId,
} from "@signal/domain";

/**
 * Research / search runtime config.
 * Paid search is OFF by default — explicit opt-in required (separate from $10 inference).
 */

export const RESEARCH_WORKFLOW_VERSION = "phase4-v1";

export interface ResearchRuntimeConfig {
  providerId: ResearchProviderId;
  /** Explicit founder opt-in for paid search providers. */
  searchEnabled: boolean;
  searchLimitUsd: number;
  bounds: ResearchBounds;
  envelope: BudgetEnvelope;
  tavilyApiKey: string | undefined;
  exaApiKey: string | undefined;
  /** When false, adapters refuse network even if keys exist. */
  allowPaidSearchNetwork: boolean;
  defaultTimeoutMs: number;
  maxRetries: number;
}

function envFlag(name: string): boolean {
  const v = (process.env[name] ?? "").trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes" || v === "on";
}

function envNumber(name: string, fallback: number): number {
  const raw = (process.env[name] ?? "").trim();
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function resolveResearchProviderId(
  raw?: string,
): ResearchProviderId {
  const v = (raw ?? process.env.SIGNAL_RESEARCH_PROVIDER ?? "fixture")
    .trim()
    .toLowerCase();
  const parsed = ResearchProviderIdSchema.safeParse(v);
  if (parsed.success) return parsed.data;
  console.warn(
    `[signal-research] Unknown SIGNAL_RESEARCH_PROVIDER="${v}" — refusing silent fixture fallback (disabled).`,
  );
  return "none";
}

/**
 * Resolve research config. Never enables paid network solely because an API key exists.
 */
export function getResearchConfig(
  overrides?: Partial<ResearchRuntimeConfig>,
): ResearchRuntimeConfig {
  const searchEnabled =
    overrides?.searchEnabled !== undefined
      ? overrides.searchEnabled
      : envFlag("SIGNAL_SEARCH_ENABLED") || envFlag("SIGNAL_ALLOW_PAID_SEARCH");
  const searchLimitUsd =
    overrides?.searchLimitUsd !== undefined
      ? overrides.searchLimitUsd
      : envNumber(
          "SIGNAL_SEARCH_LIMIT_USD",
          DEFAULT_BUDGET_ENVELOPE.searchLimitUsd,
        );

  // Edition research budget is renewable per edition and independently
  // configured from the cumulative experiment search ceiling. Raising the
  // cumulative limit still requires explicit founder authorization via
  // SIGNAL_SEARCH_LIMIT_USD — historical spend is never erased.
  const defaultEditionCap = searchEnabled
    ? Math.min(
        envNumber("SIGNAL_EDITION_RESEARCH_LIMIT_USD", 0.35),
        searchLimitUsd > 0 ? searchLimitUsd : 0.35,
      )
    : 0;
  const bounds = ResearchBoundsSchema.parse({
    ...DEFAULT_RESEARCH_BOUNDS,
    ...(overrides?.bounds ?? {}),
    providerSpendingUsd:
      overrides?.bounds?.providerSpendingUsd ??
      (searchEnabled ? searchLimitUsd : 0),
    editionResearchSpendingUsd:
      overrides?.bounds?.editionResearchSpendingUsd ?? defaultEditionCap,
  });

  const envelope = BudgetEnvelopeSchema.parse({
    ...DEFAULT_BUDGET_ENVELOPE,
    searchEnabled,
    searchLimitUsd: searchEnabled ? searchLimitUsd : 0,
    ...(overrides?.envelope ?? {}),
  });

  const allowPaidSearchNetwork =
    overrides?.allowPaidSearchNetwork ??
    (searchEnabled && envFlag("SIGNAL_ALLOW_PAID_SEARCH_NETWORK"));

  return {
    providerId: overrides?.providerId ?? resolveResearchProviderId(),
    searchEnabled,
    searchLimitUsd: envelope.searchLimitUsd,
    bounds,
    envelope,
    tavilyApiKey: overrides?.tavilyApiKey ?? process.env.TAVILY_API_KEY,
    exaApiKey: overrides?.exaApiKey ?? process.env.EXA_API_KEY,
    allowPaidSearchNetwork,
    defaultTimeoutMs:
      overrides?.defaultTimeoutMs ??
      envNumber("SIGNAL_RESEARCH_TIMEOUT_MS", 15_000),
    maxRetries:
      overrides?.maxRetries ?? envNumber("SIGNAL_RESEARCH_MAX_RETRIES", 1),
  };
}
