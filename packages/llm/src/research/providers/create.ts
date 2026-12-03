import type { ResearchProvider, ResearchProviderId } from "@signal/domain";
import {
  getResearchConfig,
  type ResearchRuntimeConfig,
} from "../config.js";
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
 * Factory: fixture is always available; Tavily/Exa require opt-in network + keys.
 * Unknown/paid-without-auth falls back to fixture so editions never hard-crash.
 */
export function createResearchProvider(
  opts: CreateResearchProviderOptions = {},
): ResearchProvider {
  const config = opts.config ?? getResearchConfig();
  const id = opts.providerId ?? config.providerId;

  if (id === "fixture" || id === "none" || id === "manual") {
    return opts.fixture ?? new FixtureResearchProvider();
  }

  if (id === "tavily") {
    return new TavilyResearchProvider({
      apiKey: config.tavilyApiKey,
      allowPaidSearchNetwork: config.allowPaidSearchNetwork,
      fetchImpl: opts.fetchImpl,
      maxRetries: config.maxRetries,
      defaultTimeoutMs: config.defaultTimeoutMs,
    });
  }

  if (id === "exa") {
    return new ExaResearchProvider({
      apiKey: config.exaApiKey,
      allowPaidSearchNetwork: config.allowPaidSearchNetwork,
      fetchImpl: opts.fetchImpl,
      maxRetries: config.maxRetries,
      defaultTimeoutMs: config.defaultTimeoutMs,
    });
  }

  return opts.fixture ?? new FixtureResearchProvider();
}
