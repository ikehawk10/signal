import {
  assertSafeOutboundUrl,
  canonicalizeUrl,
  contentHash,
  type CoverageMode,
  type NormalizedArticle,
} from "@signal/domain";
import { assessArticleQuality } from "./quality.js";
import {
  enabledRssFeeds,
  type SourceRegistryEntry,
} from "./registry.js";
import { fetchRssFeed } from "./rss.js";

export interface SourceHealth {
  name: string;
  ok: boolean;
  latencyMs?: number;
  error?: string;
  coverageMode?: CoverageMode;
  articles?: number;
  rejected?: number;
  consecutiveFailures?: number;
  lastSuccessAt?: string;
  freshnessHoursP50?: number;
  sourceCategory?: string[];
}

export interface IngestBounds {
  concurrency?: number;
  maxArticlesPerFeed?: number;
  maxRetries?: number;
  baseBackoffMs?: number;
}

export interface RegistryIngestResult {
  articles: NormalizedArticle[];
  rejected: NormalizedArticle[];
  health: SourceHealth[];
  warnings: string[];
  stats: {
    seen: number;
    accepted: number;
    rejected: number;
    deduped: number;
  };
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

function median(values: number[]): number | undefined {
  if (!values.length) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1]! + sorted[mid]!) / 2
    : sorted[mid];
}

/**
 * Concurrent bounded ingest over the curated registry (or DB-provided feed list).
 * Never fetches arbitrary user URLs — SSRF-checked allowlisted feeds only.
 * Never invents articles when a feed fails. One failed feed never aborts the run.
 * Fixtures are not fetched here.
 */
export async function ingestRegistry(
  feeds: SourceRegistryEntry[] = enabledRssFeeds(),
  bounds: IngestBounds = {},
): Promise<RegistryIngestResult> {
  const concurrency = bounds.concurrency ?? 3;
  const maxArticlesPerFeed = bounds.maxArticlesPerFeed ?? 25;
  const maxRetries = bounds.maxRetries ?? 2;
  const baseBackoffMs = bounds.baseBackoffMs ?? 400;
  const warnings: string[] = [];
  const health: SourceHealth[] = [];
  const articles: NormalizedArticle[] = [];
  const rejectedArticles: NormalizedArticle[] = [];
  const seenCanonical = new Set<string>();
  let seen = 0;
  let deduped = 0;

  const rssFeeds = feeds.filter(
    (f) => f.kind === "rss" && f.url && f.enabledByDefault !== false,
  );
  const skippedFixtures = feeds.filter((f) => f.kind === "fixture");
  if (skippedFixtures.length) {
    warnings.push(
      `Skipped ${skippedFixtures.length} fixture registry entr${skippedFixtures.length === 1 ? "y" : "ies"} in live ingest (corpus isolation).`,
    );
  }
  for (const disabled of feeds.filter(
    (f) => f.kind === "rss" && f.enabledByDefault === false,
  )) {
    health.push({
      name: disabled.name,
      ok: false,
      error: disabled.disabledReason ?? "Feed disabled in registry",
      coverageMode: disabled.coverageMode,
      articles: 0,
      sourceCategory: disabled.categories,
    });
    warnings.push(
      `${disabled.name}: disabled — ${disabled.disabledReason ?? "not enabled"}. No articles fabricated.`,
    );
  }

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
          sourceCategory: feed.categories,
        } satisfies SourceHealth,
        articles: [] as NormalizedArticle[],
        rejected: [] as NormalizedArticle[],
        warnings: [`SSRF guard blocked ${feed.name}: ${safe.reason}`],
        seen: 0,
        deduped: 0,
      };
    }

    const started = Date.now();
    const retried = await withRetries(
      async () =>
        fetchRssFeed(url, {
          publisherHint: feed.publisher || feed.name,
        }),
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
          sourceCategory: feed.categories,
          consecutiveFailures: 1,
        } satisfies SourceHealth,
        articles: [] as NormalizedArticle[],
        rejected: [] as NormalizedArticle[],
        warnings: [retried.error ?? `Failed ${feed.name}`],
        seen: 0,
        deduped: 0,
      };
    }

    const fetched = retried.value;
    if (fetched.articles.length === 0) {
      const failMsg =
        fetched.warnings[0] ??
        `RSS returned zero items for ${feed.name} (${url})`;
      return {
        health: {
          name: feed.name,
          ok: false,
          latencyMs,
          error: failMsg,
          coverageMode: feed.coverageMode,
          articles: 0,
          sourceCategory: feed.categories,
          consecutiveFailures: 1,
        } satisfies SourceHealth,
        articles: [] as NormalizedArticle[],
        rejected: [] as NormalizedArticle[],
        warnings: fetched.warnings.length ? fetched.warnings : [failMsg],
        seen: 0,
        deduped: 0,
      };
    }

    const mapped: NormalizedArticle[] = [];
    const rejected: NormalizedArticle[] = [];
    let localSeen = 0;
    let localDeduped = 0;
    const freshnessSamples: number[] = [];

    for (const a of fetched.articles.slice(0, maxArticlesPerFeed)) {
      localSeen += 1;
      const canonicalUrl = canonicalizeUrl(a.url);
      if (seenCanonical.has(canonicalUrl)) {
        localDeduped += 1;
        continue;
      }
      seenCanonical.add(canonicalUrl);

      const quality = assessArticleQuality({
        title: a.title,
        snippet: a.snippet,
        publishedAt: a.publishedAt,
        coverageMode: feed.coverageMode,
      });
      if (feed.coverageMode === "full") {
        warnings.push(
          `${feed.name}: registry requested full coverage but Signal refuses paywall/full-body fetch; stored as ${quality.coverageMode}.`,
        );
      }

      const fresh = freshnessHours(a.publishedAt);
      if (fresh != null) freshnessSamples.push(fresh);

      const article: NormalizedArticle = {
        ...a,
        publisher: feed.publisher || a.publisher,
        canonicalUrl,
        topics: a.topics.length ? a.topics : feed.topics,
        coverageMode: quality.coverageMode,
        freshnessHours: fresh,
        completeness: quality.completeness,
        qualityScore: quality.qualityScore,
        rejected: quality.rejected,
        rejectReason: quality.rejectReason,
        provenance: {
          feedId: feed.id,
          feedName: feed.name,
          fetchedAt: new Date().toISOString(),
          licenseNotes: feed.licenseNotes,
          sourceCategory: feed.categories,
          region: feed.region,
          coverageLimitations: feed.coverageLimitations,
        },
        contentHash: contentHash([canonicalUrl, a.title, a.snippet]),
        isFixture: false,
      };

      if (quality.rejected) {
        rejected.push(article);
        continue;
      }
      mapped.push(article);
    }

    return {
      health: {
        name: feed.name,
        ok: true,
        latencyMs,
        coverageMode: feed.coverageMode === "full" ? "excerpt" : feed.coverageMode,
        articles: mapped.length,
        rejected: rejected.length,
        lastSuccessAt: new Date().toISOString(),
        consecutiveFailures: 0,
        freshnessHoursP50: median(freshnessSamples),
        sourceCategory: feed.categories,
      } satisfies SourceHealth,
      articles: mapped,
      rejected,
      warnings: fetched.warnings,
      seen: localSeen,
      deduped: localDeduped,
    };
  });

  for (const r of results) {
    health.push(r.health);
    warnings.push(...r.warnings);
    articles.push(...r.articles);
    rejectedArticles.push(...r.rejected);
    seen += r.seen;
    deduped += r.deduped;
  }

  for (const a of articles) {
    if (a.isFixture) {
      a.isFixture = false;
      warnings.push(
        `Stripped isFixture from live article ${a.canonicalUrl ?? a.url} (corpus isolation).`,
      );
    }
  }

  // Partial source failure must never block returning successful feeds.
  const failed = health.filter((h) => !h.ok).length;
  if (failed && articles.length) {
    warnings.push(
      `${failed} source(s) unavailable; continuing edition with ${articles.length} accepted article(s) from healthy feeds.`,
    );
  }

  return {
    articles,
    rejected: rejectedArticles,
    health,
    warnings,
    stats: {
      seen,
      accepted: articles.length,
      rejected: rejectedArticles.length,
      deduped,
    },
  };
}
