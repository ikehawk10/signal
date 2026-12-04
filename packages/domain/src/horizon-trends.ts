/**
 * Horizon trend intelligence — multi-event structural trends, not single-story
 * Briefing repackaging. Prefer fewer durable trends over a filled quota.
 */

import type {
  HorizonEntry,
  HorizonLifecycle,
  Preferences,
  StoryAnalysis,
} from "./schemas.js";
import { PreferencesSchema, StoryAnalysisSchema } from "./schemas.js";
import { sanitizeReaderProse } from "./editorial-synthesis.js";
import {
  AWARD_CEREMONY_RE,
  COMMEMORATIVE_RE,
  assessHorizonEligibility,
  associateClustersToTrends,
  countIndependentDevelopments,
  HORIZON_ENTRY_MAX,
  projectHorizonNotes,
  suggestNarrativeLink,
  type HorizonFitStory,
  type NarrativeHint,
  type TrendAssociation,
} from "./horizon.js";
import { personalRelevance } from "./personalization.js";

// Re-export association helper for callers that import from this module.
export { associateClustersToTrends, countIndependentDevelopments };

const DIAGNOSTIC_RE =
  /\b(PACKET_|RESEARCH_|BRIEFING_|VERIFICATION_|DEGRADED:|INSUFFICIENT_EVIDENCE|UNCERTAIN:|EDITORIAL_|MISLEADING_HEADLINE|Provider |prompt signal-analyze)\b/i;

const PUBLISHER_EXCERPT_RE = /^[\w .&'-]{2,40}:\s+/;

/** Minimum distinct *independent* developments to publish a new trend. */
export const TREND_MIN_CLUSTER_SUPPORT = 2;

/** Row statuses that remain visible on the reader Horizon surface. */
export const HORIZON_READER_VISIBLE_STATUSES = [
  "emerging",
  "strengthening",
  "weakening",
  "revised",
  "stable",
] as const;

/** Persisted but hidden from the reading experience — history retained. */
export const HORIZON_RETIRED_STATUS = "retired";

export type TrendComposeOptions = {
  briefingIds?: Iterable<string>;
  narratives?: NarrativeHint[];
  /** Prior durable trend keys — continuity can justify a single-cluster update. */
  priorTrendKeys?: Map<string, HorizonLifecycle> | Set<string>;
  maxEntries?: number;
  minClusterSupport?: number;
};

export type PersistedHorizonTrendRow = {
  stableKey: string;
  title: string;
  status: string;
  entryJson?: unknown;
  topicsJson?: unknown;
};

export type StaleTrendRetirement = {
  stableKey: string;
  title: string;
  reason: string;
};

/**
 * Distinct Horizon workflow: associate eligible clusters into durable trends,
 * require sustained multi-event (or continuity) evidence, then synthesize
 * reader-facing trend intelligence — not a one-story analysis dump.
 */
export function composeTrendIntelligence(
  stories: HorizonFitStory[],
  analysisById: Map<string, StoryAnalysis>,
  prefs: Preferences,
  opts?: TrendComposeOptions,
): HorizonEntry[] {
  const maxEntries = opts?.maxEntries ?? HORIZON_ENTRY_MAX;
  const minSupport = opts?.minClusterSupport ?? TREND_MIN_CLUSTER_SUPPORT;
  const priorKeys = opts?.priorTrendKeys;
  const hasPrior = (key: string) => {
    if (!priorKeys) return false;
    if (priorKeys instanceof Set) return priorKeys.has(key);
    return priorKeys.has(key);
  };

  const enriched: HorizonFitStory[] = stories.map((s) => ({
    ...s,
    analysis: analysisById.get(s.id) ?? s.analysis,
    summary: s.summary ?? analysisById.get(s.id)?.whatHappened ?? s.summary,
  }));

  const associations = associateClustersToTrends(enriched).filter((assoc) => {
    const independentCount = countIndependentDevelopments(assoc.stories);
    if (independentCount >= minSupport) return true;
    if (hasPrior(assoc.trendKey) && independentCount >= 1) {
      // Continuity updates require the lead to still clear eligibility — never
      // revive commemorative / award packaging solely because a prior row exists.
      const lead = assoc.stories[0];
      if (!lead) return false;
      return assessHorizonEligibility(lead).eligible;
    }
    // Single-cluster only when continuity + eligible sustained pattern.
    // Publisher fan-out alone is not enough.
    const only = assoc.stories[0];
    if (!only) return false;
    const elig = assessHorizonEligibility(only);
    return (
      elig.eligible &&
      Boolean(only.previouslyReported || only.materialUpdate) &&
      elig.kinds.some((k) => k !== "ineligible_isolated_event") &&
      (only.sourceCount ?? 1) >= 2
    );
  });

  const briefingIds = new Set(opts?.briefingIds ?? []);
  const ranked = associations
    .map((assoc) => ({
      assoc,
      score: scoreTrendAssociation(assoc, briefingIds),
    }))
    .sort((a, b) => b.score - a.score);

  const entries: HorizonEntry[] = [];
  for (const { assoc } of ranked) {
    if (entries.length >= maxEntries) break;
    const entry = buildTrendEntryFromAssociation(assoc, analysisById, prefs, {
      narratives: opts?.narratives,
      lifecycle: hasPrior(assoc.trendKey)
        ? priorKeys instanceof Map
          ? priorKeys.get(assoc.trendKey)
          : "stable"
        : undefined,
    });
    if (entry) entries.push(entry);
  }

  // Prefer fewer meaningful trends — never pad with weak associations.
  return entries.slice(0, maxEntries);
}

function scoreTrendAssociation(
  assoc: TrendAssociation,
  briefingIds: Set<string>,
): number {
  let score = countIndependentDevelopments(assoc.stories) * 0.35;
  for (const s of assoc.stories) {
    const elig = assessHorizonEligibility(s);
    score += elig.score * 0.4;
    score += s.previouslyReported || s.materialUpdate ? 0.1 : 0;
    // Publisher count is a weak corroboration hint only — not a primary score driver.
    score += (s.sourceCount ?? 1) >= 3 ? 0.03 : 0;
    if (briefingIds.has(s.id)) score -= 0.05;
  }
  return score;
}

export function buildTrendEntryFromAssociation(
  assoc: TrendAssociation,
  analysisById: Map<string, StoryAnalysis>,
  prefs: Preferences,
  opts?: {
    narratives?: NarrativeHint[];
    lifecycle?: HorizonLifecycle;
  },
): HorizonEntry | null {
  const analyses = assoc.stories
    .map((s) => analysisById.get(s.id) ?? s.analysis)
    .filter((a): a is StoryAnalysis => Boolean(a));
  if (!analyses.length) return null;

  const independentCount = countIndependentDevelopments(assoc.stories);
  // Lead analysis = highest-importance story with eligible signal.
  const leadStory = [...assoc.stories].sort(
    (a, b) => b.globalImportance - a.globalImportance,
  )[0]!;
  const leadAnalysis =
    analysisById.get(leadStory.id) ?? leadStory.analysis ?? analyses[0]!;

  const eligibility = assessHorizonEligibility({
    ...leadStory,
    analysis: leadAnalysis,
    summary: leadStory.summary ?? leadAnalysis.whatHappened,
  });
  if (!eligibility.eligible && independentCount < TREND_MIN_CLUSTER_SUPPORT) {
    return null;
  }
  // Hard stop: commemorative / award leads never publish even inside a multi-cluster bag.
  if (
    eligibility.exclusionReason === "commemorative_event" ||
    eligibility.exclusionReason === "award_ceremony"
  ) {
    return null;
  }

  const notes = projectHorizonNotes(leadAnalysis);
  const title = synthesizeTrendHeadline(assoc, analyses);
  const emerging = synthesizeAcross(
    analyses.map((a) => a.whatHappened),
    420,
  );
  const whyOverTime = synthesizeAcross(
    [
      ...analyses.map((a) => a.whyItMatters),
      ...(notes?.structuralChanges ?? []),
      ...analyses.flatMap((a) => a.layers?.context ?? []),
    ],
    480,
  );
  const trajectory = synthesizeAcross(
    [
      ...(notes?.emergingTrends ?? []),
      ...(notes?.structuralChanges ?? []),
      ...analyses.flatMap((a) => a.horizonNotes?.structuralChanges ?? []),
    ],
    360,
  );
  const recentChange = synthesizeAcross(
    analyses.map((a) => a.implications),
    360,
  );

  const supportingEvidence = uniqueClean([
    ...analyses.flatMap((a) =>
      (a.claims ?? [])
        .filter((c) => c.label === "fact" && c.citations.length)
        .map((c) => c.text),
    ),
    ...(notes?.facts ?? []),
    ...analyses.flatMap((a) => a.layers?.evidence ?? []),
  ]).slice(0, 6);

  const disagreements = uniqueClean([
    ...(notes?.competingScenarios ?? []),
    ...(notes?.competingPerspectives ?? []),
    ...analyses.flatMap((a) => a.layers?.disagreement ?? []),
    ...analyses.flatMap((a) => a.horizonNotes?.competingPerspectives ?? []),
  ]).slice(0, 5);

  const plausibleFutures = uniqueClean([
    ...(notes?.competingScenarios ?? []),
    ...(notes?.aiAnalysis ?? []).map((l) =>
      l.startsWith("Signal scenario:") ? l : `Signal scenario: ${l}`,
    ),
    ...(notes?.forecasts ?? [])
      .filter(
        (f) =>
          f.kind === "signal_scenario" || f.attribution === "signal_analysis",
      )
      .map((f) => f.text),
  ]).slice(0, 4);

  const watchNext = uniqueClean([
    ...(notes?.monitoringSignals ?? []),
    ...(notes?.uncertainty ?? []),
    ...analyses.flatMap((a) => a.layers?.watch ?? []),
  ])
    .map(toMeasurableWatch)
    .slice(0, 5);

  const groundedForecasts = (notes?.forecasts ?? []).filter((f) => {
    if (f.kind === "expert" || f.attribution === "expert") {
      return Boolean(f.sourceUrl || f.publisher);
    }
    return (
      f.kind === "observed_trend" ||
      f.kind === "signal_scenario" ||
      !f.kind
    );
  });

  const personal = personalRelevance(leadStory, prefs);
  const lifecycle =
    opts?.lifecycle ??
    (leadStory.previouslyReported ? "stable" : "emerging");

  return {
    trendKey: assoc.trendKey,
    title,
    emergingDevelopment: emerging || sanitizeReaderProse(leadAnalysis.whatHappened, 420),
    whyItMattersOverTime:
      whyOverTime ||
      sanitizeReaderProse(leadAnalysis.whyItMatters, 420),
    recentChange: trajectory || recentChange || "",
    supportingEvidence,
    disagreements,
    plausibleFutures,
    watchNext,
    eligibilityKinds: eligibility.kinds.length
      ? eligibility.kinds
      : (["persistent_pattern"] as HorizonEntry["eligibilityKinds"]),
    personalRelevanceNote:
      personal >= 0.45
        ? `Weighted toward your configured interests (${(personal * 100) | 0}/100 ordinal).`
        : "Surfaced for structural consequence across related developments.",
    lifecycle,
    clusterIds: [...new Set(assoc.clusterIds)],
    facts: supportingEvidence.slice(0, 4),
    forecasts: groundedForecasts,
    suggestedNarrativeId: suggestNarrativeLink(
      { title, topics: assoc.topics },
      opts?.narratives ?? [],
    ),
  };
}

/** Informative trend headline — avoid generic “topics: structural trajectory”. */
export function synthesizeTrendHeadline(
  assoc: TrendAssociation,
  analyses: StoryAnalysis[],
): string {
  const structural = analyses
    .flatMap((a) => a.horizonNotes?.structuralChanges ?? [])
    .map((l) => sanitizeReaderProse(l, 110))
    .find((l) => l.length >= 28 && !isGenericTrendTitle(l));
  if (structural) return structural.replace(/\.$/, "");

  const headlines = analyses
    .map((a) => a.headline)
    .filter((h): h is string => Boolean(h && h.trim().length >= 20));
  if (headlines[0] && !isGenericTrendTitle(headlines[0])) {
    return sanitizeReaderProse(headlines[0], 110).replace(/\.$/, "");
  }

  const topics = assoc.topics.slice(0, 2);
  const stems = sharedStems(assoc.stories.map((s) => s.title));
  if (topics.length && stems.length) {
    return sanitizeReaderProse(
      `${topics.join(" / ")}: ${stems.slice(0, 4).join(" ")} trajectory`,
      110,
    );
  }
  if (stems.length >= 2) {
    return sanitizeReaderProse(`Trend: ${stems.slice(0, 5).join(" ")}`, 110);
  }
  const fallback = sanitizeReaderProse(assoc.stories[0]?.title ?? assoc.title, 110);
  return isGenericTrendTitle(fallback)
    ? sanitizeReaderProse(analyses[0]?.whatHappened ?? fallback, 110).replace(/\.$/, "")
    : fallback.replace(/\.$/, "");
}

export function isGenericTrendTitle(title: string): boolean {
  return /\b(structural trajectory|longer-view developments|theme:|topics?:)\b/i.test(
    title,
  );
}

function sharedStems(titles: string[]): string[] {
  const counts = new Map<string, number>();
  for (const t of titles) {
    const toks = new Set(
      t
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, " ")
        .split(/\s+/)
        .filter(
          (w) =>
            w.length > 3 &&
            !/^(with|from|that|this|over|into|after|about|their|have|been)$/.test(
              w,
            ),
        ),
    );
    for (const w of toks) counts.set(w, (counts.get(w) ?? 0) + 1);
  }
  return [...counts.entries()]
    .filter(([, n]) => n >= Math.min(2, titles.length))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([w]) => w);
}

function synthesizeAcross(lines: string[], maxLen: number): string {
  const cleaned = uniqueClean(lines);
  if (!cleaned.length) return "";
  return sanitizeReaderProse(cleaned.slice(0, 3).join(" "), maxLen);
}

function uniqueClean(lines: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of lines) {
    let t = sanitizeReaderProse(raw ?? "", 320);
    t = t.replace(PUBLISHER_EXCERPT_RE, "").trim();
    if (!t || DIAGNOSTIC_RE.test(t)) continue;
    if (t.length < 16) continue;
    const key = t.toLowerCase().slice(0, 64);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }
  return out;
}

function toMeasurableWatch(line: string): string {
  const t = line.trim();
  if (/^watch(\s+next)?:/i.test(t)) return t;
  if (/[?]$/.test(t)) return `Watch next: ${t}`;
  if (/\b(monitor|track|measure|count|rate|volume|share|price|capex)\b/i.test(t)) {
    return t.endsWith(".") ? t : `${t}.`;
  }
  return `Watch next: ${t}${t.endsWith(".") ? "" : "."}`;
}

export function isReaderVisibleHorizonStatus(status: string): boolean {
  return (HORIZON_READER_VISIBLE_STATUSES as readonly string[]).includes(status);
}

/**
 * Detect previously persisted Horizon entries that should leave the reader
 * surface under current eligibility rules (history retained as retired).
 */
export function isPersistedTrendIneligibleForReader(input: {
  title: string;
  entry?: Partial<HorizonEntry> | null;
  status?: string;
}): boolean {
  if (input.status && !isReaderVisibleHorizonStatus(input.status)) return true;
  const hay = [
    input.title,
    input.entry?.title ?? "",
    input.entry?.emergingDevelopment ?? "",
    input.entry?.whyItMattersOverTime ?? "",
    ...(input.entry?.supportingEvidence ?? []),
  ].join(" ");
  if (COMMEMORATIVE_RE.test(hay) || AWARD_CEREMONY_RE.test(hay)) return true;
  const elig = assessHorizonEligibility({
    id: "persisted",
    title: input.entry?.title || input.title,
    topics: [],
    globalImportance: 0.5,
    summary: input.entry?.emergingDevelopment ?? "",
  });
  return (
    elig.exclusionReason === "commemorative_event" ||
    elig.exclusionReason === "award_ceremony" ||
    elig.exclusionReason === "trivial_headline"
  );
}

/**
 * Plan retirements for stale / newly-ineligible persisted trends.
 * Does not delete rows — callers update status + append lifecycle events.
 */
export function planStaleHorizonRetirements(input: {
  existing: PersistedHorizonTrendRow[];
  activeTrendKeys: Iterable<string>;
}): StaleTrendRetirement[] {
  const active = new Set(input.activeTrendKeys);
  const out: StaleTrendRetirement[] = [];
  for (const row of input.existing) {
    if (row.status === HORIZON_RETIRED_STATUS) continue;
    const entry =
      row.entryJson && typeof row.entryJson === "object"
        ? (row.entryJson as Partial<HorizonEntry>)
        : null;
    const ineligible = isPersistedTrendIneligibleForReader({
      title: row.title,
      entry,
      status: row.status,
    });
    const dropped = !active.has(row.stableKey);
    if (!ineligible && !dropped) continue;
    out.push({
      stableKey: row.stableKey,
      title: row.title,
      reason: ineligible
        ? "No longer eligible under sustained-pattern / commemorative-award rules."
        : "Not present in the current multi-event Horizon slate.",
    });
  }
  return out;
}

/** Export shape shared by CLI + offline replay (faithful selection inputs). */
export type EditionHorizonDumpStory = {
  id: string;
  title: string;
  topics: string[];
  globalImportance: number;
  discoveryScore?: number;
  summary?: string;
  sourceCount?: number;
  publishers?: string[];
  previouslyReported?: boolean;
  materialUpdate?: boolean;
  freshnessHours?: number;
};

export type EditionHorizonDump = {
  _meta?: {
    label?: string;
    readOnly?: boolean;
    noPaidCalls?: boolean;
    synthetic?: boolean;
    limitation?: string;
    exportedAt?: string;
    note?: string;
  };
  edition?: {
    id?: string;
    editionDate?: string;
    version?: number;
    isFixture?: boolean;
  };
  prefs?: unknown;
  briefingIds?: string[];
  stories?: EditionHorizonDumpStory[];
  /** Legacy cluster rows — still accepted when stories[] is absent. */
  clusters?: Array<{
    id: string;
    canonicalTitle: string;
    primaryTopics?: string[];
    globalImportance?: number;
    discoveryScore?: number;
    sourceCount?: number;
    previouslyReported?: boolean;
    materialUpdate?: boolean;
    publishers?: string[];
    freshnessHours?: number;
  }>;
  analyses?: Record<string, unknown>;
  horizonTrends?: Array<{
    stableKey: string;
    title?: string;
    status?: string;
    entryJson?: unknown;
    topicsJson?: unknown;
  }>;
};

export function storiesFromEditionDump(
  dump: EditionHorizonDump,
  analyses?: Record<string, StoryAnalysis>,
): HorizonFitStory[] {
  if (dump.stories?.length) {
    return dump.stories.map((s) => ({
      id: s.id,
      title: s.title,
      topics: s.topics ?? [],
      globalImportance: s.globalImportance ?? 0.5,
      discoveryScore: s.discoveryScore,
      summary: s.summary ?? analyses?.[s.id]?.whatHappened,
      sourceCount: s.sourceCount,
      publishers: s.publishers,
      previouslyReported: s.previouslyReported,
      materialUpdate: s.materialUpdate,
      freshnessHours: s.freshnessHours,
      analysis: analyses?.[s.id],
    }));
  }
  return (dump.clusters ?? []).map((c) => ({
    id: c.id,
    title: c.canonicalTitle,
    topics: (c.primaryTopics as string[]) ?? [],
    globalImportance: c.globalImportance ?? 0.5,
    discoveryScore: c.discoveryScore,
    summary: analyses?.[c.id]?.whatHappened,
    sourceCount: c.sourceCount,
    publishers: c.publishers,
    previouslyReported: c.previouslyReported,
    materialUpdate: c.materialUpdate,
    freshnessHours: c.freshnessHours,
    analysis: analyses?.[c.id],
  }));
}

export function priorTrendKeysFromDump(
  dump: EditionHorizonDump,
): Map<string, HorizonLifecycle> {
  const map = new Map<string, HorizonLifecycle>();
  for (const t of dump.horizonTrends ?? []) {
    if (!t.stableKey) continue;
    if (t.status === HORIZON_RETIRED_STATUS) continue;
    if (
      isPersistedTrendIneligibleForReader({
        title: t.title ?? t.stableKey,
        entry:
          t.entryJson && typeof t.entryJson === "object"
            ? (t.entryJson as Partial<HorizonEntry>)
            : null,
        status: t.status,
      })
    ) {
      continue;
    }
    const lifecycle = (t.status as HorizonLifecycle) || "stable";
    map.set(t.stableKey, lifecycle);
  }
  return map;
}

/** Offline replay — same compose path as production persistHorizonTrends. */
export function replayTrendIntelligenceFromDump(dump: EditionHorizonDump): {
  entries: HorizonEntry[];
  retirements: StaleTrendRetirement[];
  prefs: Preferences;
  stories: HorizonFitStory[];
} {
  const prefs = PreferencesSchema.parse(dump.prefs ?? {});
  const analyses: Record<string, StoryAnalysis> = {};
  for (const [id, a] of Object.entries(dump.analyses ?? {})) {
    const parsed = StoryAnalysisSchema.safeParse(a);
    if (parsed.success) analyses[id] = parsed.data;
  }
  const stories = storiesFromEditionDump(dump, analyses);
  const analysisById = new Map(Object.entries(analyses));
  const priorTrendKeys = priorTrendKeysFromDump(dump);
  const entries = composeTrendIntelligence(stories, analysisById, prefs, {
    briefingIds: dump.briefingIds,
    priorTrendKeys,
  });
  const retirements = planStaleHorizonRetirements({
    existing: (dump.horizonTrends ?? []).map((t) => ({
      stableKey: t.stableKey,
      title: t.title ?? t.stableKey,
      status: t.status ?? "emerging",
      entryJson: t.entryJson,
      topicsJson: t.topicsJson,
    })),
    activeTrendKeys: entries.map((e) => e.trendKey),
  });
  return { entries, retirements, prefs, stories };
}
