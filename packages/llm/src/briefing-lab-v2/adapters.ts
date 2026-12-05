/**
 * Resolve Lab V2 extract + semantic adapters.
 * Live/authorized path: real TavilyExtractAdapter + LlmSemanticClaimAssessor only.
 * Offline/test path: mocks only when explicitly unpaid / override-injected.
 */
import type { ResearchRuntimeConfig } from "../research/config.js";
import { BriefingLabStageError } from "../briefing-lab-errors.js";
import {
  MockContentExtractAdapter,
  TavilyExtractAdapter,
  type ContentExtractPort,
} from "./extract.js";
import {
  LlmSemanticClaimAssessor,
  MockSemanticClaimAssessor,
  type SemanticClaimAssessor,
} from "./semantic.js";

export type LabV2AdapterOverrides = {
  extractAdapter?: ContentExtractPort;
  semanticAssessor?: SemanticClaimAssessor;
};

export type ResolvedLabV2Adapters = {
  extractAdapter: ContentExtractPort;
  semanticAssessor: SemanticClaimAssessor;
  mode: "live" | "offline_mock";
};

/**
 * Authorized live research → instantiate real adapters; never silent mock.
 * Unpaid/offline → mocks (or explicit test overrides).
 */
export function resolveLabV2Adapters(input: {
  allowPaidSearch: boolean;
  researchCfg: Pick<
    ResearchRuntimeConfig,
    "providerId" | "allowPaidSearchNetwork" | "tavilyApiKey"
  >;
  overrides?: LabV2AdapterOverrides;
  cacheOnly?: boolean;
}): ResolvedLabV2Adapters {
  const overrides = input.overrides ?? {};

  if (input.allowPaidSearch) {
    // Explicit test doubles may replace live adapters, but never implicit mocks.
    if (overrides.extractAdapter && overrides.semanticAssessor) {
      const testMocks =
        overrides.extractAdapter instanceof MockContentExtractAdapter ||
        overrides.extractAdapter.id === "mock_extract" ||
        overrides.semanticAssessor instanceof MockSemanticClaimAssessor;
      return {
        extractAdapter: overrides.extractAdapter,
        semanticAssessor: overrides.semanticAssessor,
        // Test overrides that inject mocks are explicit offline-style doubles.
        mode: testMocks ? "offline_mock" : "live",
      };
    }

    if (overrides.extractAdapter && !overrides.semanticAssessor) {
      throw new BriefingLabStageError(
        "research",
        "Lab V2 live path: extractAdapter override requires semanticAssessor override (refusing partial mock substitution).",
      );
    }
    if (overrides.semanticAssessor && !overrides.extractAdapter) {
      throw new BriefingLabStageError(
        "research",
        "Lab V2 live path: semanticAssessor override requires extractAdapter override (refusing partial mock substitution).",
      );
    }

    if (input.researchCfg.providerId !== "tavily") {
      throw new BriefingLabStageError(
        "research",
        `Lab V2 live extract requires SIGNAL_RESEARCH_PROVIDER=tavily (got "${input.researchCfg.providerId}"); refusing MockContentExtractAdapter fallback.`,
        {
          diagnostics: {
            kind: "provider_error",
            providerError: "v2_live_extract_provider_unsupported",
            provider: input.researchCfg.providerId,
          },
        },
      );
    }
    if (!input.researchCfg.allowPaidSearchNetwork) {
      throw new BriefingLabStageError(
        "research",
        "Lab V2 live extract requires SIGNAL_ALLOW_PAID_SEARCH_NETWORK=true; refusing mock extract fallback.",
        {
          diagnostics: {
            kind: "provider_error",
            providerError: "v2_live_extract_network_not_authorized",
            provider: "tavily",
          },
        },
      );
    }
    if (!input.researchCfg.tavilyApiKey) {
      throw new BriefingLabStageError(
        "research",
        "Lab V2 live extract requires TAVILY_API_KEY; refusing MockContentExtractAdapter fallback.",
        {
          diagnostics: {
            kind: "provider_error",
            providerError: "v2_live_extract_key_missing",
            provider: "tavily",
          },
        },
      );
    }

    return {
      extractAdapter: new TavilyExtractAdapter({
        apiKey: input.researchCfg.tavilyApiKey,
        allowPaidSearchNetwork: true,
      }),
      semanticAssessor: new LlmSemanticClaimAssessor({
        cacheOnly: input.cacheOnly,
        operation: "lab_v2_semantic_verify",
      }),
      mode: "live",
    };
  }

  // Offline / unpaid — mocks only (or explicit overrides).
  return {
    extractAdapter:
      overrides.extractAdapter ?? new MockContentExtractAdapter([]),
    semanticAssessor:
      overrides.semanticAssessor ?? new MockSemanticClaimAssessor(),
    mode: "offline_mock",
  };
}

export function assertLiveAdaptersNotMocks(input: {
  extractAdapter: ContentExtractPort;
  semanticAssessor: SemanticClaimAssessor;
}): void {
  if (input.extractAdapter instanceof MockContentExtractAdapter) {
    throw new BriefingLabStageError(
      "research",
      "Lab V2 live path refused MockContentExtractAdapter — inject TavilyExtractAdapter or fail closed.",
    );
  }
  if (input.semanticAssessor instanceof MockSemanticClaimAssessor) {
    throw new BriefingLabStageError(
      "research",
      "Lab V2 live path refused MockSemanticClaimAssessor — inject LlmSemanticClaimAssessor or fail closed.",
    );
  }
  if (!(input.extractAdapter instanceof TavilyExtractAdapter)) {
    // Allow non-Tavily test doubles that are not MockContentExtractAdapter
    // only when they advertise a non-mock id.
    if (input.extractAdapter.id === "mock_extract") {
      throw new BriefingLabStageError(
        "research",
        "Lab V2 live path refused extract adapter id=mock_extract.",
      );
    }
  }
}
