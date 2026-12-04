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
import {
  aiProcessingGate,
  filterFetchableRegistryFeeds,
  isAuthoritativeSafetyDisable,
} from "./registry-sync.js";

export interface DiscoveryRunResult {
  candidates: DiscoveryCandidate[];
  /** Publishable / enrichable articles (RSS etc.) — may enter edition clustering. */
  articles: NormalizedArticle[];
  /**
   * Headline-only discovery metadata (e.g. GDELT) — not established factual news.
   * Must not count as independent reporting until independently corroborated.
   */
  discoveryOnlyArticles: NormalizedArticle[];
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
    const aiGate = aiProcessingGate(feed?.aiProcessingPermission);
    // One diagnostic per publisher+reason — not one per article (MIT News × N
    // previously flooded DevPanel with identical React keys / duplicate lines).
    const aiDiag = `${a.publisher}: ${aiGate.reason}`;
    if (!aiGate.allowSnippetAnalysis) {
      if (!warnings.includes(aiDiag)) warnings.push(aiDiag);
    }
    let body = acquired.body;
    if (!aiGate.allowSnippetAnalysis) {
      body = "";
    } else if (!aiGate.allowFullTextRetention) {
      // unknown / restricted AI permission: sanitized RSS fields only — not full retention.
      body = body.slice(0, 600);
      if (
        (feed?.aiProcessingPermission === "unknown" || !feed?.aiProcessingPermission) &&
        !warnings.includes(aiDiag)
      ) {
        warnings.push(aiDiag);
      }
    }
    out.push({
      ...a,
      snippet: body,
      coverageMode: acquired.coverageMode,
      rawPayload: {
        ...(a.rawPayload ?? {}),
        acquisitionTier: acquired.tier,
        acquisitionCleaned: acquired.cleaned,
        aiProcessingGate: aiGate,
        retentionPolicy: feed?.retentionPolicy ?? "unknown",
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
  // feeds used after safety filter below
  const candidates: DiscoveryCandidate[] = [];
  let articles: NormalizedArticle[] = [];
  const discoveryOnlyArticles: NormalizedArticle[] = [];
  let rejected: NormalizedArticle[] = [];
  let ingest: RegistryIngestResult | null = null;
  let deduped = 0;
  const seenUrls = new Set<string>();

  // Never fetch prohibited / safety-disabled feeds even if caller passes them.
  const safeFeeds = filterFetchableRegistryFeeds(feeds);
  for (const f of feeds) {
    if (!safeFeeds.some((s) => s.id === f.id)) {
      warnings.push(
        `Skipped prohibited retrieval: ${f.id} (${f.disabledReason ?? (isAuthoritativeSafetyDisable(f) ? "safety disable" : "not fetchable")})`,
      );
    }
  }
  if (!safeFeeds.length) {
    warnings.push(
      "No articles fabricated for empty/disabled discovery set — safety and permission gates blocked all feeds.",
    );
  }

  if (safeFeeds.length) {
    ingest = await ingestRegistry(safeFeeds, opts.ingestBounds);
    warnings.push(...ingest.warnings);
    const tiered = applyAcquisitionTiers(ingest.articles, safeFeeds);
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
        // GDELT (and similar) stay discovery-only — never enter publishable articles.
        if (adapter.kind === "gdelt" || c.provenance?.adapter === "gdelt") {
          const gdeltArticle = discoveryCandidateToArticle(c);
          discoveryOnlyArticles.push(gdeltArticle);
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

  if (discoveryOnlyArticles.length) {
    warnings.push(
      `Held ${discoveryOnlyArticles.length} discovery-only item(s) (e.g. GDELT) out of edition clustering — headline metadata is not established factual news or independent corroboration.`,
    );
  }

  return {
    candidates,
    articles,
    discoveryOnlyArticles,
    rejected,
    funnel,
    adapterHealth,
    ingest,
    warnings,
  };
}
