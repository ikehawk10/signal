import { and, desc, eq, inArray, or } from "drizzle-orm";
import {
  appendCostStageEntries,
  closeDb,
  DrizzleCostLedgerStore,
  DrizzleEvidencePacketStore,
  DrizzleResearchJobStore,
  fixtureArticles,
  getDb,
  mergeClusterSignificance,
  schema,
  syncRegistryToSourceFeeds,
  touchDbRefresh,
  upsertResearchCacheRow,
} from "@signal/db";
import {
  PreferencesSchema,
  PipelineMetricsSchema,
  activeNarratives,
  annotateRankingWithPersonalization,
  assessFollowingFromPacket,
  auditAntiFilterBubble,
  buildHorizonEntry,
  buildNarrativeKnowledge,
  buildPrimaryOnlyEvidencePacket,
  buildPushIntent,
  candidateToPrimaryDocument,
  classifyRelation,
  clusterArticles,
  composeTrendIntelligence,
  HORIZON_RETIRED_STATUS,
  planStaleHorizonRetirements,
  priorTrendKeysFromDump,
  contentHash,
  discoverAllPrimary,
  durableEventKey,
  durableNarrativeKey,
  EvidencePacketSchema,
  explainInclusion,
  filterPrimaryCandidatesForEvent,
  HORIZON_ENTRY_MAX,
  inferLifecycleFromEvidence,
  isPrimaryLiveEnabled,
  legacyDayScopedEventKey,
  makeNarrativeDurableKey,
  matchStoryToNarrative,
  notificationDedupeKey,
  primaryConnectorsForTopics,
  projectHorizonNotes,
  revisitForecastRegister,
  accountEditionResearchSpend,
  researchQueriesForTier,
  researchTierForCluster,
  shouldIssuePaidResearch,
  selectBriefing,
  selectDiscoveryStories,
  selectHorizon,
  shouldNotifyMaterialUpdate,
  stableTrendKey,
  suggestNarrativeLink,
  type EvidencePacket,
  type HorizonEntry,
  type Preferences,
  type RankingExplanation,
  type StoryAnalysis,
} from "@signal/domain";
import {
  analyzeStory,
  beginRunMetrics,
  createResearchPlan,
  createResearchProvider,
  estimateOperatingCosts,
  buildResearchCacheKey,
  FileResearchCacheStore,
  getLlmConfig,
  getResearchConfig,
  getRunLedgerDelta,
  getUsageTotals,
  getValidationFailureCount,
  hashProviderConfig,
  loadRootEnv,
  ResearchBudgetTracker,
  ResearchOrchestrator,
  shortlistClusterIds,
  summarizeRunLedger,
  writeProgress,
  type CostLedgerStore,
  type ResearchOrchestrationResult,
} from "@signal/llm";
import {
  SOURCE_REGISTRY,
  aiProcessingGate,
  applyAcquisitionTiers,
  enabledRssFeeds,
  filterFetchableRegistryFeeds,
  isAuthoritativeSafetyDisable,
  isDiscoveryOnlyArticle,
  normalizeFixtureArticle,
  runGlobalDiscovery,
  type SourceRegistryEntry,
} from "@signal/news";

function todayInTz(tz: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function estimateImportance(title: string, topics: string[]): number {
  const t = title.toLowerCase();
  let score = 0.45;
  if (topics.includes("security") || /war|conflict|missile|attack/.test(t)) score += 0.35;
  if (topics.includes("business") || /bank|inflation|market|trade/.test(t)) score += 0.15;
  if (topics.includes("climate") || /climate|emission/.test(t)) score += 0.1;
  if (topics.includes("health") || /hospital|vaccine|outbreak/.test(t)) score += 0.1;
  if (/local|museum|notebook|restoration/.test(t)) score -= 0.05;
  return Math.max(0.05, Math.min(0.99, score));
}

function estimateDiscovery(title: string, topics: string[]): number {
  const t = title.toLowerCase();
  if (/restoration|manuscript|reef|reflective pavement|community-led/.test(t)) return 0.9;
  if (topics.includes("culture") || topics.includes("science")) return 0.7;
  return 0.35;
}

async function ingestFixtures(
  db: Awaited<ReturnType<typeof getDb>>,
  feedId: string | undefined,
) {
  let inserted = 0;
  for (const raw of fixtureArticles as Array<{
    externalId: string;
    url: string;
    title: string;
    snippet: string;
    publisher: string;
    publishedAt?: string;
    topics?: string[];
    globalImportance?: number;
    discoveryScore?: number;
    clusterKey?: string;
  }>) {
    const article = normalizeFixtureArticle(raw);
    const existing = await db
      .select()
      .from(schema.rawArticles)
      .where(eq(schema.rawArticles.url, article.url));
    if (existing.length) continue;
    await db.insert(schema.rawArticles).values({
      sourceFeedId: feedId,
      externalId: article.externalId,
      url: article.url,
      canonicalUrl: article.canonicalUrl ?? article.url,
      title: article.title,
      snippet: article.snippet,
      publisher: article.publisher,
      publishedAt: article.publishedAt ? new Date(article.publishedAt) : null,
      language: "en",
      rawPayloadJson: {
        ...article.rawPayload,
        globalImportance: raw.globalImportance,
        discoveryScore: raw.discoveryScore,
        clusterKey: raw.clusterKey,
      },
      contentHash: article.contentHash,
      topics: article.topics,
      coverageMode: article.coverageMode,
      freshnessHours: article.freshnessHours,
      provenanceJson: article.provenance,
      isFixture: true,
    });
    inserted += 1;
  }
  return inserted;
}

async function ingestLive(db: Awaited<ReturnType<typeof getDb>>) {
  const warnings: string[] = [];

  // Additive registry sync for founder/populated DBs — never truncate.
  const sync = await syncRegistryToSourceFeeds(db);
  if (sync.inserted || sync.updated || sync.safetyDisabledIds.length) {
    warnings.push(
      `Registry sync: inserted=${sync.inserted} updated=${sync.updated} safetyDisabled=${sync.safetyDisabledIds.length} newlyEnabled=${sync.newlyEnabledRegistryIds.length}`,
    );
  }
  if (sync.safetyDisabledIds.includes("reuters-world")) {
    warnings.push(
      "Authoritative safety disable applied to reuters-world (stale DB enabled flag cleared).",
    );
  }

  const dbFeeds = await db
    .select()
    .from(schema.sourceFeeds)
    .where(eq(schema.sourceFeeds.kind, "rss"));

  const registryFeeds: SourceRegistryEntry[] = dbFeeds
    .filter((f) => {
      const cfg = (f.configJson ?? {}) as {
        userDisabled?: boolean;
        safetyDisable?: boolean;
      };
      if (cfg.safetyDisable === true) return false;
      if (cfg.userDisabled === true) return false;
      if (!f.enabled) return false;
      if (f.retrievalPermission === "prohibited") return false;
      return true;
    })
    .map((f) => {
      const url = (f.configJson as { url?: string }).url;
      const reg = SOURCE_REGISTRY.find(
        (r) =>
          r.id === (f.configJson as { registryId?: string }).registryId ||
          r.id === f.sourceId ||
          r.name === f.name ||
          r.url === url,
      );
      const entry: SourceRegistryEntry = {
        id: reg?.id ?? (f.sourceId || f.id),
        kind: "rss" as const,
        name: f.name,
        publisher: reg?.publisher ?? f.name,
        url,
        topics: (f.topicsJson as string[])?.length
          ? (f.topicsJson as string[])
          : (reg?.topics ?? []),
        categories: reg?.categories ?? ["global"],
        region: reg?.region,
        coverageMode: (f.coverageMode as "excerpt") || "excerpt",
        scheduleMinutes: f.scheduleMinutes ?? 60,
        licenseNotes: f.licenseNotes,
        coverageLimitations:
          reg?.coverageLimitations ??
          "RSS headline/excerpt fields only; publicly supplied feed fields are not a documented license for elevated AI processing or long retention.",
        enabledByDefault: reg?.enabledByDefault ?? true,
        disabledReason: reg?.disabledReason,
        retrievalPermission:
          (f.retrievalPermission as SourceRegistryEntry["retrievalPermission"]) ||
          reg?.retrievalPermission ||
          "unknown",
        aiProcessingPermission:
          (f.aiProcessingPermission as SourceRegistryEntry["aiProcessingPermission"]) ||
          reg?.aiProcessingPermission ||
          "unknown",
        retentionPolicy:
          (f.retentionPolicy as SourceRegistryEntry["retentionPolicy"]) ||
          reg?.retentionPolicy ||
          "unknown",
        sourceType: reg?.sourceType,
        language: reg?.language ?? "en",
        ownership: reg?.ownership,
      };
      return entry;
    })
    .filter((f) => Boolean(f.url))
    .filter((f) => !isAuthoritativeSafetyDisable(f));

  // Prefer DB-enabled feeds after sync; fall back to curated enabled registry if DB empty.
  const feedsForRun = filterFetchableRegistryFeeds(
    registryFeeds.length > 0 ? registryFeeds : enabledRssFeeds(),
  );

  const allowGdelt = process.env.SIGNAL_ALLOW_GDELT === "true";
  const discovery = await runGlobalDiscovery({
    feeds: feedsForRun,
    enableGdelt: allowGdelt,
    gdeltLimit: Number(process.env.SIGNAL_GDELT_LIMIT ?? "40"),
    ingestBounds: {
      concurrency: 3,
      maxArticlesPerFeed: 25,
      maxRetries: 2,
    },
  });
  warnings.push(...discovery.warnings);

  // Re-apply acquisition tiers in case DB feed permissions differ from registry defaults.
  const tiered = applyAcquisitionTiers(discovery.articles, feedsForRun);
  warnings.push(...tiered.warnings);

  let inserted = 0;
  for (const article of tiered.articles) {
    if (isDiscoveryOnlyArticle(article)) {
      warnings.push(
        `Skipped discovery-only storage for clustering: ${article.title.slice(0, 80)}`,
      );
      continue;
    }
    const feedMeta = feedsForRun.find(
      (f) =>
        f.id === article.provenance?.feedId ||
        f.name === article.provenance?.feedName,
    );
    const aiGate = aiProcessingGate(feedMeta?.aiProcessingPermission);
    const retention = feedMeta?.retentionPolicy ?? "unknown";
    // unknown / restricted retention: keep sanitized RSS excerpt only (already capped).
    let snippet = article.snippet;
    if (!aiGate.allowSnippetAnalysis) {
      snippet = "";
      warnings.push(
        `AI processing prohibited for ${article.publisher} — stored title/URL only.`,
      );
    } else if (
      !aiGate.allowFullTextRetention ||
      retention === "unknown" ||
      retention === "metadata_only" ||
      retention === "snippet_retained"
    ) {
      snippet = snippet.slice(0, 600);
    }

    const existing = await db
      .select()
      .from(schema.rawArticles)
      .where(eq(schema.rawArticles.url, article.url));
    if (existing.length) continue;
    const feed = dbFeeds.find(
      (f) =>
        f.name === article.provenance?.feedName ||
        (f.configJson as { registryId?: string }).registryId ===
          article.provenance?.feedId ||
        f.sourceId === article.provenance?.feedId,
    );
    await db.insert(schema.rawArticles).values({
      sourceFeedId: feed?.id,
      externalId: article.externalId,
      url: article.url,
      canonicalUrl: article.canonicalUrl ?? article.url,
      title: article.title,
      snippet,
      publisher: article.publisher,
      publishedAt: article.publishedAt ? new Date(article.publishedAt) : null,
      language: article.language,
      rawPayloadJson: {
        ...(article.rawPayload ?? {}),
        completeness: article.completeness,
        qualityScore: article.qualityScore,
        aiProcessingGate: aiGate,
        retentionPolicy: retention,
        discoveryOnly: false,
      },
      contentHash: article.contentHash,
      topics: article.topics,
      coverageMode: article.coverageMode,
      freshnessHours: article.freshnessHours,
      provenanceJson: article.provenance,
      isFixture: false,
    });
    inserted += 1;
  }

  // GDELT / discovery-only: never insert as publishable raw articles for edition clustering.
  if (discovery.discoveryOnlyArticles.length) {
    warnings.push(
      `Held ${discovery.discoveryOnlyArticles.length} discovery-only (GDELT) item(s) out of raw_articles / clustering.`,
    );
  }

  const health = discovery.ingest?.health ?? [];
  for (const h of health) {
    const feed = dbFeeds.find(
      (f) =>
        f.name === h.name ||
        (f.configJson as { registryId?: string }).registryId === h.name ||
        f.sourceId === h.name,
    );
    if (!feed) continue;
    const consecutiveFailures = h.ok
      ? 0
      : (feed.consecutiveFailures ?? 0) + 1;
    await db
      .update(schema.sourceFeeds)
      .set({
        healthJson: {
          ...h,
          consecutiveFailures,
          lastCheckedAt: new Date().toISOString(),
          ok: h.ok,
          latencyMs: h.latencyMs,
          articles: h.articles,
        },
        lastSuccessAt: h.ok ? new Date() : feed.lastSuccessAt,
        lastError: h.ok ? null : (h.error ?? "error"),
        consecutiveFailures,
        sourceId:
          feed.sourceId ||
          (feed.configJson as { registryId?: string }).registryId ||
          "",
      })
      .where(eq(schema.sourceFeeds.id, feed.id));
  }

  const gdeltHealth = discovery.adapterHealth.find((h) => h.adapterId === "gdelt-doc");

  return {
    inserted,
    warnings,
    health,
    stats: discovery.ingest?.stats ?? {
      seen: discovery.funnel.articlesDiscovered,
      accepted: discovery.funnel.articlesAccepted,
      rejected: discovery.funnel.articlesRejected,
      deduped: discovery.funnel.articlesDeduped,
    },
    discoveryFunnel: discovery.funnel,
    gdeltEnabled: allowGdelt,
    gdeltArticles: gdeltHealth?.articlesReturned ?? 0,
    discoveryOnlyHeld: discovery.discoveryOnlyArticles.length,
    registrySync: sync,
    discoveryLatencyMs: discovery.adapterHealth.reduce(
      (s, h) => s + (h.latencyMs ?? 0),
      0,
    ),
  };
}

async function rebuildClusters(
  db: Awaited<ReturnType<typeof getDb>>,
  opts: { fixtureOnly: boolean },
) {
  const allArticles = await db
    .select()
    .from(schema.rawArticles)
    .orderBy(desc(schema.rawArticles.publishedAt));
  // Keep fixture and live corpora separate — never silently mix in one edition graph.
  // Discovery-only (e.g. GDELT headline metadata) must not enter publishable clusters.
  const articles = (opts.fixtureOnly
    ? allArticles.filter((a) => a.isFixture)
    : allArticles.filter((a) => !a.isFixture)
  ).filter((a) => !isDiscoveryOnlyArticle({
    rawPayload: a.rawPayloadJson as Record<string, unknown> | null,
    provenance: a.provenanceJson as
      | { feedId?: string; coverageLimitations?: string }
      | undefined,
    coverageMode: a.coverageMode,
  }));

  // Preserve archived edition_items (analysis_json snapshots). Detach FKs before
  // rotating the cluster graph so history remains readable.
  const linkedEvents = await db.select().from(schema.narrativeEvents);
  for (const event of linkedEvents) {
    if (event.clusterId) {
      await db
        .update(schema.narrativeEvents)
        .set({ clusterId: null })
        .where(eq(schema.narrativeEvents.id, event.id));
    }
  }
  const priorItems = await db.select().from(schema.editionItems);
  for (const item of priorItems) {
    if (item.clusterId) {
      await db
        .update(schema.editionItems)
        .set({ clusterId: null })
        .where(eq(schema.editionItems.id, item.id));
    }
  }
  // Preserve grounded chats across rebuilds — detach live cluster FK only.
  // Messages stay; narrative_id / stable_story_key reattach after new clusters land.
  const priorChats = await db.select().from(schema.storyChats);
  for (const chat of priorChats) {
    if (chat.clusterId) {
      await db
        .update(schema.storyChats)
        .set({ clusterId: null, updatedAt: new Date() })
        .where(eq(schema.storyChats.id, chat.id));
    }
  }
  await db.delete(schema.clusterArticles);
  await db.delete(schema.storyAnalyses);
  // Detach forecast cluster FKs before rebuild; status revisit happens after analysis.
  const priorForecasts = await db.select().from(schema.forecasts);
  for (const f of priorForecasts) {
    if (f.clusterId) {
      await db
        .update(schema.forecasts)
        .set({
          clusterId: null,
          revisitNote:
            f.revisitNote ??
            "Cluster graph rebuilt; awaiting evidence match in new edition.",
        })
        .where(eq(schema.forecasts.id, f.id));
    }
  }
  // Preserve research evidence packets + cost history across rebuilds — detach
  // live cluster FK only (never delete packets or cost_stage_ledger rows).
  const priorPackets = await db.select().from(schema.evidencePackets);
  for (const pkt of priorPackets) {
    if (pkt.clusterId) {
      await db
        .update(schema.evidencePackets)
        .set({ clusterId: null })
        .where(eq(schema.evidencePackets.id, pkt.id));
    }
  }
  const priorFeedback = await db.select().from(schema.preferenceFeedback);
  for (const fb of priorFeedback) {
    if (fb.clusterId) {
      await db
        .update(schema.preferenceFeedback)
        .set({ clusterId: null })
        .where(eq(schema.preferenceFeedback.id, fb.id));
    }
  }
  await db.delete(schema.storyClusters);

  const keyed = new Map<string, typeof articles>();
  const unkeyed: typeof articles = [];
  for (const a of articles) {
    const key = (a.rawPayloadJson as { clusterKey?: string }).clusterKey;
    if (key) {
      const list = keyed.get(key) ?? [];
      list.push(a);
      keyed.set(key, list);
    } else {
      unkeyed.push(a);
    }
  }

  const clustered = [
    ...[...keyed.values()].map((group) => {
      const rep = group[0]!;
      const repArticle = {
        id: rep.id,
        title: rep.title,
        url: rep.url,
        publisher: rep.publisher,
        publishedAt: rep.publishedAt?.toISOString() ?? null,
        topics: (rep.topics as string[]) ?? [],
        snippet: rep.snippet,
      };
      const entities: string[] = [];
      const narrative = durableNarrativeKey(rep.title, entities, repArticle);
      const event = durableEventKey(rep.title, entities, repArticle);
      const legacy = legacyDayScopedEventKey(rep.title, entities, repArticle);
      return {
        representativeId: rep.id,
        articleIds: group.map((g) => g.id),
        scores: Object.fromEntries(group.map((g) => [g.id, 1])),
        relations: Object.fromEntries(
          group.map((g) => [
            g.id,
            g.id === rep.id
              ? ("corroboration" as const)
              : classifyRelation(
                  {
                    id: g.id,
                    title: g.title,
                    url: g.url,
                    publisher: g.publisher,
                    publishedAt: g.publishedAt?.toISOString() ?? null,
                  },
                  repArticle,
                  0.85,
                ),
          ]),
        ),
        canonicalTitle: rep.title,
        // Following continuity uses narrative identity (not day-scoped event).
        stableKey: narrative,
        durableNarrativeKey: narrative,
        durableEventKey: event,
        legacyDayScopedKey: legacy,
        entities,
      };
    }),
    ...clusterArticles(
      unkeyed.map((a) => ({
        id: a.id,
        title: a.title,
        url: a.url,
        publisher: a.publisher,
        publishedAt: a.publishedAt?.toISOString() ?? null,
        topics: (a.topics as string[]) ?? [],
        snippet: a.snippet,
      })),
    ),
  ];

  const clusterIds: string[] = [];
  for (const c of clustered) {
    const members = articles.filter((a) => c.articleIds.includes(a.id));
    const topics = [
      ...new Set(members.flatMap((m) => (m.topics as string[]) ?? [])),
    ];
    const payloadImportance = members
      .map((m) => (m.rawPayloadJson as { globalImportance?: number }).globalImportance)
      .find((x) => typeof x === "number");
    const payloadDiscovery = members
      .map((m) => (m.rawPayloadJson as { discoveryScore?: number }).discoveryScore)
      .find((x) => typeof x === "number");
    const entities = ("entities" in c ? c.entities : []) ?? [];
    const narrativeKey =
      ("durableNarrativeKey" in c && c.durableNarrativeKey) ||
      ("stableKey" in c && c.stableKey) ||
      durableNarrativeKey(c.canonicalTitle, entities);
    const eventKey =
      ("durableEventKey" in c && c.durableEventKey) ||
      durableEventKey(c.canonicalTitle, entities);
    const legacyKey =
      ("legacyDayScopedKey" in c && c.legacyDayScopedKey) ||
      legacyDayScopedEventKey(c.canonicalTitle, entities);
    // Persist narrative identity on stable_key for Following / chat remapping.
    const stableKey = narrativeKey;

    const [row] = await db
      .insert(schema.storyClusters)
      .values({
        canonicalTitle: c.canonicalTitle,
        fingerprint: contentHash([
          c.canonicalTitle,
          ...c.articleIds.slice().sort(),
        ]),
        stableKey,
        primaryTopics: topics,
        entitiesJson: entities,
        significanceJson: {
          durableNarrativeKey: narrativeKey,
          durableEventKey: eventKey,
          legacyDayScopedKey: legacyKey,
        },
        globalImportance:
          payloadImportance ?? estimateImportance(c.canonicalTitle, topics),
        discoveryScore:
          payloadDiscovery ?? estimateDiscovery(c.canonicalTitle, topics),
      })
      .returning();

    clusterIds.push(row!.id);
    for (const articleId of c.articleIds) {
      await db.insert(schema.clusterArticles).values({
        clusterId: row!.id,
        articleId,
        similarityScore: c.scores[articleId] ?? 1,
        relationKind:
          ("relations" in c && c.relations?.[articleId]) || "corroboration",
        isRepresentative: articleId === c.representativeId,
      });
    }

    // Dual-read: rematch chats on narrative key or legacy day-scoped key (Agent 3→5).
    if (stableKey || legacyKey) {
      await db
        .update(schema.storyChats)
        .set({ clusterId: row!.id, updatedAt: new Date() })
        .where(
          or(
            eq(schema.storyChats.stableStoryKey, stableKey),
            eq(schema.storyChats.stableStoryKey, legacyKey),
          )!,
        );
    }
  }
  return { clusterIds, articleCount: articles.length };
}

type EditionTargets = {
  briefing: Array<{ id: string; relevance?: number }>;
  horizon: Array<{ id: string; relevance?: number }>;
  discovery: Array<{ id: string; relevance?: number }>;
};

type Phase4ResearchMetrics = {
  researchEnabled: boolean;
  researchQueriesExecuted: number;
  documentsRetrieved: number;
  evidencePacketsBuilt: number;
  verificationFailures: number;
  primarySourceCoverageCount: number;
  independentSourcesPerEventAvg?: number;
  costByStage: Array<{
    stage: string;
    spentUsd: number;
    limitUsd?: number;
    remainingUsd?: number;
    calls?: number;
  }>;
  stageLatencyMs?: Record<string, number>;
  cacheHitRates?: { llm?: number; research?: number; embeddings?: number };
};

function envFlag(name: string): boolean {
  const v = (process.env[name] ?? "").trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes" || v === "on";
}

/** Configured research cache freshness window (ms). Default 6h. */
function researchFreshnessWindowMs(): number {
  const raw = Number(process.env.SIGNAL_RESEARCH_FRESHNESS_MS ?? "");
  if (Number.isFinite(raw) && raw > 0) return raw;
  return 6 * 60 * 60 * 1000;
}

function clusterIdentity(cluster: {
  significanceJson: unknown;
  stableKey: string | null;
}): {
  durableNarrativeKey?: string;
  durableEventKey?: string;
  legacyDayScopedKey?: string;
} {
  const sig =
    cluster.significanceJson &&
    typeof cluster.significanceJson === "object" &&
    !Array.isArray(cluster.significanceJson)
      ? (cluster.significanceJson as Record<string, unknown>)
      : {};
  return {
    durableNarrativeKey:
      typeof sig.durableNarrativeKey === "string"
        ? sig.durableNarrativeKey
        : undefined,
    durableEventKey:
      typeof sig.durableEventKey === "string"
        ? sig.durableEventKey
        : cluster.stableKey || undefined,
    legacyDayScopedKey:
      typeof sig.legacyDayScopedKey === "string"
        ? sig.legacyDayScopedKey
        : undefined,
  };
}

/**
 * Enrich an evidence packet with permission-gated primary connector docs.
 * Live editions never attach synthetic fixture primaries. Live fetch failures
 * are reported explicitly — never silently replaced with fixtures.
 */
async function attachPrimarySourceEvidence(
  packet: EvidencePacket | null,
  topics: string[],
  warningsOut: string[],
  opts: {
    fixtureOnly: boolean;
    /** Durable event identity — required so primary-only packets never collide. */
    durableEventKey: string;
    event: {
      title: string;
      summary?: string;
      entities?: string[];
    };
  },
): Promise<EvidencePacket | null> {
  const ids = primaryConnectorsForTopics(topics);
  if (!ids.length) return packet;

  const livePrimary = isPrimaryLiveEnabled();
  // Live editions: require SIGNAL_PRIMARY_LIVE. Never fall back to fixture docs.
  if (!opts.fixtureOnly && !livePrimary) {
    warningsOut.push(
      "PRIMARY_SKIPPED:live_edition_without_SIGNAL_PRIMARY_LIVE — refusing fixture primary attachment on live edition.",
    );
    return packet;
  }

  const mode = livePrimary ? ("live" as const) : ("fixture" as const);
  const discovered = await discoverAllPrimary({
    mode,
    ids,
    limitPerConnector: 2,
  });
  warningsOut.push(...discovered.warnings);
  for (const failed of discovered.failedConnectors) {
    warningsOut.push(
      `Primary connector ${failed} failed in live mode without fixture substitute.`,
    );
  }

  const relevance = filterPrimaryCandidatesForEvent(discovered.candidates, {
    title: opts.event.title,
    summary: opts.event.summary,
    entities: opts.event.entities,
    topics,
  });
  warningsOut.push(...relevance.warnings);

  // Live editions must never merge isFixture documents even if somehow present.
  const attachable = opts.fixtureOnly
    ? relevance.accepted
    : relevance.accepted.filter((c) => !c.isFixture);
  if (
    !opts.fixtureOnly &&
    relevance.accepted.some((c) => c.isFixture) &&
    attachable.length < relevance.accepted.length
  ) {
    warningsOut.push(
      "PRIMARY_SKIPPED:refused_fixture_primary_docs_on_live_edition",
    );
  }

  const primaryDocs = attachable.map((c) => candidateToPrimaryDocument(c));
  if (!primaryDocs.length) return packet;

  if (!packet) {
    return buildPrimaryOnlyEvidencePacket({
      durableEventKey: opts.durableEventKey,
      documents: primaryDocs,
      coverageLabel: mode === "fixture" ? "fixture" : "partial_research",
    });
  }

  // Never contaminate a non-fixture packet with fixture primary docs.
  const docsForMerge =
    packet.coverageLabel === "fixture"
      ? primaryDocs
      : primaryDocs.filter((d) => !d.isFixture);

  const seen = new Set(packet.documents.map((d) => d.url));
  const mergedDocs = [
    ...packet.documents,
    ...docsForMerge.filter((d) => d.url && !seen.has(d.url)),
  ];
  if (mergedDocs.length === packet.documents.length) return packet;
  return {
    ...packet,
    documents: mergedDocs,
    primarySourceCoverage: true,
    durableEventKey: packet.durableEventKey ?? opts.durableEventKey,
    unresolvedQuestions: [
      ...packet.unresolvedQuestions,
      "Primary sources document what institutions published — not open-world proof of every claim.",
    ].slice(0, 12),
  };
}

/**
 * Research stage enablement:
 * - Explicit SIGNAL_RESEARCH_ENABLED=true → on
 * - Explicit false/0/off → off
 * - Default: on for fixture/demo runs (fixture provider only — never paid)
 */
function shouldRunResearchStage(fixtureOnly: boolean): boolean {
  const raw = (process.env.SIGNAL_RESEARCH_ENABLED ?? "").trim().toLowerCase();
  if (raw === "0" || raw === "false" || raw === "off" || raw === "no") {
    return false;
  }
  if (raw === "1" || raw === "true" || raw === "yes" || raw === "on") {
    return true;
  }
  return fixtureOnly;
}

async function analyzeClusters(
  db: Awaited<ReturnType<typeof getDb>>,
  clusterIds: string[],
  depth: "short" | "standard",
  userId: string,
  prefs: Preferences,
  opts: { fixtureOnly: boolean } = { fixtureOnly: true },
) {
  const cfg = getLlmConfig();
  const researchOn = shouldRunResearchStage(opts.fixtureOnly);
  const researchCfg = getResearchConfig();
  const paidResearchAllowed =
    researchCfg.searchEnabled &&
    researchCfg.allowPaidSearchNetwork &&
    (researchCfg.providerId === "tavily" || researchCfg.providerId === "exa");
  // Never open paid search from the worker unless founder opt-in flags are set.
  // Live editions must not inject FixtureResearchProvider synthetic evidence.
  const researchProviderId = paidResearchAllowed
    ? researchCfg.providerId
    : opts.fixtureOnly
      ? "fixture"
      : "none";
  const editionMode = opts.fixtureOnly ? ("fixture" as const) : ("live" as const);
  const allClusters = await db.select().from(schema.storyClusters);
  const inScope = allClusters.filter((c) => clusterIds.includes(c.id));
  // Align shortlist with the same selection used when building the edition,
  // so personalized briefing picks are not skipped for lack of analysis.
  const clusterLinks = await db.select().from(schema.clusterArticles);
  const articleRows = await db.select().from(schema.rawArticles);
  const publishersByCluster = new Map<string, string[]>();
  const freshnessByCluster = new Map<string, number>();
  const nowMs = Date.now();
  for (const link of clusterLinks) {
    const article = articleRows.find((a) => a.id === link.articleId);
    if (!article) continue;
    if (article.publisher) {
      const list = publishersByCluster.get(link.clusterId) ?? [];
      if (!list.includes(article.publisher)) list.push(article.publisher);
      publishersByCluster.set(link.clusterId, list);
    }
    const publishedMs = article.publishedAt?.getTime?.() ?? null;
    if (publishedMs && Number.isFinite(publishedMs)) {
      const hours = Math.max(0, (nowMs - publishedMs) / 3_600_000);
      const prev = freshnessByCluster.get(link.clusterId);
      freshnessByCluster.set(
        link.clusterId,
        prev == null ? hours : Math.min(prev, hours),
      );
    } else if (
      typeof article.freshnessHours === "number" &&
      Number.isFinite(article.freshnessHours)
    ) {
      const prev = freshnessByCluster.get(link.clusterId);
      freshnessByCluster.set(
        link.clusterId,
        prev == null
          ? article.freshnessHours
          : Math.min(prev, article.freshnessHours),
      );
    }
  }
  const rankable = inScope.map((c) => ({
    id: c.id,
    title: c.canonicalTitle,
    topics: (c.primaryTopics as string[]) ?? [],
    globalImportance: c.globalImportance,
    discoveryScore: c.discoveryScore,
    publishers: publishersByCluster.get(c.id) ?? [],
    freshnessHours: freshnessByCluster.get(c.id),
  }));
  const briefingSelected = selectBriefing(rankable, prefs);
  const horizonSelected = selectHorizon(rankable, prefs, {
    count: HORIZON_ENTRY_MAX,
    briefingIds: briefingSelected.map((b) => b.id),
    maxBriefingOverlap: 1,
  });
  const importanceShortlist = shortlistClusterIds(
    inScope.map((c) => ({
      id: c.id,
      globalImportance: c.globalImportance,
      discoveryScore: c.discoveryScore,
    })),
    { briefingLength: prefs.briefingLength },
  );
  const editionTargets: EditionTargets = {
    briefing: briefingSelected.map((b) => ({
      id: b.id,
      relevance: b.relevance,
    })),
    horizon: horizonSelected.map((h) => ({
      id: h.id,
      relevance: h.horizonScore,
    })),
    // Agent 1 constructive/overlooked Discovery policy (falls back via prefs gate).
    discovery: selectDiscoveryStories(
      rankable,
      prefs,
      prefs.discovery?.maxItems ?? 2,
    ).map((d) => ({
      id: d.id,
      relevance: d.discoveryScore ?? 0,
    })),
  };
  const horizonTargetIds = new Set(editionTargets.horizon.map((h) => h.id));
  // Freeze pre-analysis selection so buildEdition cannot re-rank into unanalyzed stories.
  const toAnalyze = [
    ...new Set([
      ...editionTargets.briefing.map((b) => b.id),
      ...editionTargets.horizon.map((h) => h.id),
      ...editionTargets.discovery.map((d) => d.id),
      ...importanceShortlist,
    ]),
  ];
  console.log(
    `Analyzing ${toAnalyze.length}/${clusterIds.length} shortlisted clusters (provider=${cfg.provider}; research=${researchOn ? researchProviderId : "off"}).`,
  );

  // Shared Drizzle cost ledger — budget math uses full historical spend across
  // restarts/workers; never infer remaining budget from the current job alone.
  const drizzleCostLedger = new DrizzleCostLedgerStore(db);
  const sharedBudgetTracker = new ResearchBudgetTracker(
    researchCfg.envelope,
    drizzleCostLedger as unknown as CostLedgerStore,
  );
  const clusterIdByEventId = new Map<string, string>();
  const packetStore = new DrizzleEvidencePacketStore(db, clusterIdByEventId);
  const jobStore = new DrizzleResearchJobStore(db);
  const researchCache = new FileResearchCacheStore();
  const researchProvider = createResearchProvider({
    config: researchCfg,
    providerId: researchProviderId,
  });
  const freshnessWindowMs = researchFreshnessWindowMs();
  const orchestrator = researchOn
    ? new ResearchOrchestrator({
        provider: researchProvider,
        config: {
          ...researchCfg,
          providerId: researchProviderId,
          // Fixture path never enables paid search envelope.
          searchEnabled: paidResearchAllowed,
          allowPaidSearchNetwork: paidResearchAllowed,
        },
        cache: researchCache,
        packetStore,
        jobStore,
        budgetTracker: sharedBudgetTracker,
        freshnessWindowMs,
        editionMode,
      })
    : null;

  const researchMetrics: Phase4ResearchMetrics = {
    researchEnabled: researchOn,
    researchQueriesExecuted: 0,
    documentsRetrieved: 0,
    evidencePacketsBuilt: 0,
    verificationFailures: 0,
    primarySourceCoverageCount: 0,
    costByStage: [],
  };
  const independentCounts: number[] = [];
  const researchLatencySamples: number[] = [];
  let researchCacheHits = 0;
  let researchCacheMisses = 0;
  const researchWarnings: string[] = [];
  let editionSearchSpentUsd = 0;
  let editionCachedPacketCostUsd = 0;
  let editionSearchCalls = 0;

  const briefingIdsOrdered = editionTargets.briefing.map((b) => b.id);
  const horizonIds = editionTargets.horizon.map((h) => h.id);
  const discoveryIds = new Set(editionTargets.discovery.map((d) => d.id));
  const queriesCap = researchCfg.bounds.queriesPerStory;

  // Edition-scoped research spending bound — counts NEW paid spend only (not cache).
  const editionResearchCap = researchCfg.bounds.editionResearchSpendingUsd;
  let editionNewResearchSpendUsd = 0;

  const modelInfos = new Set<string>();
  let idx = 0;
  for (const clusterId of toAnalyze) {
    idx += 1;
    const cluster = (
      await db
        .select()
        .from(schema.storyClusters)
        .where(eq(schema.storyClusters.id, clusterId))
    )[0]!;
    writeProgress({
      status: "running",
      phase: researchOn ? "research" : "analyze",
      message: `${researchOn ? "Research+analyze" : "Analyzing"} ${idx}/${toAnalyze.length}: ${cluster.canonicalTitle.slice(0, 80)}`,
      current: idx,
      total: toAnalyze.length,
      provider: cfg.provider,
      model: cfg.provider === "ollama" ? cfg.ollamaModel : cfg.openaiModel,
    });

    const links = await db
      .select()
      .from(schema.clusterArticles)
      .where(eq(schema.clusterArticles.clusterId, clusterId));
    const articleIds = links.map((l) => l.articleId);
    const articles = articleIds.length
      ? await db
          .select()
          .from(schema.rawArticles)
          .where(inArray(schema.rawArticles.id, articleIds))
      : [];

    let evidencePacket: EvidencePacket | null = null;
    const identity = clusterIdentity(cluster);
    const durableResearchEventId =
      identity.durableEventKey || cluster.stableKey || clusterId;
    clusterIdByEventId.set(durableResearchEventId, clusterId);

    if (orchestrator) {
      try {
        const fingerprints = articles
          .map((a) => a.contentHash)
          .filter((h): h is string => Boolean(h));
        const researchStarted = Date.now();
        const tier = researchTierForCluster(clusterId, {
          briefing: briefingIdsOrdered,
          horizon: horizonIds,
          discovery: [...discoveryIds],
        });
        const maxQueries = researchQueriesForTier(tier, queriesCap);
        const mayIssuePaid = shouldIssuePaidResearch({
          paidResearchAllowed,
          editionCapUsd: editionResearchCap,
          newSpendUsd: editionNewResearchSpendUsd,
        });
        // When the edition paid-search cap is exhausted, do not issue more paid
        // queries (still allow fixture/zero-cost orchestrator paths).
        if (paidResearchAllowed && !mayIssuePaid) {
          researchWarnings.push(
            `EDITION_RESEARCH_BUDGET: skipped paid research for ${clusterId} (tier=${tier}; newSpend $${editionNewResearchSpendUsd.toFixed(4)} / cap $${editionResearchCap}).`,
          );
        } else {
        const plan = createResearchPlan(
          {
            eventId: durableResearchEventId,
            title: cluster.canonicalTitle,
            summary: articles.map((a) => a.snippet).join(" ").slice(0, 800),
            topics: (cluster.primaryTopics as string[]) ?? [],
            entities: ((cluster.entitiesJson as string[]) ?? []).slice(0, 12),
            durableEventKey: durableResearchEventId,
            contentFingerprints: fingerprints,
          },
          {
            bounds: researchCfg.bounds,
            maxQueries,
          },
        );
        const researchResult: ResearchOrchestrationResult =
          await orchestrator.researchEvent(
            {
              // Durable event identity — not ephemeral cluster UUID — for cache/continuity.
              eventId: durableResearchEventId,
              title: cluster.canonicalTitle,
              summary: articles.map((a) => a.snippet).join(" ").slice(0, 800),
              topics: (cluster.primaryTopics as string[]) ?? [],
              entities: ((cluster.entitiesJson as string[]) ?? []).slice(0, 12),
              durableEventKey: durableResearchEventId,
              contentFingerprints: fingerprints,
            },
            plan,
          );
        evidencePacket = researchResult.packet;
        const packetSearchCost = researchResult.packet.researchCostUsd ?? 0;
        const spend = accountEditionResearchSpend({
          packetCostUsd: packetSearchCost,
          cacheHit: Boolean(researchResult.packet.cacheHit),
        });
        editionSearchSpentUsd += spend.newSpendUsd;
        editionCachedPacketCostUsd += spend.cachedPacketCostUsd;
        editionNewResearchSpendUsd += spend.newSpendUsd;
        editionSearchCalls += researchResult.packet.cacheHit
          ? 0
          : researchResult.diagnostics.researchQueriesExecuted ?? 0;
        researchMetrics.researchQueriesExecuted +=
          researchResult.diagnostics.researchQueriesExecuted;
        researchMetrics.documentsRetrieved +=
          researchResult.diagnostics.documentsRetrieved;
        researchMetrics.evidencePacketsBuilt += 1;
        independentCounts.push(researchResult.packet.independentSourceCount);
        if (researchResult.packet.cacheHit) researchCacheHits += 1;
        else researchCacheMisses += 1;
        const latency =
          researchResult.diagnostics.stageLatencyMs?.research ??
          Date.now() - researchStarted;
        researchLatencySamples.push(latency);
        researchWarnings.push(...researchResult.warnings);

        // Mirror file cache entry into DB using the same key formula as the
        // orchestrator so audit rows cannot collide across edition modes.
        const mirrorProviderHash = hashProviderConfig({
          providerId: researchProvider.id,
          searchEnabled: paidResearchAllowed,
          searchLimitUsd: paidResearchAllowed ? researchCfg.searchLimitUsd : 0,
          editionMode,
        });
        await upsertResearchCacheRow(db, {
          cacheKey: buildResearchCacheKey({
            eventId: durableResearchEventId,
            objectives: researchResult.packet.researchObjectives ?? [],
            workflowVersion: researchResult.packet.workflowVersion,
            providerConfigHash: mirrorProviderHash,
            contentFingerprints: fingerprints,
            editionMode,
          }),
          eventId: durableResearchEventId,
          workflowVersion: researchResult.packet.workflowVersion,
          providerConfigHash: mirrorProviderHash,
          packet: researchResult.packet,
          contentFingerprints: fingerprints,
        });
        } // end mayIssuePaid else
      } catch (err) {
        researchWarnings.push(
          `Research degraded for cluster ${clusterId}: ${err instanceof Error ? err.message : String(err)}`,
        );
        // Failed research must not destroy the edition — continue discovery-only.
        evidencePacket = null;
      }
    }

    // Primary-source connectors (permission-gated). Fixture editions may use
    // labeled fixtures; live editions require SIGNAL_PRIMARY_LIVE and never
    // attach synthetic primary evidence.
    const packetBeforePrimary = evidencePacket;
    evidencePacket = await attachPrimarySourceEvidence(
      evidencePacket,
      (cluster.primaryTopics as string[]) ?? [],
      researchWarnings,
      {
        fixtureOnly: opts.fixtureOnly,
        durableEventKey: durableResearchEventId,
        event: {
          title: cluster.canonicalTitle,
          summary: articles.map((a) => a.snippet).join(" ").slice(0, 800),
          entities: ((cluster.entitiesJson as string[]) ?? []).slice(0, 12),
        },
      },
    );
    if (evidencePacket?.primarySourceCoverage) {
      researchMetrics.primarySourceCoverageCount += 1;
    }
    // Persist primary-only or primary-enriched packets under the durable event
    // identity so unrelated events cannot overwrite each other.
    if (
      evidencePacket &&
      evidencePacket !== packetBeforePrimary &&
      evidencePacket.primarySourceCoverage
    ) {
      try {
        await packetStore.upsert(evidencePacket);
      } catch (err) {
        researchWarnings.push(
          `Primary evidence packet persist failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    const inferenceSources = articles
      .filter(
        (a) =>
          !isDiscoveryOnlyArticle({
            rawPayload: a.rawPayloadJson as Record<string, unknown> | null,
            provenance: a.provenanceJson as
              | { feedId?: string; coverageLimitations?: string }
              | undefined,
          }),
      )
      .map((a) => {
        const payload = (a.rawPayloadJson ?? {}) as {
          aiProcessingGate?: {
            allowSnippetAnalysis?: boolean;
            allowFullTextRetention?: boolean;
          };
        };
        // Missing gate → treat as unknown (not silent authorization for elevated processing).
        const gate =
          payload.aiProcessingGate ??
          aiProcessingGate("unknown");
        if (gate.allowSnippetAnalysis === false) {
          return {
            articleId: a.id,
            url: a.url,
            title: a.title,
            snippet: "",
            publisher: a.publisher,
          };
        }
        let snippet = a.snippet ?? "";
        if (!gate.allowFullTextRetention) snippet = snippet.slice(0, 600);
        return {
          articleId: a.id,
          url: a.url,
          title: a.title,
          snippet,
          publisher: a.publisher,
        };
      });

    const result = await analyzeStory({
      clusterTitle: cluster.canonicalTitle,
      topics: (cluster.primaryTopics as string[]) ?? [],
      depth,
      sources: inferenceSources,
      experienceHints: {
        horizon: horizonTargetIds.has(clusterId),
        discovery: discoveryIds.has(clusterId),
      },
      evidencePacket,
    });
    modelInfos.add(result.modelInfo);
    if (
      result.analysis.evidenceIntegrity &&
      result.analysis.evidenceIntegrity.unsupportedClaimCount > 0
    ) {
      researchMetrics.verificationFailures +=
        result.analysis.evidenceIntegrity.unsupportedClaimCount;
    }
    const projectedNotes = result.analysis.horizonNotes
      ? projectHorizonNotes(result.analysis)
      : undefined;
    let analysis: StoryAnalysis = projectedNotes
      ? { ...result.analysis, horizonNotes: projectedNotes }
      : result.analysis;

    if (horizonTargetIds.has(clusterId)) {
      const entry = buildHorizonEntry(
        {
          id: clusterId,
          title: cluster.canonicalTitle,
          topics: (cluster.primaryTopics as string[]) ?? [],
          globalImportance: cluster.globalImportance,
          discoveryScore: cluster.discoveryScore,
          summary: analysis.whatHappened,
          sourceCount: articles.length,
        },
        analysis,
        prefs,
      );
      if (entry) analysis = { ...analysis, horizonEntry: entry };
    }

    await db.insert(schema.storyAnalyses).values({
      clusterId,
      analysisJson: analysis,
      modelInfo: result.modelInfo,
      stagesJson: result.stages,
    });

    const trendKey = stableTrendKey({
      title: cluster.canonicalTitle,
      topics: (cluster.primaryTopics as string[]) ?? [],
    });
    for (const f of analysis.horizonNotes?.forecasts ?? []) {
      await db.insert(schema.forecasts).values({
        clusterId,
        userId,
        text: f.text,
        horizon: f.timeHorizon || f.horizon,
        status: f.status,
        source:
          f.attribution === "expert"
            ? "expert_attributed"
            : f.attribution === "signal_analysis"
              ? "signal_analysis"
              : "unattributed",
        trendKey,
        metaJson: {
          kind: f.kind,
          attribution: f.attribution,
          attributedTo: f.attributedTo,
          sourceUrl: f.sourceUrl,
          publisher: f.publisher,
          assumptions: f.assumptions,
          evidenceFor: f.evidenceFor,
          evidenceAgainst: f.evidenceAgainst,
          confidence: f.confidence,
          monitoringIndicators: f.monitoringIndicators,
          invalidationConditions: f.invalidationConditions,
        },
      });
    }
  }

  await revisitOpenForecasts(db, userId);

  // Cost ledger rows are already reserved/settled atomically via
  // DrizzleCostLedgerStore during research. Mirror a stage snapshot for metrics.
  try {
    const ledgerEntries = await sharedBudgetTracker.getEntries();
    if (ledgerEntries.length) {
      await appendCostStageEntries(db, ledgerEntries);
    }
  } catch (err) {
    researchWarnings.push(
      `Cost ledger snapshot failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (independentCounts.length) {
    researchMetrics.independentSourcesPerEventAvg =
      independentCounts.reduce((a, b) => a + b, 0) / independentCounts.length;
  }
  const researchCalls = researchCacheHits + researchCacheMisses;
  if (researchCalls > 0) {
    researchMetrics.cacheHitRates = {
      research: researchCacheHits / researchCalls,
    };
  }
  if (researchLatencySamples.length) {
    researchMetrics.stageLatencyMs = {
      research: Math.round(
        researchLatencySamples.reduce((a, b) => a + b, 0) /
          researchLatencySamples.length,
      ),
    };
  }
  const ledgerSnapshot = await sharedBudgetTracker.getEntries().catch(() => []);
  const cumulativeSearchSpent = ledgerSnapshot
    .filter((e) => e.stage === "search")
    .reduce((s, e) => s + (e.actualUsd ?? e.estimatedUsd), 0);
  // Edition-scoped search = sum of this run's packet costs; cumulative stays labeled.
  const usageTotals = getUsageTotals();
  researchMetrics.costByStage = [
    {
      stage: "search",
      spentUsd: editionSearchSpentUsd,
      limitUsd: paidResearchAllowed
        ? editionResearchCap > 0
          ? Math.min(researchCfg.searchLimitUsd, editionResearchCap)
          : researchCfg.searchLimitUsd
        : 0,
      calls: editionSearchCalls,
    },
    {
      // Historical cost recorded on cache-hit packets — not new edition spend.
      stage: "search_cached_packet_cost",
      spentUsd: editionCachedPacketCostUsd,
      calls: researchCacheHits,
    },
    {
      stage: "search_cumulative",
      spentUsd: cumulativeSearchSpent,
      limitUsd: paidResearchAllowed ? researchCfg.searchLimitUsd : 0,
      calls: ledgerSnapshot.filter((e) => e.stage === "search").length,
    },
    {
      // Placeholder — filled with edition inference delta in runPipeline.
      stage: "inference",
      spentUsd: 0,
      limitUsd: usageTotals.limitUsd,
      calls: 0,
    },
    {
      stage: "inference_cumulative",
      spentUsd: usageTotals.spentUsd,
      limitUsd: usageTotals.limitUsd,
      calls: usageTotals.calls,
    },
  ];

  return {
    modelInfos: [...modelInfos],
    analyzedCount: toAnalyze.length,
    editionTargets,
    researchMetrics,
    researchWarnings,
    editionSearchSpentUsd,
  };
}

/** Upsert durable Horizon trends + lifecycle events; never delete historical forecasts. */
async function persistHorizonTrends(args: {
  db: Awaited<ReturnType<typeof getDb>>;
  userId: string;
  editionId: string;
  prefs: Preferences;
  editionTargets: EditionTargets;
  analysisByCluster: Map<string, StoryAnalysis | Record<string, unknown>>;
  rankable: Array<{
    id: string;
    title: string;
    topics: string[];
    globalImportance: number;
    discoveryScore?: number;
    sourceCount?: number;
    summary?: string;
    previouslyReported?: boolean;
    materialUpdate?: boolean;
  }>;
  narratives: Array<{ id: string; title: string; topics: string[] }>;
  briefingIds?: string[];
}) {
  const {
    db,
    userId,
    editionId,
    prefs,
    analysisByCluster,
    rankable,
    narratives,
    briefingIds,
  } = args;

  const existingTrends = await db
    .select()
    .from(schema.horizonTrends)
    .where(eq(schema.horizonTrends.userId, userId));
  const byKey = new Map(existingTrends.map((t) => [t.stableKey, t]));

  // Continuity only from still-eligible, non-retired trends — never revive
  // commemorative / award packaging solely because a historical row exists.
  const priorTrendKeys = priorTrendKeysFromDump({
    horizonTrends: existingTrends.map((t) => ({
      stableKey: t.stableKey,
      title: t.title,
      status: t.status,
      entryJson: t.entryJson,
      topicsJson: t.topicsJson,
    })),
  });

  const analysisMap = new Map<string, StoryAnalysis>();
  for (const [id, raw] of analysisByCluster) {
    analysisMap.set(id, raw as StoryAnalysis);
  }

  // Enrich selection inputs with narrative continuity flags (same as export).
  const narrativeEvents = await db.select().from(schema.narrativeEvents);
  const previouslyReported = new Set<string>();
  const materialUpdate = new Set<string>();
  for (const ev of narrativeEvents) {
    if (!ev.clusterId) continue;
    if (ev.kind === "previously_reported") previouslyReported.add(ev.clusterId);
    if (ev.kind === "material_update") materialUpdate.add(ev.clusterId);
  }
  const enrichedRankable = rankable.map((r) => ({
    ...r,
    previouslyReported: r.previouslyReported ?? previouslyReported.has(r.id),
    materialUpdate: r.materialUpdate ?? materialUpdate.has(r.id),
  }));

  // Distinct trend workflow — multi-event association, not one-story repackaging.
  const trendEntries = composeTrendIntelligence(
    enrichedRankable,
    analysisMap,
    prefs,
    {
      briefingIds: briefingIds ?? args.editionTargets.briefing.map((b) => b.id),
      narratives,
      priorTrendKeys,
      maxEntries: HORIZON_ENTRY_MAX,
    },
  );

  for (const entry of trendEntries) {
    const prior = byKey.get(entry.trendKey);
    const leadId = entry.clusterIds[0];
    const leadStory = rankable.find((r) => r.id === leadId);
    const analysis = leadId ? analysisMap.get(leadId) : undefined;
    const lifecycle = inferLifecycleFromEvidence(
      prior ? String((prior.entryJson as HorizonEntry)?.recentChange ?? "") : undefined,
      [
        entry.emergingDevelopment,
        entry.whyItMattersOverTime,
        entry.recentChange ?? "",
        ...entry.supportingEvidence,
        ...(analysis?.horizonNotes?.facts ?? []),
      ],
    );
    const finalized: HorizonEntry = { ...entry, lifecycle };
    const narrativeId =
      finalized.suggestedNarrativeId ??
      suggestNarrativeLink(
        { title: finalized.title, topics: leadStory?.topics ?? [] },
        narratives,
      );
    const now = new Date();

    if (prior) {
      await db
        .update(schema.horizonTrends)
        .set({
          title: finalized.title,
          topicsJson: leadStory?.topics ?? [],
          status: finalized.lifecycle,
          entryJson: finalized,
          narrativeId: narrativeId ?? prior.narrativeId,
          lastSeenAt: now,
        })
        .where(eq(schema.horizonTrends.id, prior.id));
      await db.insert(schema.horizonTrendEvents).values({
        trendId: prior.id,
        editionId,
        kind: finalized.lifecycle,
        summary: `${finalized.lifecycle}: ${finalized.emergingDevelopment.slice(0, 180)}`,
        evidenceJson: finalized.supportingEvidence.slice(0, 6),
      });
    } else {
      const [created] = await db
        .insert(schema.horizonTrends)
        .values({
          userId,
          stableKey: finalized.trendKey,
          title: finalized.title,
          topicsJson: leadStory?.topics ?? [],
          status: finalized.lifecycle,
          entryJson: finalized,
          narrativeId: narrativeId ?? null,
          firstSeenAt: now,
          lastSeenAt: now,
        })
        .returning();
      if (created) {
        await db.insert(schema.horizonTrendEvents).values({
          trendId: created.id,
          editionId,
          kind: "emerging",
          summary: `Newly tracked: ${finalized.emergingDevelopment.slice(0, 180)}`,
          evidenceJson: finalized.supportingEvidence.slice(0, 6),
        });
      }
    }
  }

  // Hide stale / newly-ineligible trends from the reader surface without deleting
  // historical rows or forecast register entries.
  const retirements = planStaleHorizonRetirements({
    existing: existingTrends.map((t) => ({
      stableKey: t.stableKey,
      title: t.title,
      status: t.status,
      entryJson: t.entryJson,
      topicsJson: t.topicsJson,
    })),
    activeTrendKeys: trendEntries.map((e) => e.trendKey),
  });
  for (const retirement of retirements) {
    const prior = byKey.get(retirement.stableKey);
    if (!prior || prior.status === HORIZON_RETIRED_STATUS) continue;
    await db
      .update(schema.horizonTrends)
      .set({
        status: HORIZON_RETIRED_STATUS,
        // Keep entryJson / title / firstSeenAt intact for historical inspection.
        lastSeenAt: prior.lastSeenAt,
      })
      .where(eq(schema.horizonTrends.id, prior.id));
    await db.insert(schema.horizonTrendEvents).values({
      trendId: prior.id,
      editionId,
      kind: HORIZON_RETIRED_STATUS,
      summary: `Retired from reader surface: ${retirement.reason}`.slice(0, 240),
      evidenceJson: [],
    });
  }
}

/** Match detached/open forecasts against new edition evidence; never invent outcomes. */
async function revisitOpenForecasts(
  db: Awaited<ReturnType<typeof getDb>>,
  userId: string,
) {
  const prior = await db
    .select()
    .from(schema.forecasts)
    .where(eq(schema.forecasts.userId, userId));
  const openish = prior.filter((f) => f.status === "open" || f.status === "revisited");
  if (!openish.length) return;

  const analyses = await db.select().from(schema.storyAnalyses);
  const evidenceLines: string[] = [];
  for (const row of analyses) {
    const analysis = row.analysisJson as {
      whatHappened?: string;
      whyItMatters?: string;
      implications?: string;
      horizonNotes?: {
        facts?: string[];
        expertPredictions?: string[];
        aiAnalysis?: string[];
        forecasts?: Array<{ text: string }>;
        monitoringSignals?: string[];
      };
    };
    evidenceLines.push(
      analysis.whatHappened ?? "",
      analysis.whyItMatters ?? "",
      analysis.implications ?? "",
      ...(analysis.horizonNotes?.facts ?? []),
      ...(analysis.horizonNotes?.expertPredictions ?? []),
      ...(analysis.horizonNotes?.aiAnalysis ?? []),
      ...(analysis.horizonNotes?.monitoringSignals ?? []),
      ...(analysis.horizonNotes?.forecasts ?? []).map((f) => f.text),
    );
  }

  const decisions = revisitForecastRegister(
    openish.map((f) => ({
      id: f.id,
      text: f.text,
      horizon: f.horizon,
      status: f.status as "open" | "revisited" | "confirmed" | "falsified" | "expired",
      source: f.source,
      clusterId: f.clusterId,
      revisitNote: f.revisitNote,
    })),
    evidenceLines,
    // Keep unmatched open forecasts visible on Horizon; only expire when no signal at all.
    { expireUnmatchedOpen: evidenceLines.filter(Boolean).length === 0 },
  );

  for (const d of decisions) {
    const priorRow = openish.find((o) => o.id === d.id);
    if (!priorRow) continue;
    if (d.status === priorRow.status && !d.revisitedAt) continue;
    await db
      .update(schema.forecasts)
      .set({
        status: d.status,
        revisitedAt: d.revisitedAt ? new Date(d.revisitedAt) : new Date(),
        revisitNote: d.revisitNote ?? priorRow.revisitNote,
      })
      .where(eq(schema.forecasts.id, d.id));
  }
}

async function buildEdition(
  db: Awaited<ReturnType<typeof getDb>>,
  userId: string,
  prefs: Preferences,
  warnings: string[],
  modelInfo: string,
  isFixture: boolean,
  _liveInserted: number,
  metrics: Record<string, unknown>,
  editionTargets: EditionTargets,
) {
  const clusters = await db.select().from(schema.storyClusters);
  const analyses = await db.select().from(schema.storyAnalyses);
  const analysisByCluster = new Map(
    analyses.map((a) => [a.clusterId, a.analysisJson as Record<string, unknown>]),
  );
  const links = await db.select().from(schema.clusterArticles);
  const editionArticles = await db.select().from(schema.rawArticles);
  const sourceCountByCluster = new Map<string, number>();
  const relationKindsByCluster = new Map<string, string[]>();
  const publishersByCluster = new Map<string, string[]>();
  const freshnessByCluster = new Map<string, number>();
  const editionNowMs = Date.now();
  for (const l of links) {
    sourceCountByCluster.set(
      l.clusterId,
      (sourceCountByCluster.get(l.clusterId) ?? 0) + 1,
    );
    const kinds = relationKindsByCluster.get(l.clusterId) ?? [];
    kinds.push(l.relationKind);
    relationKindsByCluster.set(l.clusterId, kinds);
    const article = editionArticles.find((a) => a.id === l.articleId);
    if (!article) continue;
    if (article.publisher) {
      const pubs = publishersByCluster.get(l.clusterId) ?? [];
      if (!pubs.includes(article.publisher)) pubs.push(article.publisher);
      publishersByCluster.set(l.clusterId, pubs);
    }
    const publishedMs = article.publishedAt?.getTime?.() ?? null;
    if (publishedMs && Number.isFinite(publishedMs)) {
      const hours = Math.max(0, (editionNowMs - publishedMs) / 3_600_000);
      const prev = freshnessByCluster.get(l.clusterId);
      freshnessByCluster.set(
        l.clusterId,
        prev == null ? hours : Math.min(prev, hours),
      );
    }
  }

  const completenessByCluster = new Map<string, number>();
  for (const l of links) {
    const article = editionArticles.find((a) => a.id === l.articleId);
    const q = (article?.rawPayloadJson as { qualityScore?: number } | undefined)
      ?.qualityScore;
    if (typeof q === "number") {
      const prev = completenessByCluster.get(l.clusterId);
      completenessByCluster.set(
        l.clusterId,
        prev == null ? q : Math.max(prev, q),
      );
    }
  }

  const rankable = clusters.map((c) => ({
    id: c.id,
    title: c.canonicalTitle,
    topics: (c.primaryTopics as string[]) ?? [],
    globalImportance: c.globalImportance,
    discoveryScore: c.discoveryScore,
    sourceCount: sourceCountByCluster.get(c.id) ?? 1,
    relationKinds: relationKindsByCluster.get(c.id) ?? [],
    publishers: publishersByCluster.get(c.id) ?? [],
    freshnessHours: freshnessByCluster.get(c.id),
    informationCompleteness: completenessByCluster.get(c.id),
    summary: String(
      (analysisByCluster.get(c.id) as { whatHappened?: string } | undefined)
        ?.whatHappened ?? "",
    ),
  }));

  // Use frozen pre-analysis targets — do not re-select with summaries (would
  // pull in clusters that were never analyzed).
  const missingAnalysis = [
    ...editionTargets.briefing,
    ...editionTargets.horizon,
    ...editionTargets.discovery,
  ].filter((item) => !analysisByCluster.has(item.id));
  if (missingAnalysis.length) {
    warnings.push(
      `Edition targets missing analysis (skipped): ${missingAnalysis
        .map((m) => m.id)
        .slice(0, 8)
        .join(", ")}`,
    );
  }

  const bubbleAudit = auditAntiFilterBubble(
    editionTargets.briefing
      .map((b) => rankable.find((r) => r.id === b.id)!)
      .filter(Boolean),
    rankable,
    prefs,
    editionTargets.discovery
      .map((d) => rankable.find((r) => r.id === d.id)!)
      .filter(Boolean),
  );
  if (!bubbleAudit.ok) {
    warnings.push(`Personalization audit: ${bubbleAudit.notes.join(" ")}`);
  }

  const editionDate = todayInTz(prefs.timezone);
  const existing = await db
    .select()
    .from(schema.editions)
    .where(
      and(
        eq(schema.editions.userId, userId),
        eq(schema.editions.editionDate, editionDate),
      ),
    );
  const nextVersion =
    existing.reduce((max, e) => Math.max(max, e.version ?? 1), 0) + 1;

  // Archive prior current editions for this date (keep shells for history).
  for (const e of existing) {
    if (e.isCurrent) {
      await db
        .update(schema.editions)
        .set({ isCurrent: false })
        .where(eq(schema.editions.id, e.id));
    }
  }

  const [edition] = await db
    .insert(schema.editions)
    .values({
      userId,
      editionDate,
      version: nextVersion,
      isCurrent: true,
      status: "ready",
      modelInfo,
      warningsJson: warnings,
      isFixture,
      metricsJson: metrics,
    })
    .returning();

  const rankingByCluster = new Map<string, RankingExplanation>();

  const insertItems = async (
    experience: "briefing" | "horizon" | "discovery" | "following",
    items: Array<{ id: string; relevance?: number }>,
  ) => {
    let rank = 1;
    for (const item of items) {
      const analysis = analysisByCluster.get(item.id);
      if (!analysis) continue;
      const story = rankable.find((r) => r.id === item.id)!;
      const ranking = annotateRankingWithPersonalization(
        explainInclusion(story, prefs, { experience, rank }),
        story,
        prefs,
      );
      rankingByCluster.set(item.id, ranking);
      await db.insert(schema.editionItems).values({
        editionId: edition!.id,
        clusterId: item.id,
        experience,
        rank: rank++,
        relevanceScore: item.relevance ?? 0,
        rankingJson: ranking,
        analysisJson: { ...analysis, ranking },
      });
      const existingCluster = (
        await db
          .select({ significanceJson: schema.storyClusters.significanceJson })
          .from(schema.storyClusters)
          .where(eq(schema.storyClusters.id, item.id))
          .limit(1)
      )[0];
      await db
        .update(schema.storyClusters)
        .set({
          significanceJson: mergeClusterSignificance(
            existingCluster?.significanceJson,
            ranking as unknown as Record<string, unknown>,
          ),
        })
        .where(eq(schema.storyClusters.id, item.id));
    }
  };

  await insertItems("briefing", editionTargets.briefing);
  await insertItems("horizon", editionTargets.horizon);
  await insertItems("discovery", editionTargets.discovery);

  const narratives = await db
    .select()
    .from(schema.narratives)
    .where(eq(schema.narratives.userId, userId));

  await persistHorizonTrends({
    db,
    userId,
    editionId: edition!.id,
    prefs,
    editionTargets,
    analysisByCluster: analysisByCluster as Map<string, StoryAnalysis>,
    rankable,
    narratives: narratives.map((n) => ({
      id: n.id,
      title: n.title,
      topics: (n.topics as string[]) ?? [],
    })),
    briefingIds: editionTargets.briefing.map((b) => b.id),
  });

  // Backfill durable keys on existing narratives (idempotent).
  for (const n of narratives) {
    if (!n.durableKey) {
      await db
        .update(schema.narratives)
        .set({
          durableKey: makeNarrativeDurableKey(
            n.title,
            (n.topics as string[]) ?? [],
          ),
        })
        .where(eq(schema.narratives.id, n.id));
    }
  }

  const followed = activeNarratives(
    narratives.map((n) => ({
      id: n.id,
      title: n.title,
      description: n.description,
      topics: (n.topics as string[]) ?? [],
      durableKey: n.durableKey,
      identityKind: n.identityKind,
      currentState: n.currentState,
    })),
    prefs.followedNarrativeIds,
  );

  // Keep unread history; only clear duplicate unread for this run's dedupe keys.
  const existingNotes = await db
    .select()
    .from(schema.notifications)
    .where(eq(schema.notifications.userId, userId));
  const seenDedupe = new Set(
    existingNotes.map((n) => n.dedupeKey).filter(Boolean),
  );

  for (const narrative of followed) {
    const scored = clusters
      .map((c) => {
        const analysis = analysisByCluster.get(c.id) as
          | {
              whatHappened?: string;
              whyItMatters?: string;
              implications?: string;
              narrativeContinuity?: string;
              evidenceIntegrity?: {
                contradictionNotes?: string[];
                independenceNotes?: string[];
              };
            }
          | undefined;
        const sourceCount = sourceCountByCluster.get(c.id) ?? 1;
        const match = matchStoryToNarrative(narrative, {
          clusterId: c.id,
          title: c.canonicalTitle,
          topics: (c.primaryTopics as string[]) ?? [],
          summary: analysis?.whatHappened,
          body: analysis?.narrativeContinuity ?? analysis?.whyItMatters,
          implications: analysis?.implications,
          contradictionNotes: analysis?.evidenceIntegrity?.contradictionNotes,
          globalImportance: c.globalImportance,
          stableKey: c.stableKey,
          publisherCount: sourceCount,
        });
        return match ? { cluster: c, match, analysis, sourceCount } : null;
      })
      .filter((x): x is NonNullable<typeof x> => x != null)
      .sort((a, b) => b.match.score - a.match.score)
      .slice(0, 3);

    for (const { cluster: match, match: link, analysis, sourceCount } of scored) {
      if (!analysis) continue;
      const story = rankable.find((r) => r.id === match.id)!;
      const ranking = annotateRankingWithPersonalization(
        rankingByCluster.get(match.id) ??
          explainInclusion(story, prefs, {
            experience: "following",
            rank: 1,
          }),
        story,
        prefs,
      );
      ranking.whyIncluded = `${link.reason} ${ranking.whyIncluded}`;
      await db.insert(schema.editionItems).values({
        editionId: edition!.id,
        clusterId: match.id,
        experience: "following",
        rank: 1,
        relevanceScore: match.globalImportance,
        rankingJson: ranking,
        analysisJson: {
          ...analysis,
          ranking,
          narrativeContinuity: analysis.narrativeContinuity ?? link.reason,
        },
      });

      // Attach cluster to durable narrative identity (survives rebuild via narrative_id).
      await db
        .update(schema.storyClusters)
        .set({ narrativeId: narrative.id })
        .where(eq(schema.storyClusters.id, match.id));

      const prior = await db
        .select()
        .from(schema.narrativeEvents)
        .where(eq(schema.narrativeEvents.narrativeId, narrative.id));
      const knowledge = buildNarrativeKnowledge(
        narrative.id,
        prior.map((p) => ({
          id: p.id,
          clusterId: p.clusterId,
          kind: p.kind,
          summary: p.summary,
          changeKind: p.changeKind,
          dedupeKey: p.dedupeKey,
          createdAt: p.createdAt,
          isAiSpeculation: p.isAiSpeculation,
        })),
      );
      // Prefer durable event identity when loading researched evidence for Following.
      const followIdentity = clusterIdentity(match);
      const followEventId =
        followIdentity.durableEventKey || match.stableKey || match.id;
      const packetRows = await db
        .select()
        .from(schema.evidencePackets)
        .where(eq(schema.evidencePackets.eventId, followEventId))
        .orderBy(desc(schema.evidencePackets.createdAt))
        .limit(1);
      const followPacket = packetRows[0]?.packetJson
        ? (() => {
            const parsed = EvidencePacketSchema.safeParse(packetRows[0]!.packetJson);
            return parsed.success ? parsed.data : null;
          })()
        : null;
      const followAssessment = assessFollowingFromPacket(
        knowledge,
        {
          clusterId: match.id,
          title: match.canonicalTitle,
          topics: (match.primaryTopics as string[]) ?? [],
          summary: analysis.whatHappened,
          body: analysis.implications,
          implications: analysis.implications,
          contradictionNotes: analysis.evidenceIntegrity?.contradictionNotes,
          globalImportance: match.globalImportance,
          stableKey: match.stableKey,
          publisherCount: sourceCount,
        },
        followPacket,
        {
          quietRepetitive: prefs.notifications.quietRepetitiveCoverage !== false,
        },
      );
      const decision = followAssessment.decision;
      if (decision.skipPersist) continue;

      await db.insert(schema.narrativeEvents).values({
        narrativeId: narrative.id,
        clusterId: match.id,
        kind: decision.kind,
        changeKind: decision.changeKind,
        summary: decision.summary,
        whyItMatters: decision.whyItMatters,
        dedupeKey: decision.dedupeKey,
        evidenceJson: [
          ...decision.novelSignals.slice(0, 6),
          followAssessment.rationale,
          ...(followAssessment.packetBacked
            ? []
            : [
                "Following decision lacked a usable researched evidence packet — lexical/heuristic only; not independent source proof.",
              ]),
        ].slice(0, 10),
        isAiSpeculation: false,
      });

      await db
        .update(schema.narratives)
        .set({
          currentState: analysis.whatHappened?.slice(0, 500) ?? match.canonicalTitle,
          whyItMattersNow: decision.whyItMatters,
          uncertaintiesJson: decision.remainingUncertainties,
          lastChangeKind: decision.changeKind,
          lastChangeSummary: decision.summary,
          ...(decision.kind === "material_update"
            ? { lastMaterialUpdateAt: new Date() }
            : {}),
        })
        .where(eq(schema.narratives.id, narrative.id));

      // Reattach chats that were preserved by narrative_id during cluster rotation.
      await db
        .update(schema.storyChats)
        .set({ clusterId: match.id, updatedAt: new Date() })
        .where(eq(schema.storyChats.narrativeId, narrative.id));

      if (
        prefs.notifications.inAppMeaningfulUpdates &&
        shouldNotifyMaterialUpdate({
          decision,
          dedupeKey: notificationDedupeKey(narrative.id, decision.dedupeKey),
          existingNotificationDedupeKeys: seenDedupe,
        })
      ) {
        const dedupe = notificationDedupeKey(narrative.id, decision.dedupeKey);
        seenDedupe.add(dedupe);
        const intents = buildPushIntent({
          userId,
          title: `Update on “${narrative.title}”`,
          body: `${decision.changeKind.replace(/_/g, " ")}: ${match.canonicalTitle}`,
          meta: {
            narrativeId: narrative.id,
            clusterId: match.id,
            changeKind: decision.changeKind,
            novelSignals: decision.novelSignals.slice(0, 6),
            continuity: decision.continuityNote,
            whyItMatters: decision.whyItMatters,
          },
          preparePushLater: prefs.notifications.preparePushLater,
        });
        for (const intent of intents) {
          if (intent.channel === "in_app") {
            await db.insert(schema.notifications).values({
              userId,
              kind: "meaningful_update",
              title: intent.title,
              body: intent.body,
              narrativeId: narrative.id,
              dedupeKey: dedupe,
              metaJson: intent.meta ?? {},
            });
          }
        }
      }
    }
  }

  return edition!;
}

async function main() {
  loadRootEnv();
  const fixtureOnly =
    process.argv.includes("--fixture") ||
    process.env.SIGNAL_DATA_MODE === "fixture";
  const allowLive =
    !fixtureOnly &&
    process.env.SIGNAL_ALLOW_LIVE_RSS !== "false" &&
    process.env.SIGNAL_DATA_MODE !== "fixture";

  const db = await getDb();
  const users = await db.select().from(schema.users);
  if (!users.length) throw new Error("No user found. Run pnpm db:seed first.");
  const user = users[0]!;
  const prefs = PreferencesSchema.parse(user.settingsJson ?? {});
  const editionDate = todayInTz(prefs.timezone);
  const mode = fixtureOnly ? "fixture" : "live";
  const jobKey = `edition:${user.id}:${editionDate}:${mode}`;

  const existingJob = await db
    .select()
    .from(schema.jobs)
    .where(eq(schema.jobs.jobKey, jobKey));
  if (existingJob[0]?.status === "running") {
    console.log(`Job ${jobKey} already running — exiting (idempotent).`);
    await closeDb();
    return;
  }
  if (existingJob.length) {
    await db
      .update(schema.jobs)
      .set({
        status: "running",
        attempts: (existingJob[0]!.attempts ?? 0) + 1,
        updatedAt: new Date(),
        payloadJson: { mode, editionDate },
      })
      .where(eq(schema.jobs.jobKey, jobKey));
  } else {
    await db.insert(schema.jobs).values({
      jobKey,
      kind: "edition_pipeline",
      status: "running",
      attempts: 1,
      payloadJson: { mode, editionDate },
    });
  }

  const [pipelineRun] = await db
    .insert(schema.pipelineRuns)
    .values({ jobKey, status: "running", metricsJson: {} })
    .returning();

  const startedAt = new Date().toISOString();
  // Edition-scoped LLM cost checkpoint — does NOT reset cumulative experiment spend.
  const runMetricsCheckpoint = beginRunMetrics();
  const warnings: string[] = [];
  let health: Array<{
    name: string;
    ok: boolean;
    latencyMs?: number;
    error?: string;
    coverageMode?: "headline" | "excerpt" | "full";
  }> = [];
  let liveInserted = 0;
  let fixtureInserted = 0;
  let articlesRejected = 0;
  let articlesDeduped = 0;
  let articlesSeenIngest = 0;
  let discoveryPhase4: {
    sourcesEnabled?: number;
    sourcesHealthy?: number;
    articlesDiscovered?: number;
    articlesAccepted?: number;
    articlesDeduped?: number;
    gdeltEnabled?: boolean;
    gdeltArticles?: number;
    stageLatencyMs?: Record<string, number>;
  } = {};

  try {
    const feeds = await db.select().from(schema.sourceFeeds);
    const fixtureFeed = feeds.find((f) => f.kind === "fixture");

    // Do not silently co-ingest fixtures with live — keep corpora separate.
    if (fixtureOnly || !allowLive) {
      fixtureInserted = await ingestFixtures(db, fixtureFeed?.id);
      articlesSeenIngest = fixtureInserted;
      console.log(`Ingested ${fixtureInserted} fixture articles.`);
      warnings.push(
        "DEGRADED: Fixture mode — heuristic/demo corpus. Not live news acquisition.",
      );
    } else {
      const live = await ingestLive(db);
      liveInserted = live.inserted;
      articlesRejected = live.stats.rejected;
      articlesDeduped = live.stats.deduped;
      articlesSeenIngest = live.stats.seen;
      warnings.push(...live.warnings);
      health = live.health;
      discoveryPhase4 = {
        sourcesEnabled: live.discoveryFunnel.sourcesEnabled,
        sourcesHealthy: live.discoveryFunnel.sourcesHealthy,
        articlesDiscovered: live.discoveryFunnel.articlesDiscovered,
        articlesAccepted: live.discoveryFunnel.articlesAccepted,
        articlesDeduped: live.discoveryFunnel.articlesDeduped,
        gdeltEnabled: live.gdeltEnabled,
        gdeltArticles: live.gdeltArticles,
        stageLatencyMs: { discovery: live.discoveryLatencyMs },
      };
      console.log(
        `Ingested ${liveInserted} live RSS articles (seen=${live.stats.seen}, rejected=${live.stats.rejected}, deduped=${live.stats.deduped}).`,
      );
      if (liveInserted === 0) {
        warnings.push(
          "Live ingest returned 0 new articles. Fixture corpus was not co-ingested.",
        );
      }
    }

    // Archive current editions; item snapshots stay attached to archived rows.
    const currentEditions = await db
      .select()
      .from(schema.editions)
      .where(eq(schema.editions.isCurrent, true));
    for (const e of currentEditions) {
      await db
        .update(schema.editions)
        .set({ isCurrent: false })
        .where(eq(schema.editions.id, e.id));
    }
    if (currentEditions.length) {
      warnings.push(
        `Archived ${currentEditions.length} prior edition(s) with item snapshots (analysis_json retained; cluster_ids detached on rebuild).`,
      );
    }

    const llmCfg = getLlmConfig();
    writeProgress({
      status: "running",
      phase: "cluster",
      message: "Rebuilding clusters",
      provider: llmCfg.provider,
      model: llmCfg.provider === "ollama" ? llmCfg.ollamaModel : llmCfg.openaiModel,
      startedAt: startedAt,
    });

    const { clusterIds, articleCount } = await rebuildClusters(db, {
      fixtureOnly: fixtureOnly || !allowLive,
    });
    console.log(`Built ${clusterIds.length} clusters from ${articleCount} articles.`);

    const {
      modelInfos,
      analyzedCount,
      editionTargets,
      researchMetrics,
      researchWarnings,
    } = await analyzeClusters(db, clusterIds, prefs.depth, user.id, prefs, {
      fixtureOnly: fixtureOnly || !allowLive,
    });
    warnings.push(...researchWarnings);
    const modelInfo = modelInfos.join(",") || "heuristic-v2-single-pass";

    const runLedger = getRunLedgerDelta(runMetricsCheckpoint);
    const runCost = summarizeRunLedger(runLedger);
    for (const entry of runLedger) {
      await db.insert(schema.llmUsage).values({
        provider: entry.provider,
        model: entry.model,
        operation: entry.operation,
        inputTokensEst: entry.inputTokensEst,
        outputTokensEst: entry.outputTokensEst,
        latencyMs: entry.latencyMs,
        estimatedCostUsd: entry.estimatedCostUsd,
        cacheHit: entry.cacheHit,
        metaJson: {
          cachedInputTokens: entry.cachedInputTokens ?? 0,
          reasoningTokens: entry.reasoningTokens ?? 0,
          cacheSavingsUsd: entry.cacheSavingsUsd ?? 0,
          failureClass: entry.failureClass ?? "none",
          truncated: entry.truncated ?? false,
          doneReason: entry.doneReason,
          reservedUsd: entry.reservedUsd,
        },
      });
    }

    const usageTotals = getUsageTotals();
    // Edition provider comes from analyses; runtime may differ (DevPanel labels both).
    const editionProvider = /openai/i.test(modelInfo)
      ? "openai"
      : /ollama/i.test(modelInfo)
        ? "ollama"
        : /heuristic/i.test(modelInfo)
          ? "heuristic"
          : llmCfg.provider;
    const editionModel =
      modelInfos.find((m) => !/heuristic|failed|unavailable/i.test(m)) ??
      (llmCfg.provider === "ollama" ? llmCfg.ollamaModel : llmCfg.openaiModel);

    // Fill edition-scoped inference into phase4 cost stages.
    researchMetrics.costByStage = researchMetrics.costByStage.map((s) =>
      s.stage === "inference"
        ? {
            ...s,
            spentUsd: runCost.costUsd,
            calls: runCost.calls,
          }
        : s,
    );

    const llmMetrics = {
      provider: editionProvider,
      model: editionModel,
      calls: runCost.calls,
      cacheHits: runCost.cacheHits,
      estimatedCostUsd: runCost.costUsd,
      totalLatencyMs: runCost.latencyMs,
      degraded:
        editionProvider === "heuristic" ||
        modelInfos.some((m) => /heuristic|failed|unavailable|AI_INFERENCE/i.test(m)),
      validationFailures: getValidationFailureCount(),
      reasoningEffort:
        llmCfg.provider === "openai" ? llmCfg.openaiReasoningEffort : undefined,
      inputTokens: runCost.inputTokens,
      cachedInputTokens: runCost.cachedInputTokens,
      outputTokens: runCost.outputTokens,
      reasoningTokens: runCost.reasoningTokens,
      cacheSavingsUsd: Number(runCost.cacheSavingsUsd.toFixed(6)),
      spendingLimitUsd: usageTotals.limitUsd,
      remainingBudgetUsd: usageTotals.remainingUsd,
      cumulativeSpendUsd: usageTotals.spentUsd,
      runtimeProvider: llmCfg.provider,
      runtimeModel:
        llmCfg.provider === "ollama" ? llmCfg.ollamaModel : llmCfg.openaiModel,
      costScope: "edition" as const,
    };

    writeProgress({
      status: "running",
      phase: "edition",
      message: "Building edition from analyses (prior edition remains readable until swap)",
      provider: llmCfg.provider,
      model: llmMetrics.model,
      cacheHits: llmMetrics.cacheHits,
      validationFailures: llmMetrics.validationFailures,
      inferenceMs: llmMetrics.totalLatencyMs,
    });

    const metrics = PipelineMetricsSchema.parse({
      runId: pipelineRun!.id,
      startedAt,
      finishedAt: new Date().toISOString(),
      mode: fixtureOnly ? "fixture" : "live",
      articlesSeen: Math.max(articleCount, articlesSeenIngest),
      articlesInserted: fixtureInserted + liveInserted,
      articlesRejected,
      articlesDeduped,
      clustersBuilt: clusterIds.length,
      shortlisted: analyzedCount,
      analysesCompleted: analyzedCount,
      sourceHealth: health,
      llm: llmMetrics,
      phase4: {
        ...researchMetrics,
        ...discoveryPhase4,
        // Preserve research stageLatencyMs while merging discovery latency.
        stageLatencyMs: {
          ...(researchMetrics.stageLatencyMs ?? {}),
          ...(discoveryPhase4.stageLatencyMs ?? {}),
        },
        editionCompletion: "ok",
      },
      warnings,
    });

    const edition = await buildEdition(
      db,
      user.id,
      prefs,
      warnings,
      modelInfo,
      fixtureOnly || !allowLive,
      liveInserted,
      metrics,
      editionTargets,
    );

    metrics.editionVersion = edition.version;
    metrics.finishedAt = new Date().toISOString();

    await db
      .update(schema.editions)
      .set({ metricsJson: metrics })
      .where(eq(schema.editions.id, edition.id));

    await db
      .update(schema.pipelineRuns)
      .set({ status: "ok", finishedAt: new Date(), metricsJson: metrics })
      .where(eq(schema.pipelineRuns.id, pipelineRun!.id));

    await db
      .update(schema.jobs)
      .set({ status: "ok", updatedAt: new Date() })
      .where(eq(schema.jobs.jobKey, jobKey));

    writeProgress({
      status: "ok",
      phase: "done",
      message: `Edition ${edition.editionDate} v${edition.version} ready`,
      provider: llmCfg.provider,
      model: llmMetrics.model,
      cacheHits: llmMetrics.cacheHits,
      validationFailures: llmMetrics.validationFailures,
      inferenceMs: llmMetrics.totalLatencyMs,
      current: analyzedCount,
      total: analyzedCount,
    });

    console.log(
      `Edition ${edition.editionDate} v${edition.version} ready (${edition.id}). model=${modelInfo}`,
    );
    console.log(
      "Cost bands (gpt-6.2-sol experiment list rates; Ollama ≈ $0 API):",
      JSON.stringify(estimateOperatingCosts()),
    );
    if (warnings.length) {
      console.log("Warnings:");
      for (const w of warnings.slice(0, 20)) console.log(` - ${w}`);
    }
  } catch (err) {
    writeProgress({
      status: "failed",
      phase: "failed",
      message: "Pipeline failed",
      lastError: err instanceof Error ? err.message : String(err),
    });
    await db
      .update(schema.jobs)
      .set({ status: "failed", updatedAt: new Date() })
      .where(eq(schema.jobs.jobKey, jobKey));
    await db
      .update(schema.pipelineRuns)
      .set({
        status: "failed",
        finishedAt: new Date(),
        errorText: err instanceof Error ? err.message : String(err),
      })
      .where(eq(schema.pipelineRuns.id, pipelineRun!.id));
    throw err;
  } finally {
    await closeDb();
    touchDbRefresh();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
