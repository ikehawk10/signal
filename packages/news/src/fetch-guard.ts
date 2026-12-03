import { assertSafeOutboundUrl } from "@signal/domain";

/**
 * Hardened outbound fetch for RSS / GDELT.
 * - Timeout via AbortController
 * - Manual redirect following with per-hop SSRF checks
 * - Bounded response body size
 * - Never follows to private/link-local destinations
 */

export const DEFAULT_FETCH_TIMEOUT_MS = 12_000;
export const DEFAULT_MAX_REDIRECTS = 3;
export const DEFAULT_MAX_RESPONSE_BYTES = 2_000_000;

export interface GuardedFetchOptions {
  timeoutMs?: number;
  maxRedirects?: number;
  maxResponseBytes?: number;
  headers?: Record<string, string>;
  fetchImpl?: typeof fetch;
  /** When true, do not follow redirects (used by unit tests). */
  redirect?: "manual" | "error";
}

export type GuardedFetchResult =
  | {
      ok: true;
      status: number;
      url: string;
      body: string;
      bytes: number;
      redirectCount: number;
    }
  | {
      ok: false;
      status?: number;
      url: string;
      error: string;
      redirectCount: number;
    };

function hostLooksPrivate(hostname: string): boolean {
  const check = assertSafeOutboundUrl(`https://${hostname}/`);
  return !check.ok;
}

/**
 * Resolve Location against the previous request URL and validate the destination.
 */
export function resolveAndValidateRedirect(
  fromUrl: string,
  locationHeader: string | null,
): { ok: true; url: string } | { ok: false; reason: string } {
  if (!locationHeader || !locationHeader.trim()) {
    return { ok: false, reason: "Missing Location header on redirect" };
  }
  let next: URL;
  try {
    next = new URL(locationHeader, fromUrl);
  } catch {
    return { ok: false, reason: `Invalid redirect Location: ${locationHeader}` };
  }
  const safe = assertSafeOutboundUrl(next.toString());
  if (!safe.ok) {
    return {
      ok: false,
      reason: `Unsafe redirect destination: ${safe.reason ?? next.hostname}`,
    };
  }
  if (hostLooksPrivate(next.hostname)) {
    return { ok: false, reason: `Blocked private redirect host ${next.hostname}` };
  }
  return { ok: true, url: next.toString() };
}

async function readBodyBounded(
  res: Response,
  maxBytes: number,
): Promise<{ ok: true; body: string; bytes: number } | { ok: false; error: string }> {
  // Prefer content-length when present.
  const cl = res.headers.get("content-length");
  if (cl) {
    const n = Number(cl);
    if (Number.isFinite(n) && n > maxBytes) {
      return {
        ok: false,
        error: `Response Content-Length ${n} exceeds max ${maxBytes} bytes`,
      };
    }
  }
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.byteLength > maxBytes) {
    return {
      ok: false,
      error: `Response body ${buf.byteLength} exceeds max ${maxBytes} bytes`,
    };
  }
  return {
    ok: true,
    body: new TextDecoder("utf-8", { fatal: false }).decode(buf),
    bytes: buf.byteLength,
  };
}

/**
 * Fetch with SSRF-safe redirect handling and size bounds.
 */
export async function guardedFetch(
  url: string,
  opts: GuardedFetchOptions = {},
): Promise<GuardedFetchResult> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS;
  const maxRedirects = opts.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const maxBytes = opts.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
  const fetchImpl = opts.fetchImpl ?? fetch;

  const initial = assertSafeOutboundUrl(url);
  if (!initial.ok) {
    return {
      ok: false,
      url,
      error: `SSRF blocked: ${initial.reason}`,
      redirectCount: 0,
    };
  }

  let current = url;
  let redirectCount = 0;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(current, {
        signal: controller.signal,
        headers: opts.headers,
        redirect: "manual",
      });

      if (res.status >= 300 && res.status < 400) {
        if (redirectCount >= maxRedirects) {
          return {
            ok: false,
            status: res.status,
            url: current,
            error: `Too many redirects (max ${maxRedirects})`,
            redirectCount,
          };
        }
        const next = resolveAndValidateRedirect(
          current,
          res.headers.get("location"),
        );
        if (!next.ok) {
          return {
            ok: false,
            status: res.status,
            url: current,
            error: next.reason,
            redirectCount,
          };
        }
        current = next.url;
        redirectCount += 1;
        continue;
      }

      if (!res.ok) {
        return {
          ok: false,
          status: res.status,
          url: current,
          error: `HTTP ${res.status}`,
          redirectCount,
        };
      }

      const body = await readBodyBounded(res, maxBytes);
      if (!body.ok) {
        return {
          ok: false,
          status: res.status,
          url: current,
          error: body.error,
          redirectCount,
        };
      }

      return {
        ok: true,
        status: res.status,
        url: current,
        body: body.body,
        bytes: body.bytes,
        redirectCount,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        url: current,
        error: message,
        redirectCount,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    ok: false,
    url: current,
    error: `Too many redirects (max ${maxRedirects})`,
    redirectCount,
  };
}
