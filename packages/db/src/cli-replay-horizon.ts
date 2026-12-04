#!/usr/bin/env node
/**
 * Offline Horizon trend replay against a read-only edition export.
 * Uses the same composeTrendIntelligence path as production persist.
 * No paid API calls.
 *
 * Usage:
 *   pnpm --filter @signal/db edition:replay-horizon -- --in ./edition-v7.json
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  AWARD_CEREMONY_RE,
  COMMEMORATIVE_RE,
  replayTrendIntelligenceFromDump,
  shouldExcludeFromHorizon,
  type EditionHorizonDump,
} from "@signal/domain";

function argValue(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx < 0) return undefined;
  return process.argv[idx + 1];
}

function main() {
  const inPath = resolve(argValue("--in") ?? "edition-export.json");
  const raw = JSON.parse(readFileSync(inPath, "utf8")) as EditionHorizonDump;

  const { entries, retirements, stories } = replayTrendIntelligenceFromDump(raw);

  const negatives = stories.filter(
    (s) =>
      COMMEMORATIVE_RE.test(`${s.title} ${s.summary ?? ""}`) ||
      AWARD_CEREMONY_RE.test(`${s.title} ${s.summary ?? ""}`) ||
      shouldExcludeFromHorizon(s),
  );

  const report = {
    _meta: {
      label: "horizon-replay",
      readOnly: true,
      noPaidCalls: true,
      source: inPath,
      edition: raw.edition,
      synthetic: raw._meta?.synthetic ?? raw.edition?.isFixture ?? false,
      limitation: raw._meta?.limitation,
    },
    negativeCandidatesExcluded: negatives.map((s) => ({
      id: s.id,
      title: s.title,
      sourceCount: s.sourceCount,
      previouslyReported: s.previouslyReported,
      materialUpdate: s.materialUpdate,
    })),
    retirements,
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
