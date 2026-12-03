import type { ResearchProvider, ResearchProviderId } from "@signal/domain";
import {
  getResearchConfig,
  type ResearchRuntimeConfig,
} from "../config.js";
import { DisabledResearchProvider } from "./disabled.js";
import { ExaResearchProvider } from "./exa.js";
import { FixtureResearchProvider } from "./fixture.js";
import { TavilyResearchProvider } from "./tavily.js";
import type { FetchLike } from "./http.js";

export interface CreateResearchProviderOptions {
  config?: ResearchRuntimeConfig;
  providerId?: ResearchProviderId;
  fetchImpl?: FetchLike;
  fixture?: FixtureResearchProvider;
}

/**
 * Factory for research providers.
 *
 * - Explicit `fixture` → fixture corpus (CI only).
 * - `tavily` / `exa` → live adapters (still refuse network until opt-in + key).
 * - Missing authorization, unknown ids, or `none` → DisabledResearchProvider.
 * - Never silently falls back to fixture for live provider selection.
 */
export function createResearchProvider(
  opts: CreateResearchProviderOptions = {},
): ResearchProvider {
  const config = opts.config ?? getResearchConfig();
  const id = opts.providerId ?? config.providerId;

  if (id === "fixture") {
    return opts.fixture ?? new FixtureResearchProvider();
  }

  if (id === "manual" || id === "none") {
    return new DisabledResearchProvider(
      id,
      `Research provider "${id}" is explicitly disabled (no synthetic fixture fallback).`,
    );
  }

  if (id === "tavily") {
    if (!config.searchEnabled) {
      return new DisabledResearchProvider(
        "tavily",
        "Tavily disabled: search stage not opted in (SIGNAL_SEARCH_ENABLED).",
      );
    }
    if (!config.allowPaidSearchNetwork) {
      return new DisabledResearchProvider(
        "tavily",
        "Tavily disabled: SIGNAL_ALLOW_PAID_SEARCH_NETWORK not set.",
      );
    }
    if (!config.tavilyApiKey) {
      return new DisabledResearchProvider(
        "tavily",
        "Tavily disabled: TAVILY_API_KEY missing.",
      );
    }
    return new TavilyResearchProvider({
      apiKey: config.tavilyApiKey,
      allowPaidSearchNetwork: config.allowPaidSearchNetwork,
      fetchImpl: opts.fetchImpl,
      maxRetries: config.maxRetries,
      defaultTimeoutMs: config.defaultTimeoutMs,
    });
  }

  if (id === "exa") {
    if (!config.searchEnabled) {
      return new DisabledResearchProvider(
        "exa",
        "Exa disabled: search stage not opted in (SIGNAL_SEARCH_ENABLED).",
      );
    }
    if (!config.allowPaidSearchNetwork) {
      return new DisabledResearchProvider(
        "exa",
        "Exa disabled: SIGNAL_ALLOW_PAID_SEARCH_NETWORK not set.",
      );
    }
    if (!config.exaApiKey) {
      return new DisabledResearchProvider(
        "exa",
        "Exa disabled: EXA_API_KEY missing.",
      );
    }
    return new ExaResearchProvider({
      apiKey: config.exaApiKey,
      allowPaidSearchNetwork: config.allowPaidSearchNetwork,
      fetchImpl: opts.fetchImpl,
      maxRetries: config.maxRetries,
      defaultTimeoutMs: config.defaultTimeoutMs,
    });
  }

  return new DisabledResearchProvider(
    "none",
    `Unknown research provider "${String(id)}" — refusing silent fixture fallback.`,
  );
}
