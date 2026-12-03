import {
  ResearchProviderHealthSchema,
  ResearchQuerySchema,
  ResearchResultSchema,
  type ResearchProvider,
  type ResearchQuery,
  type ResearchResult,
} from "@signal/domain";
import { contentHash } from "@signal/domain";
import {
  fetchJson,
  ResearchHttpError,
  ResearchRetryExhaustedError,
  withRetries,
  type FetchLike,
} from "./http.js";
import type { SearchOutcome } from "./search-outcome.js";

/**
 * Tavily search adapter.
 *
 * Evaluation notes (no live calls from agents):
 * - Strong news-oriented search + optional content extraction
 * - Domain include/exclude and recency filters map cleanly to ResearchQuery
 * - Per-request pricing → must use search stage budget + explicit opt-in
 * - Preferred first paid adapter for Signal news research
 *
 * Network is refused unless allowPaid + runtime allowPaidSearchNetwork + API key.
 */

export interface TavilyProviderOptions {
  apiKey?: string;
  /** Must be true for any network I/O. */
  allowPaidSearchNetwork?: boolean;
  baseUrl?: string;
  /** Estimated USD per search request (founder-tunable). */
  estimatedCostPerSearchUsd?: number;
  fetchImpl?: FetchLike;
  maxRetries?: number;
  defaultTimeoutMs?: number;
}

interface TavilySearchResponse {
  results?: Array<{
    url?: string;
    title?: string;
    content?: string;
    score?: number;
    published_date?: string;
  }>;
  answer?: string;
}

export class TavilyResearchProvider implements ResearchProvider {
  readonly id = "tavily" as const;
  private readonly apiKey: string | undefined;
  private readonly allowNetwork: boolean;
  private readonly baseUrl: string;
  private readonly estimatedCostPerSearchUsd: number;
  private readonly fetchImpl: FetchLike;
  private readonly maxRetries: number;
  private readonly defaultTimeoutMs: number;

  constructor(opts: TavilyProviderOptions = {}) {
    this.apiKey = opts.apiKey;
    this.allowNetwork = opts.allowPaidSearchNetwork === true;
    this.baseUrl = (opts.baseUrl ?? "https://api.tavily.com").replace(/\/$/, "");
    this.estimatedCostPerSearchUsd = opts.estimatedCostPerSearchUsd ?? 0.01;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.maxRetries = opts.maxRetries ?? 1;
    this.defaultTimeoutMs = opts.defaultTimeoutMs ?? 15_000;
  }

  private assertNetworkAllowed(allowPaid?: boolean): string | null {
    if (!allowPaid) {
      return "Paid Tavily search refused: allowPaid=false (search stage opt-in required).";
    }
    if (!this.allowNetwork) {
      return "Paid Tavily search refused: SIGNAL_ALLOW_PAID_SEARCH_NETWORK not set (founder auth required).";
    }
    if (!this.apiKey) {
      return "Paid Tavily search refused: TAVILY_API_KEY missing.";
    }
    return null;
  }

  async health() {
    const checkedAt = new Date().toISOString();
    const block = this.assertNetworkAllowed(true);
    if (block) {
      return ResearchProviderHealthSchema.parse({
        provider: this.id,
        ok: false,
        error: block,
        checkedAt,
      });
    }
    const started = Date.now();
    try {
      // Lightweight authenticated probe — still gated by allowNetwork.
      // Potentially billable; orchestrator must reserve before calling health().
      await withRetries(
        () =>
          fetchJson<TavilySearchResponse>(`${this.baseUrl}/search`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              api_key: this.apiKey,
              query: "healthcheck",
              max_results: 1,
              search_depth: "basic",
            }),
            timeoutMs: Math.min(this.defaultTimeoutMs, 8_000),
            fetchImpl: this.fetchImpl,
          }),
        { maxRetries: 0, hardMaxAttempts: 1 },
      );
      return ResearchProviderHealthSchema.parse({
        provider: this.id,
        ok: true,
        latencyMs: Date.now() - started,
        checkedAt,
      });
    } catch (err) {
      const status =
        err instanceof ResearchHttpError ? err.status : undefined;
      return ResearchProviderHealthSchema.parse({
        provider: this.id,
        ok: false,
        latencyMs: Date.now() - started,
        error: err instanceof Error ? err.message : String(err),
        rateLimited: status === 429,
        creditsExhausted: status === 402 || status === 403,
        checkedAt,
      });
    }
  }

  async search(
    query: ResearchQuery,
    opts?: { allowPaid?: boolean; timeoutMs?: number },
  ): Promise<SearchOutcome> {
    const q = ResearchQuerySchema.parse(query);
    const block = this.assertNetworkAllowed(opts?.allowPaid);
    if (block) {
      return {
        results: [],
        costUsd: 0,
        warnings: [block],
        attempts: 0,
        billingHint: "failed_no_charge",
      };
    }

    const body: Record<string, unknown> = {
      api_key: this.apiKey,
      query: q.text,
      max_results: q.maxResults,
      search_depth: "basic",
      include_answer: false,
    };
    if (q.domainAllowlist.length > 0) {
      body.include_domains = q.domainAllowlist;
    }
    if (q.domainBlocklist.length > 0) {
      body.exclude_domains = q.domainBlocklist;
    }
    // Tavily days filter approximation from publishedAfter when present.
    if (q.publishedAfter) {
      const after = Date.parse(q.publishedAfter);
      if (Number.isFinite(after)) {
        const days = Math.max(
          1,
          Math.ceil((Date.now() - after) / (24 * 60 * 60 * 1000)),
        );
        body.days = days;
      }
    }

    const retrievedAt = new Date().toISOString();
    let attempts = 0;
    try {
      const retried = await withRetries(
        () =>
          fetchJson<TavilySearchResponse>(`${this.baseUrl}/search`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
            timeoutMs: opts?.timeoutMs ?? this.defaultTimeoutMs,
            fetchImpl: this.fetchImpl,
          }),
        { maxRetries: this.maxRetries, hardMaxAttempts: 3 },
      );
      attempts = retried.attempts;
      const data = retried.value;

      const results: ResearchResult[] = (data.results ?? [])
        .filter((r) => typeof r.url === "string" && r.url.length > 0)
        .slice(0, q.maxResults)
        .map((r, i) =>
          ResearchResultSchema.parse({
            id: `tvly_${contentHash([q.id, r.url!]).slice(0, 12)}`,
            queryId: q.id,
            url: r.url!,
            title: r.title ?? "",
            snippet: r.content ?? "",
            publishedAt: r.published_date,
            retrievedAt,
            score: r.score ?? 1 - i * 0.05,
            provider: this.id,
            contentFingerprint: contentHash([
              r.url!,
              r.title ?? "",
              r.content ?? "",
              r.published_date ?? "",
            ]),
          }),
        );

      return {
        results,
        costUsd: Number(
          (this.estimatedCostPerSearchUsd * attempts).toFixed(6),
        ),
        warnings: results.length === 0 ? ["tavily_empty_results"] : [],
        attempts,
        billingHint: "confirmed",
      };
    } catch (err) {
      const cause =
        err instanceof ResearchRetryExhaustedError ? err.cause : err;
      const msg = cause instanceof Error ? cause.message : String(cause);
      const status =
        cause instanceof ResearchHttpError
          ? cause.status
          : err instanceof ResearchHttpError
            ? err.status
            : undefined;
      attempts =
        err instanceof ResearchRetryExhaustedError
          ? err.attempts
          : Math.max(attempts, 1);
      const billingHint =
        status === 429
          ? ("rate_limited" as const)
          : status === 402 || status === 403
            ? ("credits_exhausted" as const)
            : ("failed_unknown" as const);
      return {
        results: [],
        // Do not assume zero cost on failure — attempts may have billed.
        costUsd: Number(
          (this.estimatedCostPerSearchUsd * attempts).toFixed(6),
        ),
        warnings: [`tavily_error:${msg}`, `billing:${billingHint}`],
        attempts,
        billingHint,
      };
    }
  }
}
