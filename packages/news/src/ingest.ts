import {
  assertSafeOutboundUrl,
  canonicalizeUrl,
  contentHash,
  type CoverageMode,
  type NormalizedArticle,
} from "@signal/domain";
import { fetchRssFeed } from "./rss.js";
import { SOURCE_REGISTRY, type SourceRegistryEntry } from "./registry.js";

export interface SourceHealth {
  name: string;
  ok: boolean;
  latencyMs?: number;
  error?: string;
  coverageMode?: CoverageMode;
  articles?: number;
}

export interface IngestBounds {
  concurrency?: number;
  maxArticlesPerFeed?: number;
  maxRetries?: number;
  baseBackoffMs?: number;
}

export interface RegistryIngestResult {
  articles: NormalizedArticle[];
  health: SourceHealth[];
  warnings: string[];
}

async function sleep(ms: number) {
  await new Promise((r) => setTimeout(r, ms));
}

async function withRetries<T>(
  fn: () => Promise<T>,
  opts: { maxRetries: number; baseBackoffMs: number; label: string },
): Promise<{ value?: T; error?: string; attempts: number }> {
  let lastError = "";
  for (let attempt = 0; attempt <= opts.maxRetries; attempt++) {
    try {
      const value = await fn();
      return { value, attempts: attempt + 1 };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      if (attempt < opts.maxRetries) {
        await sleep(opts.baseBackoffMs * 2 ** attempt);
      }
    }
  }
  return { error: `${opts.label}: ${lastError}`, attempts: opts.maxRetries + 1 };
}

async function mapPool<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const current = idx++;
      results[current] = await fn(items[current]!);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, () => worker()),
  );
  return results;
}

function freshnessHours(publishedAt?: string): number | undefined {
  if (!publishedAt) return undefined;
  const t = new Date(publishedAt).getTime();
  if (Number.isNaN(t)) return undefined;
  return Math.max(0, (Date.now() - t) / 3_600_000);
}

/**
 * Concurrent bounded ingest over the curated registry (or DB-provided feed list).
 * Never fetches arbitrary user URLs — SSRF-checked allowlisted feeds only.
 */
export async function ingestRegistry(
  feeds: SourceRegistryEntry[] = SOURCE_REGISTRY.filter(
    (f) => f.kind === "rss" && f.enabledByDefault,
  ),
  bounds: IngestBounds = {},
): Promise<RegistryIngestResult> {
  const concurrency = bounds.concurrency ?? 3;
  const maxArticlesPerFeed = bounds.maxArticlesPerFeed ?? 25;
  const maxRetries = bounds.maxRetries ?? 2;
  const baseBackoffMs = bounds.baseBackoffMs ?? 400;
  const warnings: string[] = [];
  const health: SourceHealth[] = [];
  const articles: NormalizedArticle[] = [];
  const seenCanonical = new Set<string>();

  const rssFeeds = feeds.filter((f) => f.kind === "rss" && f.url);

  const results = await mapPool(rssFeeds, concurrency, async (feed) => {
    const url = feed.url!;
    const safe = assertSafeOutboundUrl(url);
    if (!safe.ok) {
      return {
        health: {
          name: feed.name,
          ok: false,
          error: safe.reason,
          coverageMode: feed.coverageMode,
        } satisfies SourceHealth,
        articles: [] as NormalizedArticle[],
        warnings: [`SSRF guard blocked ${feed.name}: ${safe.reason}`],
      };
    }

    const started = Date.now();
    const retried = await withRetries(
      async () => fetchRssFeed(url, { publisherHint: feed.name }),
      { maxRetries, baseBackoffMs, label: feed.name },
    );
    const latencyMs = Date.now() - started;

    if (retried.error || !retried.value) {
      return {
        health: {
          name: feed.name,
          ok: false,
          latencyMs,
          error: retried.error ?? "unknown",
          coverageMode: feed.coverageMode,
        } satisfies SourceHealth,
        articles: [] as NormalizedArticle[],
        warnings: [retried.error ?? `Failed ${feed.name}`],
      };
    }

    const fetched = retried.value;
    // fetchRssFeed does not throw on HTTP 404 — empty + warnings must count as failure.
    // Never fabricate articles to fill gaps (Phase 3 trust contract).
    if (!fetched.articles.length) {
      const err =
        fetched.warnings[0] ??
        `${feed.name}: feed returned zero articles (possible broken endpoint)`;
      const annotated = feed.operationalNotes
        ? `${err} | ops: ${feed.operationalNotes}`
        : err;
      return {
        health: {
          name: feed.name,
          ok: false,
          latencyMs,
          error: annotated,
          coverageMode: feed.coverageMode,
          articles: 0,
        } satisfies SourceHealth,
        articles: [] as NormalizedArticle[],
        warnings: [annotated, ...fetched.warnings.slice(1)],
      };
    }

    const mapped: NormalizedArticle[] = [];
    for (const a of fetched.articles.slice(0, maxArticlesPerFeed)) {
      const canonicalUrl = canonicalizeUrl(a.url);
      if (seenCanonical.has(canonicalUrl)) continue;
      seenCanonical.add(canonicalUrl);
      // RSS never yields licensed full text here — force excerpt/headline.
      const coverageMode: CoverageMode =
        a.snippet.trim().length > 0 ? "excerpt" : "headline";
      if (feed.coverageMode === "full") {
        warnings.push(
          `${feed.name}: registry requested full coverage but Signal refuses paywall/full-body fetch; stored as ${coverageMode}.`,
        );
      }
      mapped.push({
        ...a,
        canonicalUrl,
        topics: a.topics.length ? a.topics : feed.topics,
        coverageMode,
        freshnessHours: freshnessHours(a.publishedAt),
        provenance: {
          feedId: feed.id,
          feedName: feed.name,
          fetchedAt: new Date().toISOString(),
          licenseNotes: feed.licenseNotes,
        },
        contentHash: contentHash([canonicalUrl, a.title, a.snippet]),
        isFixture: false,
      });
    }

    return {
      health: {
        name: feed.name,
        ok: true,
        latencyMs,
        coverageMode: feed.coverageMode === "full" ? "excerpt" : feed.coverageMode,
        articles: mapped.length,
      } satisfies SourceHealth,
      articles: mapped,
      warnings: fetched.warnings,
    };
  });

  for (const r of results) {
    health.push(r.health);
    warnings.push(...r.warnings);
    articles.push(...r.articles);
  }

  return { articles, health, warnings };
}
