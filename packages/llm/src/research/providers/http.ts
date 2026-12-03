/**
 * Minimal fetch helper for research providers.
 * Callers must gate paid network before invoking.
 */

export class ResearchHttpError extends Error {
  readonly status?: number;
  readonly code: "timeout" | "http" | "network" | "parse";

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

export async function fetchJson<T>(
  url: string,
  init: RequestInit & { timeoutMs?: number; fetchImpl?: FetchLike },
): Promise<T> {
  const { timeoutMs = 15_000, fetchImpl = fetch, ...rest } = init;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      ...rest,
      signal: controller.signal,
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new ResearchHttpError(
        `HTTP ${res.status}: ${body.slice(0, 200)}`,
        "http",
        res.status,
      );
    }
    try {
      return (await res.json()) as T;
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

export async function withRetries<T>(
  fn: () => Promise<T>,
  opts: { maxRetries: number; retryOn?: (err: unknown) => boolean },
): Promise<T> {
  let last: unknown;
  const attempts = Math.max(1, opts.maxRetries + 1);
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      last = err;
      const retry =
        i < attempts - 1 &&
        (opts.retryOn
          ? opts.retryOn(err)
          : err instanceof ResearchHttpError &&
            (err.code === "timeout" ||
              err.code === "network" ||
              (err.status !== undefined && err.status >= 500)));
      if (!retry) throw err;
    }
  }
  throw last;
}
