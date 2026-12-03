import {
  assertSafeOutboundUrl,
  canonicalizeUrl,
  contentHash,
  gateRetrievalUrl,
  type DiscoveryAdapter,
  type DiscoveryAdapterHealth,
  type DiscoveryCandidate,
  type NormalizedArticle,
} from "@signal/domain";

/**
 * GDELT DOC 2.0 discovery adapter (free, no API key).
 * Discovery-only — results are not verified factual claims.
 *
 * Endpoint: https://api.gdeltproject.org/api/v2/doc/doc
 * Guidance: ≤1 request / 5s; maxrecords ≤250; timespan ≥15min.
 */

export const GDELT_DOC_ENDPOINT =
  "https://api.gdeltproject.org/api/v2/doc/doc";

/** Minimum spacing between live GDELT calls (ms). */
export const GDELT_MIN_INTERVAL_MS = 5_000;

export interface GdeltArticle {
  url: string;
  title: string;
  seendate?: string;
  domain?: string;
  language?: string;
  sourcecountry?: string;
  socialimage?: string;
  url_mobile?: string;
}

export interface GdeltDiscoverOptions {
  query?: string;
  since?: string;
  until?: string;
  timespan?: string;
  limit?: number;
  sort?: "DateDesc" | "DateAsc" | "ToneDesc" | "ToneAsc" | "HybridRel";
  timeoutMs?: number;
  /** Injected clock/sleep for tests. */
  sleep?: (ms: number) => Promise<void>;
  fetchImpl?: typeof fetch;
}

let lastGdeltCallAt = 0;

export function resetGdeltRateLimitState(): void {
  lastGdeltCallAt = 0;
}

function parseGdeltSeenDate(seendate?: string): string | undefined {
  if (!seendate) return undefined;
  // Formats: 20260318T120000Z or ISO
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(seendate);
  if (m) {
    const iso = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`;
    const d = new Date(iso);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  const d = new Date(seendate);
  if (!Number.isNaN(d.getTime())) return d.toISOString();
  return undefined;
}

function toYyyymmddhhmmss(iso: string): string | undefined {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return undefined;
  const p = (n: number) => String(n).padStart(2, "0");
  return (
    `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}` +
    `${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}`
  );
}

export function buildGdeltDocUrl(opts: GdeltDiscoverOptions = {}): string {
  const params = new URLSearchParams();
  params.set("query", opts.query ?? "sourcelang:english");
  params.set("mode", "ArtList");
  params.set("format", "json");
  const limit = Math.max(1, Math.min(opts.limit ?? 50, 250));
  params.set("maxrecords", String(limit));
  params.set("sort", opts.sort ?? "DateDesc");

  if (opts.since || opts.until) {
    if (opts.since) {
      const start = toYyyymmddhhmmss(opts.since);
      if (start) params.set("startdatetime", start);
    }
    if (opts.until) {
      const end = toYyyymmddhhmmss(opts.until);
      if (end) params.set("enddatetime", end);
    }
  } else {
    params.set("timespan", opts.timespan ?? "24h");
  }

  return `${GDELT_DOC_ENDPOINT}?${params.toString()}`;
}

export function normalizeGdeltArticles(
  articles: GdeltArticle[],
  retrievedAt = new Date().toISOString(),
): { candidates: DiscoveryCandidate[]; warnings: string[] } {
  const warnings: string[] = [];
  const candidates: DiscoveryCandidate[] = [];
  const seen = new Set<string>();

  for (const a of articles) {
    if (!a?.title?.trim() || !a?.url?.trim()) continue;
    const gate = gateRetrievalUrl(a.url);
    if (!gate.allowed) {
      warnings.push(
        `GDELT skipped unsafe URL (${gate.reasons.join("; ") || "blocked"})`,
      );
      continue;
    }
    let canonical: string;
    try {
      canonical = canonicalizeUrl(a.url);
    } catch {
      warnings.push(`GDELT skipped bad URL: ${a.url}`);
      continue;
    }
    if (seen.has(canonical)) continue;
    seen.add(canonical);

    const publishedAt = parseGdeltSeenDate(a.seendate);
    const publisher = a.domain?.trim() || "GDELT";
    const language = (a.language || "English").toLowerCase().startsWith("eng")
      ? "en"
      : (a.language || "en").slice(0, 16).toLowerCase();

    candidates.push({
      externalId: `gdelt:${canonical}`,
      url: canonical,
      canonicalUrl: canonical,
      title: a.title.trim(),
      snippet: "",
      publisher,
      sourceId: "gdelt-doc",
      publishedAt,
      retrievedAt,
      language,
      coverageMode: "headline",
      topics: ["world"],
      geographicHints: a.sourcecountry ? [a.sourcecountry] : [],
      isFixture: false,
      provenance: {
        adapter: "gdelt",
        rawRef: a.seendate,
        attribution:
          "GDELT DOC 2.0 discovery only — not a verified factual claim. Cite GDELT Project.",
      },
    });
  }

  return { candidates, warnings };
}

export function discoveryCandidateToArticle(
  c: DiscoveryCandidate,
): NormalizedArticle {
  const url = c.canonicalUrl ?? c.url;
  return {
    externalId: c.externalId,
    url,
    canonicalUrl: url,
    title: c.title,
    snippet: c.snippet,
    publisher: c.publisher,
    publishedAt: c.publishedAt,
    language: c.language,
    topics: c.topics,
    contentHash: contentHash([url, c.title, c.snippet]),
    coverageMode: c.coverageMode,
    freshnessHours: c.publishedAt
      ? Math.max(
          0,
          (Date.now() - new Date(c.publishedAt).getTime()) / 3_600_000,
        )
      : undefined,
    rejected: false,
    provenance: {
      feedId: c.sourceId,
      feedName: `GDELT (${c.publisher})`,
      fetchedAt: c.retrievedAt,
      licenseNotes:
        c.provenance?.attribution ??
        "GDELT discovery metadata; not verified claims.",
      sourceCategory: ["global"],
      region: c.geographicHints[0],
      coverageLimitations:
        "Headline/discovery metadata from GDELT — not independent corroboration or verified facts.",
    },
    rawPayload: {
      adapter: "gdelt",
      discoveryOnly: true,
      geographicHints: c.geographicHints,
    },
    isFixture: c.isFixture,
  };
}

async function respectRateLimit(
  sleep: (ms: number) => Promise<void>,
): Promise<void> {
  const now = Date.now();
  const wait = lastGdeltCallAt + GDELT_MIN_INTERVAL_MS - now;
  if (wait > 0) await sleep(wait);
  lastGdeltCallAt = Date.now();
}

export async function fetchGdeltArtList(
  opts: GdeltDiscoverOptions = {},
): Promise<{
  articles: GdeltArticle[];
  warnings: string[];
  rateLimited: boolean;
  latencyMs: number;
}> {
  const warnings: string[] = [];
  const sleep =
    opts.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const fetchImpl = opts.fetchImpl ?? fetch;
  const url = buildGdeltDocUrl(opts);
  const safe = assertSafeOutboundUrl(url);
  if (!safe.ok) {
    return {
      articles: [],
      warnings: [`GDELT SSRF blocked: ${safe.reason}`],
      rateLimited: false,
      latencyMs: 0,
    };
  }

  await respectRateLimit(sleep);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 15_000);
  const started = Date.now();
  try {
    const res = await fetchImpl(url, {
      signal: controller.signal,
      headers: {
        "User-Agent": "SignalNewsBot/0.2 (+local; GDELT discovery)",
        Accept: "application/json, text/plain, */*",
      },
      redirect: "follow",
    });
    const latencyMs = Date.now() - started;
    if (res.status === 429) {
      return {
        articles: [],
        warnings: ["GDELT rate limited (429)"],
        rateLimited: true,
        latencyMs,
      };
    }
    if (!res.ok) {
      return {
        articles: [],
        warnings: [`GDELT fetch failed ${res.status}`],
        rateLimited: false,
        latencyMs,
      };
    }
    const text = await res.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      // GDELT sometimes returns plain-text query errors with 200.
      return {
        articles: [],
        warnings: [
          `GDELT non-JSON response: ${text.slice(0, 160).replace(/\s+/g, " ")}`,
        ],
        rateLimited: false,
        latencyMs,
      };
    }
    const articles = Array.isArray((parsed as { articles?: unknown }).articles)
      ? ((parsed as { articles: GdeltArticle[] }).articles ?? [])
      : [];
    return { articles, warnings, rateLimited: false, latencyMs };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      articles: [],
      warnings: [`GDELT error: ${message}`],
      rateLimited: false,
      latencyMs: Date.now() - started,
    };
  } finally {
    clearTimeout(timer);
  }
}

export function createGdeltDiscoveryAdapter(
  defaults: GdeltDiscoverOptions = {},
): DiscoveryAdapter {
  return {
    id: "gdelt-doc",
    kind: "gdelt",
    async health(): Promise<DiscoveryAdapterHealth> {
      const checkedAt = new Date().toISOString();
      const result = await fetchGdeltArtList({
        ...defaults,
        query: defaults.query ?? "sourcelang:english",
        timespan: "15min",
        limit: 1,
      });
      return {
        adapterId: "gdelt-doc",
        ok: result.articles.length > 0 && !result.rateLimited,
        latencyMs: result.latencyMs,
        error: result.warnings[0],
        articlesReturned: result.articles.length,
        rateLimited: result.rateLimited,
        checkedAt,
      };
    },
    async discover(input) {
      if (input.allowPaid) {
        // GDELT is free; ignore paid flag but never route to a paid mirror.
      }
      const fetched = await fetchGdeltArtList({
        ...defaults,
        since: input.since ?? defaults.since,
        until: input.until ?? defaults.until,
        limit: input.limit ?? defaults.limit ?? 50,
      });
      const { candidates, warnings } = normalizeGdeltArticles(fetched.articles);
      return {
        candidates,
        warnings: [...fetched.warnings, ...warnings],
        costUsd: 0,
      };
    },
  };
}
