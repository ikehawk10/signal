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
import { sanitizeReaderProse } from "./editorial-synthesis.js";
import {
  assessHorizonEligibility,
  associateClustersToTrends,
  HORIZON_ENTRY_MAX,
  projectHorizonNotes,
  suggestNarrativeLink,
  type HorizonFitStory,
  type NarrativeHint,
  type TrendAssociation,
} from "./horizon.js";
import { personalRelevance } from "./personalization.js";

// Re-export association helper for callers that import from this module.
export { associateClustersToTrends };

const DIAGNOSTIC_RE =
  /\b(PACKET_|RESEARCH_|BRIEFING_|VERIFICATION_|DEGRADED:|INSUFFICIENT_EVIDENCE|UNCERTAIN:|EDITORIAL_|MISLEADING_HEADLINE|Provider |prompt signal-analyze)\b/i;

const PUBLISHER_EXCERPT_RE = /^[\w .&'-]{2,40}:\s+/;

/** Minimum distinct clusters (or prior continuity) to publish a new trend. */
export const TREND_MIN_CLUSTER_SUPPORT = 2;

export type TrendComposeOptions = {
  briefingIds?: Iterable<string>;
  narratives?: NarrativeHint[];
  /** Prior durable trend keys — continuity can justify a single-cluster update. */
  priorTrendKeys?: Map<string, HorizonLifecycle> | Set<string>;
  maxEntries?: number;
  minClusterSupport?: number;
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
    if (assoc.stories.length >= minSupport) return true;
    if (hasPrior(assoc.trendKey)) return true;
    // Single-cluster only when continuity + multi-source sustained pattern.
    const only = assoc.stories[0];
    if (!only) return false;
    const elig = assessHorizonEligibility(only);
    return (
      elig.eligible &&
      Boolean(only.previouslyReported || only.materialUpdate) &&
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
  let score = assoc.stories.length * 0.35;
  for (const s of assoc.stories) {
    const elig = assessHorizonEligibility(s);
    score += elig.score * 0.4;
    score += (s.sourceCount ?? 1) >= 2 ? 0.08 : 0;
    score += s.previouslyReported || s.materialUpdate ? 0.1 : 0;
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
  if (!eligibility.eligible && assoc.stories.length < TREND_MIN_CLUSTER_SUPPORT) {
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

/** Offline replay helper — evaluate Horizon slate from a persisted dump. */
export function replayTrendIntelligenceFromDump(dump: {
  stories: HorizonFitStory[];
  analyses: Record<string, StoryAnalysis>;
  prefs: Preferences;
  priorTrendKeys?: string[];
  briefingIds?: string[];
}): HorizonEntry[] {
  const analysisById = new Map(Object.entries(dump.analyses));
  return composeTrendIntelligence(dump.stories, analysisById, dump.prefs, {
    briefingIds: dump.briefingIds,
    priorTrendKeys: new Set(dump.priorTrendKeys ?? []),
  });
}
