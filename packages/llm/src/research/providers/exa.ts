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
 * Exa search adapter (optional second provider).
 *
 * Evaluation notes (no live calls from agents):
 * - Neural/keyword hybrid search; strong for semantic discovery
 * - includeDomains / startPublishedDate map to ResearchQuery
 * - Contents API can return extracts when permitted
 * - Useful complement to Tavily; not required for Agent 2 MVP
 *
 * Network refused unless allowPaid + allowPaidSearchNetwork + API key.
 */

export interface ExaProviderOptions {
  apiKey?: string;
  allowPaidSearchNetwork?: boolean;
  baseUrl?: string;
  estimatedCostPerSearchUsd?: number;
  fetchImpl?: FetchLike;
  maxRetries?: number;
  defaultTimeoutMs?: number;
}

interface ExaSearchResponse {
  results?: Array<{
    id?: string;
    url?: string;
    title?: string;
    publishedDate?: string;
    author?: string;
    score?: number;
    text?: string;
    highlights?: string[];
  }>;
}

export class ExaResearchProvider implements ResearchProvider {
  readonly id = "exa" as const;
  private readonly apiKey: string | undefined;
  private readonly allowNetwork: boolean;
  private readonly baseUrl: string;
  private readonly estimatedCostPerSearchUsd: number;
  private readonly fetchImpl: FetchLike;
  private readonly maxRetries: number;
  private readonly defaultTimeoutMs: number;

  constructor(opts: ExaProviderOptions = {}) {
    this.apiKey = opts.apiKey;
    this.allowNetwork = opts.allowPaidSearchNetwork === true;
    this.baseUrl = (opts.baseUrl ?? "https://api.exa.ai").replace(/\/$/, "");
    this.estimatedCostPerSearchUsd = opts.estimatedCostPerSearchUsd ?? 0.01;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.maxRetries = opts.maxRetries ?? 1;
    this.defaultTimeoutMs = opts.defaultTimeoutMs ?? 15_000;
  }

  private assertNetworkAllowed(allowPaid?: boolean): string | null {
    if (!allowPaid) {
      return "Paid Exa search refused: allowPaid=false (search stage opt-in required).";
    }
    if (!this.allowNetwork) {
      return "Paid Exa search refused: SIGNAL_ALLOW_PAID_SEARCH_NETWORK not set (founder auth required).";
    }
    if (!this.apiKey) {
      return "Paid Exa search refused: EXA_API_KEY missing.";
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
      await withRetries(
        () =>
          fetchJson<ExaSearchResponse>(`${this.baseUrl}/search`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-api-key": this.apiKey!,
            },
            body: JSON.stringify({
              query: "healthcheck",
              numResults: 1,
              type: "keyword",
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
      query: q.text,
      numResults: q.maxResults,
      type: "auto",
      contents: { text: { maxCharacters: 1200 } },
    };
    if (q.domainAllowlist.length > 0) {
      body.includeDomains = q.domainAllowlist;
    }
    if (q.domainBlocklist.length > 0) {
      body.excludeDomains = q.domainBlocklist;
    }
    if (q.publishedAfter) body.startPublishedDate = q.publishedAfter;
    if (q.publishedBefore) body.endPublishedDate = q.publishedBefore;

    const retrievedAt = new Date().toISOString();
    let attempts = 0;
    try {
      const retried = await withRetries(
        () =>
          fetchJson<ExaSearchResponse>(`${this.baseUrl}/search`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-api-key": this.apiKey!,
            },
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
        .map((r, i) => {
          const snippet =
            r.text?.slice(0, 1200) ??
            (r.highlights ?? []).join(" ").slice(0, 1200) ??
            "";
          return ResearchResultSchema.parse({
            id: `exa_${contentHash([q.id, r.url!]).slice(0, 12)}`,
            queryId: q.id,
            url: r.url!,
            title: r.title ?? "",
            snippet,
            publisher: r.author,
            publishedAt: r.publishedDate,
            retrievedAt,
            score: r.score ?? 1 - i * 0.05,
            provider: this.id,
            contentFingerprint: contentHash([
              r.url!,
              r.title ?? "",
              snippet,
              r.publishedDate ?? "",
            ]),
          });
        });

      return {
        results,
        costUsd: Number(
          (this.estimatedCostPerSearchUsd * attempts).toFixed(6),
        ),
        warnings: results.length === 0 ? ["exa_empty_results"] : [],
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
        costUsd: Number(
          (this.estimatedCostPerSearchUsd * attempts).toFixed(6),
        ),
        warnings: [`exa_error:${msg}`, `billing:${billingHint}`],
        attempts,
        billingHint,
      };
    }
  }
}
