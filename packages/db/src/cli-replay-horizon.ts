#!/usr/bin/env node
/**
 * Offline Horizon trend replay against a read-only edition export.
 * No paid API calls — evaluates composeTrendIntelligence locally.
 *
 * Usage:
 *   pnpm --filter @signal/db edition:replay-horizon -- --in ./edition-v7.json
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  AWARD_CEREMONY_RE,
  COMMEMORATIVE_RE,
  PreferencesSchema,
  StoryAnalysisSchema,
  replayTrendIntelligenceFromDump,
  shouldExcludeFromHorizon,
} from "@signal/domain";

function argValue(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx < 0) return undefined;
  return process.argv[idx + 1];
}

function main() {
  const inPath = resolve(argValue("--in") ?? "edition-export.json");
  const raw = JSON.parse(readFileSync(inPath, "utf8")) as {
    edition?: { version?: number; editionDate?: string };
    clusters?: Array<{
      id: string;
      canonicalTitle: string;
      primaryTopics?: string[];
      globalImportance?: number;
      discoveryScore?: number;
    }>;
    analyses?: Record<string, unknown>;
    horizonTrends?: Array<{ stableKey: string }>;
    prefs?: unknown;
  };

  const prefs = PreferencesSchema.parse(raw.prefs ?? {});
  const analyses: Record<string, ReturnType<typeof StoryAnalysisSchema.parse>> =
    {};
  for (const [id, a] of Object.entries(raw.analyses ?? {})) {
    const parsed = StoryAnalysisSchema.safeParse(a);
    if (parsed.success) analyses[id] = parsed.data;
  }

  const stories = (raw.clusters ?? []).map((c) => ({
    id: c.id,
    title: c.canonicalTitle,
    topics: (c.primaryTopics as string[]) ?? [],
    globalImportance: c.globalImportance ?? 0.5,
    discoveryScore: c.discoveryScore,
    summary: analyses[c.id]?.whatHappened,
    analysis: analyses[c.id],
  }));

  const negatives = stories.filter(
    (s) =>
      COMMEMORATIVE_RE.test(`${s.title} ${s.summary ?? ""}`) ||
      AWARD_CEREMONY_RE.test(`${s.title} ${s.summary ?? ""}`) ||
      shouldExcludeFromHorizon(s),
  );

  const entries = replayTrendIntelligenceFromDump({
    stories,
    analyses,
    prefs,
    priorTrendKeys: (raw.horizonTrends ?? []).map((t) => t.stableKey),
  });

  const report = {
    _meta: {
      label: "horizon-replay",
      readOnly: true,
      noPaidCalls: true,
      source: inPath,
      edition: raw.edition,
    },
    negativeCandidatesExcluded: negatives.map((s) => ({
      id: s.id,
      title: s.title,
    })),
    trendCount: entries.length,
    trends: entries.map((e) => ({
      trendKey: e.trendKey,
      title: e.title,
      clusterIds: e.clusterIds,
      eligibilityKinds: e.eligibilityKinds,
      watchNext: e.watchNext,
    })),
  };

  console.log(JSON.stringify(report, null, 2));
}

main();
