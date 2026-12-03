import type {
  DiscoveryAdapter,
  DiscoveryAdapterHealth,
  DiscoveryCandidate,
  DiscoveryFunnelSnapshot,
  NormalizedArticle,
} from "@signal/domain";
import { acquireFromFeedFields } from "./acquisition.js";
import {
  createGdeltDiscoveryAdapter,
  discoveryCandidateToArticle,
  type GdeltDiscoverOptions,
} from "./gdelt.js";
import {
  enabledRssFeeds,
  listPublisherRegistry,
  type SourceRegistryEntry,
} from "./registry.js";
import { ingestRegistry, type RegistryIngestResult } from "./ingest.js";

export interface DiscoveryRunResult {
  candidates: DiscoveryCandidate[];
  articles: NormalizedArticle[];
  rejected: NormalizedArticle[];
  funnel: DiscoveryFunnelSnapshot;
  adapterHealth: DiscoveryAdapterHealth[];
  ingest: RegistryIngestResult | null;
  warnings: string[];
}

export interface DiscoveryRunOptions {
  /** RSS registry feeds (defaults to enabledRssFeeds). */
  feeds?: SourceRegistryEntry[];
  /** Include GDELT DOC adapter (default false — opt-in; free but rate-limited). */
  enableGdelt?: boolean;
  gdeltLimit?: number;
  gdeltQuery?: string;
  /** Extra GDELT fetch options (tests may inject fetchImpl / sleep). */
  gdeltOptions?: GdeltDiscoverOptions;
  adapters?: DiscoveryAdapter[];
  ingestBounds?: {
    concurrency?: number;
    maxArticlesPerFeed?: number;
    maxRetries?: number;
  };
}

function articleToCandidate(
  a: NormalizedArticle,
  sourceId: string,
): DiscoveryCandidate {
  return {
    externalId: a.externalId,
    url: a.url,
    canonicalUrl: a.canonicalUrl ?? a.url,
    title: a.title,
    snippet: a.snippet,
    publisher: a.publisher,
    sourceId,
    publishedAt: a.publishedAt,
    retrievedAt: a.provenance?.fetchedAt ?? new Date().toISOString(),
    language: a.language,
    coverageMode: a.coverageMode,
    topics: a.topics,
    geographicHints: a.provenance?.region ? [a.provenance.region] : [],
    isFixture: a.isFixture,
    provenance: {
      adapter: "rss",
      attribution: a.provenance?.licenseNotes,
    },
  };
}

/**
 * Apply acquisition-tier capping using registry retrieval permissions.
 * Operates on already-fetched feed fields — never paywall-bypasses.
 */
export function applyAcquisitionTiers(
  articles: NormalizedArticle[],
  feeds: SourceRegistryEntry[],
): { articles: NormalizedArticle[]; warnings: string[] } {
  const byId = new Map(feeds.map((f) => [f.id, f]));
  const warnings: string[] = [];
  const out: NormalizedArticle[] = [];

  for (const a of articles) {
    const feed = a.provenance?.feedId
      ? byId.get(a.provenance.feedId)
      : undefined;
    const acquired = acquireFromFeedFields({
      title: a.title,
      snippetOrHtml: a.snippet,
      canonicalUrl: a.canonicalUrl ?? a.url,
      retrievalPermission: feed?.retrievalPermission,
      sourceType: feed?.sourceType,
    });
    warnings.push(...acquired.warnings.map((w) => `${a.publisher}: ${w}`));
    out.push({
      ...a,
      snippet: acquired.body,
      coverageMode: acquired.coverageMode,
      rawPayload: {
        ...(a.rawPayload ?? {}),
        acquisitionTier: acquired.tier,
        acquisitionCleaned: acquired.cleaned,
      },
    });
  }
  return { articles: out, warnings };
}

export function buildDiscoveryFunnel(input: {
  sourcesEnabled: number;
  sourcesHealthy: number;
  articlesDiscovered: number;
  articlesAccepted: number;
  articlesRejected: number;
  articlesDeduped: number;
}): DiscoveryFunnelSnapshot {
  return {
    sourcesEnabled: input.sourcesEnabled,
    sourcesHealthy: input.sourcesHealthy,
    articlesDiscovered: input.articlesDiscovered,
    articlesAccepted: input.articlesAccepted,
    articlesRejected: input.articlesRejected,
    articlesDeduped: input.articlesDeduped,
  };
}

/**
 * Global discovery run: curated RSS ingest (+ optional GDELT), normalize, tier-cap.
 * Never fabricates articles on adapter failure.
 */
export async function runGlobalDiscovery(
  opts: DiscoveryRunOptions = {},
): Promise<DiscoveryRunResult> {
  const warnings: string[] = [];
  const adapterHealth: DiscoveryAdapterHealth[] = [];
  const feeds = opts.feeds ?? enabledRssFeeds();
  const candidates: DiscoveryCandidate[] = [];
  let articles: NormalizedArticle[] = [];
  let rejected: NormalizedArticle[] = [];
  let ingest: RegistryIngestResult | null = null;
  let deduped = 0;
  const seenUrls = new Set<string>();

  if (feeds.length) {
    ingest = await ingestRegistry(feeds, opts.ingestBounds);
    warnings.push(...ingest.warnings);
    const tiered = applyAcquisitionTiers(ingest.articles, feeds);
    warnings.push(...tiered.warnings);
    articles = tiered.articles;
    rejected = ingest.rejected;
    deduped = ingest.stats.deduped;
    for (const a of articles) {
      const url = a.canonicalUrl ?? a.url;
      seenUrls.add(url);
      candidates.push(
        articleToCandidate(a, a.provenance?.feedId ?? "rss"),
      );
    }
    for (const h of ingest.health) {
      adapterHealth.push({
        adapterId: h.name,
        ok: h.ok,
        latencyMs: h.latencyMs,
        error: h.error,
        articlesReturned: h.articles ?? 0,
        rateLimited: false,
        checkedAt: new Date().toISOString(),
      });
    }
  }

  const extraAdapters: DiscoveryAdapter[] = [...(opts.adapters ?? [])];
  if (opts.enableGdelt) {
    extraAdapters.push(
      createGdeltDiscoveryAdapter({
        query: opts.gdeltQuery ?? "sourcelang:english",
        limit: opts.gdeltLimit ?? 40,
        timespan: "24h",
        ...opts.gdeltOptions,
      }),
    );
  }

  for (const adapter of extraAdapters) {
    try {
      // Single discover call — derive health from result (avoids double GDELT rate-limit hit).
      const started = Date.now();
      const discovered = await adapter.discover({
        limit: opts.gdeltLimit ?? 40,
        allowPaid: false,
      });
      const latencyMs = Date.now() - started;
      warnings.push(...discovered.warnings);
      const rateLimited = discovered.warnings.some((w) => /429|rate limited/i.test(w));
      adapterHealth.push({
        adapterId: adapter.id,
        ok: discovered.candidates.length > 0 && !rateLimited,
        latencyMs,
        error: discovered.candidates.length
          ? undefined
          : discovered.warnings[0] ?? "no candidates",
        articlesReturned: discovered.candidates.length,
        rateLimited,
        checkedAt: new Date().toISOString(),
      });
      for (const c of discovered.candidates) {
        const url = c.canonicalUrl ?? c.url;
        if (seenUrls.has(url)) {
          deduped += 1;
          continue;
        }
        seenUrls.add(url);
        candidates.push(c);
        if (adapter.kind === "gdelt") {
          articles.push(discoveryCandidateToArticle(c));
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      warnings.push(`Discovery adapter ${adapter.id} failed: ${message}`);
      adapterHealth.push({
        adapterId: adapter.id,
        ok: false,
        error: message,
        articlesReturned: 0,
        rateLimited: false,
        checkedAt: new Date().toISOString(),
      });
    }
  }

  const registryEnabled = listPublisherRegistry().filter((e) => e.enabled);
  const sourcesEnabled = Math.max(feeds.length, registryEnabled.length);
  const sourcesHealthy = adapterHealth.filter((h) => h.ok).length;

  const funnel = buildDiscoveryFunnel({
    sourcesEnabled,
    sourcesHealthy,
    articlesDiscovered: candidates.length + deduped,
    articlesAccepted: articles.length,
    articlesRejected: rejected.length,
    articlesDeduped: deduped,
  });

  return {
    candidates,
    articles,
    rejected,
    funnel,
    adapterHealth,
    ingest,
    warnings,
  };
}
