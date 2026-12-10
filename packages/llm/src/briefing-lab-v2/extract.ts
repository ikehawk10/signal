/**
 * Lab V2 content extract — permitted body retrieval behind SSRF + permissions.
 * Extract costs are separately observable from search.
 */
import {
  gateRetrievalUrl,
  wrapRetrievedDocument,
  RETRIEVED_CONTENT_HARD_RULES,
  type ResearchProviderId,
} from "@signal/domain";
import {
  fetchJson,
  withRetries,
  type FetchLike,
} from "../research/providers/http.js";
import { selectRelevantPassage } from "../briefing-lab-v3/source-text.js";
import { worstCaseExtractReserveUsd } from "./cost-estimates.js";

export type RetrievalPermission =
  | "headline_only"
  | "rss_excerpt"
  | "extended_excerpt"
  | "full"
  | "unknown";

export type ExtractRequest = {
  url: string;
  maxChars: number;
  /** From discovery / connector metadata. */
  retrievalPermission?: RetrievalPermission;
  allowPaid?: boolean;
  /** Objective/query tokens for relevance-based passage selection before truncation. */
  queryTexts?: string[];
};

function boundExtractBody(
  raw: string,
  req: ExtractRequest,
): string {
  return selectRelevantPassage(raw, {
    maxChars: req.maxChars,
    queryTexts: req.queryTexts,
  });
}

export type ExtractResult = {
  ok: boolean;
  url: string;
  body: string;
  costUsd: number;
  billed: boolean;
  warnings: string[];
  /** Host-wrapped untrusted text for model re-entry. */
  wrappedBody: string;
  providerId: string;
};

export interface ContentExtractPort {
  readonly id: string;
  extract(req: ExtractRequest): Promise<ExtractResult>;
}

/**
 * Wrap already-bounded canonical body for LLM entry.
 * Never slice the wrapped result — end markers must remain intact.
 */
function wrapBody(url: string, body: string): string {
  const wrapped = wrapRetrievedDocument({
    label: `extracted:${url}`,
    body,
    allowedUrls: [url],
    maxLen: Math.max(body.length, 1),
  });
  return `${RETRIEVED_CONTENT_HARD_RULES.join("\n")}\n\n${wrapped}`;
}

/** Offline / test extract adapter — returns fixture bodies only; never invents live content. */
export class MockContentExtractAdapter implements ContentExtractPort {
  readonly id = "mock_extract";
  private readonly byUrl: Map<string, { body: string; costUsd: number }>;
  private readonly defaultCostUsd: number;

  constructor(
    fixtures: Array<{ url: string; body: string; costUsd?: number }> = [],
    opts?: { defaultCostUsd?: number },
  ) {
    this.byUrl = new Map(
      fixtures.map((f) => [f.url, { body: f.body, costUsd: f.costUsd ?? 0.01 }]),
    );
    this.defaultCostUsd = opts?.defaultCostUsd ?? 0.01;
  }

  async extract(req: ExtractRequest): Promise<ExtractResult> {
    const gated = gateRetrievalUrl(req.url);
    if (!gated.allowed) {
      return {
        ok: false,
        url: req.url,
        body: "",
        costUsd: 0,
        billed: false,
        warnings: [`ssrf_blocked:${req.url}`],
        wrappedBody: "",
        providerId: this.id,
      };
    }
    if (req.retrievalPermission === "headline_only") {
      return {
        ok: false,
        url: req.url,
        body: "",
        costUsd: 0,
        billed: false,
        warnings: ["retrieval_permission_headline_only"],
        wrappedBody: "",
        providerId: this.id,
      };
    }
    const hit = this.byUrl.get(req.url);
    if (!hit) {
      return {
        ok: false,
        url: req.url,
        body: "",
        costUsd: 0,
        billed: false,
        warnings: ["extract_fixture_miss"],
        wrappedBody: "",
        providerId: this.id,
      };
    }
    const body = boundExtractBody(hit.body, req);
    const costUsd = hit.costUsd || this.defaultCostUsd;
    return {
      ok: body.trim().length > 40,
      url: req.url,
      body,
      costUsd,
      billed: costUsd > 0,
      warnings: [],
      wrappedBody: wrapBody(req.url, body),
      providerId: this.id,
    };
  }
}

/**
 * Tavily Extract API adapter — founder-authorized paid network only.
 * Cost accounting uses the same conservative extract estimate as search reserves.
 */
export class TavilyExtractAdapter implements ContentExtractPort {
  readonly id = "tavily_extract";
  private readonly apiKey: string | undefined;
  private readonly allowNetwork: boolean;
  private readonly baseUrl: string;
  private readonly estimatedCostUsd: number;
  private readonly fetchImpl: FetchLike;
  private readonly maxRetries: number;

  constructor(opts: {
    apiKey?: string;
    allowPaidSearchNetwork?: boolean;
    baseUrl?: string;
    estimatedCostPerExtractUsd?: number;
    fetchImpl?: FetchLike;
    maxRetries?: number;
  } = {}) {
    this.apiKey = opts.apiKey;
    this.allowNetwork = opts.allowPaidSearchNetwork === true;
    this.baseUrl = (opts.baseUrl ?? "https://api.tavily.com").replace(/\/$/, "");
    this.estimatedCostUsd =
      opts.estimatedCostPerExtractUsd ??
      worstCaseExtractReserveUsd("tavily", 0);
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.maxRetries = opts.maxRetries ?? 1;
  }

  async extract(req: ExtractRequest): Promise<ExtractResult> {
    const gated = gateRetrievalUrl(req.url);
    if (!gated.allowed) {
      return {
        ok: false,
        url: req.url,
        body: "",
        costUsd: 0,
        billed: false,
        warnings: [`ssrf_blocked:${req.url}`],
        wrappedBody: "",
        providerId: this.id,
      };
    }
    if (req.retrievalPermission === "headline_only") {
      return {
        ok: false,
        url: req.url,
        body: "",
        costUsd: 0,
        billed: false,
        warnings: ["retrieval_permission_headline_only"],
        wrappedBody: "",
        providerId: this.id,
      };
    }
    if (!req.allowPaid) {
      return {
        ok: false,
        url: req.url,
        body: "",
        costUsd: 0,
        billed: false,
        warnings: ["extract_refused:allowPaid=false"],
        wrappedBody: "",
        providerId: this.id,
      };
    }
    if (!this.allowNetwork) {
      return {
        ok: false,
        url: req.url,
        body: "",
        costUsd: 0,
        billed: false,
        warnings: ["extract_refused:network_not_authorized"],
        wrappedBody: "",
        providerId: this.id,
      };
    }
    if (!this.apiKey) {
      return {
        ok: false,
        url: req.url,
        body: "",
        costUsd: 0,
        billed: false,
        warnings: ["extract_refused:TAVILY_API_KEY_missing"],
        wrappedBody: "",
        providerId: this.id,
      };
    }

    let attempts = 0;
    try {
      const retried = await withRetries(
        () =>
          fetchJson<{
            results?: Array<{ url?: string; raw_content?: string; content?: string }>;
            failed_results?: Array<{ url?: string; error?: string }>;
          }>(`${this.baseUrl}/extract`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              api_key: this.apiKey,
              urls: [req.url],
            }),
            timeoutMs: 20_000,
            fetchImpl: this.fetchImpl,
          }),
        { maxRetries: this.maxRetries, hardMaxAttempts: 3 },
      );
      attempts = retried.attempts;
      const row = (retried.value.results ?? []).find((r) => r.url === req.url) ??
        (retried.value.results ?? [])[0];
      const body = boundExtractBody(
        row?.raw_content ?? row?.content ?? "",
        req,
      );
      const costUsd = Number((this.estimatedCostUsd * attempts).toFixed(6));
      const fail = (retried.value.failed_results ?? [])[0];
      const warnings: string[] = [];
      if (fail?.error) warnings.push(`tavily_extract_failed:${fail.error}`);
      if (!body.trim()) warnings.push("tavily_extract_empty");
      return {
        ok: body.trim().length > 40,
        url: req.url,
        body,
        costUsd,
        billed: costUsd > 0,
        warnings,
        wrappedBody: wrapBody(req.url, body),
        providerId: this.id,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const costUsd = Number(
        (this.estimatedCostUsd * Math.max(1, attempts)).toFixed(6),
      );
      return {
        ok: false,
        url: req.url,
        body: "",
        costUsd,
        billed: costUsd > 0,
        warnings: [`tavily_extract_error:${msg}`],
        wrappedBody: "",
        providerId: this.id,
      };
    }
  }
}

/** Build extract adapter for the configured research provider. */
export function createContentExtractAdapter(input: {
  providerId: ResearchProviderId | string;
  allowPaidSearchNetwork?: boolean;
  tavilyApiKey?: string;
  fetchImpl?: FetchLike;
  /** Offline fixtures — forces mock adapter. */
  mockFixtures?: Array<{ url: string; body: string; costUsd?: number }>;
  /**
   * When true, never return a mock — throw if a live adapter cannot be built.
   * Use on the authorized Lab V2 paid path.
   */
  requireLive?: boolean;
}): ContentExtractPort {
  if (input.mockFixtures) {
    if (input.requireLive) {
      throw new Error(
        "createContentExtractAdapter: requireLive=true refuses mockFixtures",
      );
    }
    return new MockContentExtractAdapter(input.mockFixtures);
  }
  if (input.providerId === "tavily") {
    return new TavilyExtractAdapter({
      apiKey: input.tavilyApiKey,
      allowPaidSearchNetwork: input.allowPaidSearchNetwork,
      fetchImpl: input.fetchImpl,
    });
  }
  if (input.requireLive) {
    throw new Error(
      `createContentExtractAdapter: requireLive=true but no live extract adapter for provider "${input.providerId}"`,
    );
  }
  // Offline only — empty mock. Live path must set requireLive and fail closed above.
  return new MockContentExtractAdapter([]);
}
