import {
  assertSafeOutboundUrl,
  DEFAULT_SECURITY_POLICY,
} from "@signal/domain";

/**
 * Hardened fetch helper for research providers.
 * Aligns with Phase 4 security policy + Agent 1 feed SSRF patterns
 * (`assertSafeOutboundUrl`, redirect checks). Full shared `guardedFetch`
 * extraction remains Agent 5 tip-integration coordination with Agent 1.
 *
 * Callers must still gate paid network / budgets before invoking.
 */

export class ResearchHttpError extends Error {
  readonly status?: number;
  readonly code:
    | "timeout"
    | "http"
    | "network"
    | "parse"
    | "ssrf"
    | "oversized"
    | "redirect";

  constructor(
    message: string,
    code: ResearchHttpError["code"],
    status?: number,
  ) {
    super(message);
    this.name = "ResearchHttpError";
    this.code = code;
    this.status = status;
  }
}

export type FetchLike = typeof fetch;

export interface FetchJsonOptions {
  timeoutMs?: number;
  fetchImpl?: FetchLike;
  /** Max response body bytes (default: security policy 2MB). */
  maxResponseBytes?: number;
  /** Max redirects to follow manually (default: policy maxRedirects). */
  maxRedirects?: number;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}

const DEFAULT_MAX_BYTES = DEFAULT_SECURITY_POLICY.maxResponseBytes;
const DEFAULT_MAX_REDIRECTS = DEFAULT_SECURITY_POLICY.maxRedirects;

async function readBodyCapped(
  res: Response,
  maxBytes: number,
): Promise<string> {
  const lenHeader = res.headers.get("content-length");
  if (lenHeader) {
    const declared = Number(lenHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new ResearchHttpError(
        `Response Content-Length ${declared} exceeds max ${maxBytes}`,
        "oversized",
      );
    }
  }
  const reader = res.body?.getReader();
  if (!reader) {
    const text = await res.text();
    if (new TextEncoder().encode(text).length > maxBytes) {
      throw new ResearchHttpError(
        `Response body exceeds max ${maxBytes} bytes`,
        "oversized",
      );
    }
    return text;
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          /* ignore */
        }
        throw new ResearchHttpError(
          `Response body exceeds max ${maxBytes} bytes`,
          "oversized",
        );
      }
      chunks.push(value);
    }
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder().decode(merged);
}

/**
 * Safe JSON GET/POST with SSRF gate, manual redirect limits, and size cap.
 */
export async function fetchJson<T>(
  url: string,
  init: FetchJsonOptions = {},
): Promise<T> {
  const timeoutMs = init.timeoutMs ?? 15_000;
  const fetchImpl = init.fetchImpl ?? fetch;
  const maxBytes = init.maxResponseBytes ?? DEFAULT_MAX_BYTES;
  const maxRedirects = init.maxRedirects ?? DEFAULT_MAX_REDIRECTS;

  let current = url;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const safe = assertSafeOutboundUrl(current);
    if (!safe.ok) {
      throw new ResearchHttpError(
        `Blocked URL: ${safe.reason ?? "ssrf"}`,
        "ssrf",
      );
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(current, {
        method: init.method ?? "GET",
        headers: init.headers,
        body: init.body,
        signal: controller.signal,
        redirect: "manual",
      });

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc) {
          throw new ResearchHttpError(
            `Redirect ${res.status} without Location`,
            "redirect",
            res.status,
          );
        }
        if (hop >= maxRedirects) {
          throw new ResearchHttpError(
            `Exceeded max redirects (${maxRedirects})`,
            "redirect",
            res.status,
          );
        }
        try {
          current = new URL(loc, current).toString();
        } catch {
          throw new ResearchHttpError(
            `Invalid redirect Location: ${loc}`,
            "redirect",
            res.status,
          );
        }
        continue;
      }

      const bodyText = await readBodyCapped(res, maxBytes);
      if (!res.ok) {
        throw new ResearchHttpError(
          `HTTP ${res.status}: ${bodyText.slice(0, 200)}`,
          "http",
          res.status,
        );
      }
      try {
        return JSON.parse(bodyText) as T;
      } catch {
        throw new ResearchHttpError("Failed to parse JSON response", "parse");
      }
    } catch (err) {
      if (err instanceof ResearchHttpError) throw err;
      if (err instanceof Error && err.name === "AbortError") {
        throw new ResearchHttpError(
          `Request timed out after ${timeoutMs}ms`,
          "timeout",
        );
      }
      throw new ResearchHttpError(
        err instanceof Error ? err.message : String(err),
        "network",
      );
    } finally {
      clearTimeout(timer);
    }
  }

  throw new ResearchHttpError(
    `Exceeded max redirects (${maxRedirects})`,
    "redirect",
  );
}

export class ResearchRetryExhaustedError extends Error {
  readonly attempts: number;
  readonly cause: unknown;

  constructor(attempts: number, cause: unknown) {
    const msg = cause instanceof Error ? cause.message : String(cause);
    super(msg);
    this.name = "ResearchRetryExhaustedError";
    this.attempts = attempts;
    this.cause = cause;
  }
}

export async function withRetries<T>(
  fn: () => Promise<T>,
  opts: {
    maxRetries: number;
    /** Hard cap on attempts regardless of maxRetries (default 3). */
    hardMaxAttempts?: number;
    retryOn?: (err: unknown) => boolean;
  },
): Promise<{ value: T; attempts: number }> {
  const hardMax = opts.hardMaxAttempts ?? 3;
  const attemptsAllowed = Math.min(
    hardMax,
    Math.max(1, opts.maxRetries + 1),
  );
  let last: unknown;
  for (let i = 0; i < attemptsAllowed; i++) {
    try {
      const value = await fn();
      return { value, attempts: i + 1 };
    } catch (err) {
      last = err;
      const attempts = i + 1;
      const retry =
        i < attemptsAllowed - 1 &&
        (opts.retryOn
          ? opts.retryOn(err)
          : err instanceof ResearchHttpError &&
            (err.code === "timeout" ||
              err.code === "network" ||
              (err.status !== undefined && err.status >= 500)));
      if (!retry) {
        throw new ResearchRetryExhaustedError(attempts, err);
      }
    }
  }
  throw new ResearchRetryExhaustedError(attemptsAllowed, last);
}
