/**
 * Trace metadata helpers — cost/perf observability without enforcing budgets.
 * Signal's cost ledger remains the authoritative spend record.
 */

export type SignalTraceMetadata = {
  editionId?: string;
  storyId?: string;
  experimentId?: string;
  promptVersion?: string;
  schemaVersion?: string;
  gitCommit?: string;
  researchEngine?: "v1" | "v2" | "v3";
  deploymentEnv?: string;
  model?: string;
  provider?: string;
  /** Observational only — never used to gate spend. */
  tokens?: {
    input?: number;
    output?: number;
    reasoning?: number;
    cachedInput?: number;
  };
  latencyMs?: number;
  /** Observational inference cost estimate (USD). */
  inferenceCostUsd?: number;
  /** Observational Tavily search cost (USD) — separate from extract. */
  tavilySearchCostUsd?: number;
  /** Observational Tavily extract cost (USD) — separate from search. */
  tavilyExtractCostUsd?: number;
  /** Explicit reminder: LangSmith must not double-count or enforce budgets. */
  costAuthority?: "signal_ledger";
  [key: string]: unknown;
};

export function buildTraceMetadata(
  partial: SignalTraceMetadata,
): Record<string, unknown> {
  return {
    costAuthority: "signal_ledger",
    signalObservability: "langsmith",
    ...Object.fromEntries(
      Object.entries(partial).filter(([, v]) => v !== undefined),
    ),
  };
}

export function modelPerfFields(input: {
  model?: string;
  provider?: string;
  latencyMs?: number;
  inputTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
  cachedInputTokens?: number;
  inferenceCostUsd?: number;
}): SignalTraceMetadata {
  return buildTraceMetadata({
    model: input.model,
    provider: input.provider,
    latencyMs: input.latencyMs,
    inferenceCostUsd: input.inferenceCostUsd,
    tokens: {
      input: input.inputTokens,
      output: input.outputTokens,
      reasoning: input.reasoningTokens,
      cachedInput: input.cachedInputTokens,
    },
  });
}

export function tavilyCostFields(input: {
  searchCostUsd?: number;
  extractCostUsd?: number;
}): SignalTraceMetadata {
  return buildTraceMetadata({
    tavilySearchCostUsd: input.searchCostUsd,
    tavilyExtractCostUsd: input.extractCostUsd,
  });
}
