/**
 * Pre-research preliminary ranking — cheap filters before research spend.
 * Personal relevance must not dominate global significance.
 */

import {
  DEFAULT_EDITORIAL_FUNNEL_TARGETS,
  type EditorialFunnelTargets,
} from "./editorial-funnel.js";
import type {
  PreliminaryRankInput,
  PreliminaryRanker,
  PreliminaryRankResult,
} from "./phase4/clustering-hooks.js";
import { PreliminaryRankResultSchema } from "./phase4/clustering-hooks.js";
import { CONSEQUENTIAL_FLOOR } from "./personalization.js";
import { countIndependentSources } from "./source-independence.js";

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

function topicSignificance(topics: string[], title: string): number {
  const hay = `${title} ${topics.join(" ")}`.toLowerCase();
  let score = 0.35;
  if (/security|war|conflict|diplomacy|election|policy/.test(hay)) score += 0.2;
  if (/inflation|rate|bank|market|trade|gdp/.test(hay)) score += 0.15;
  if (/climate|pandemic|health|outbreak/.test(hay)) score += 0.15;
  if (/ai|chip|cyber|infrastructure/.test(hay)) score += 0.1;
  return clamp01(score);
}

export class HeuristicPreliminaryRanker implements PreliminaryRanker {
  constructor(
    private readonly targets: EditorialFunnelTargets = DEFAULT_EDITORIAL_FUNNEL_TARGETS,
  ) {}

  rank(inputs: PreliminaryRankInput[]): PreliminaryRankResult[] {
    const scored = inputs.map((input) => {
      const independence = clamp01(
        (input.independentSourceCount - 1) /
          Math.max(1, this.targets.independentSourcesMajor.min - 1),
      );
      const evidence = input.evidenceQualityHint ?? independence * 0.7 + 0.2;
      const personal = input.personalRelevance ?? 0;
      const topical = topicSignificance(input.topics, input.title);
      // Global significance dominates; personal is a light boost only.
      const global = clamp01(topical * 0.55 + evidence * 0.25 + independence * 0.2);
      const score = clamp01(global * 0.78 + personal * 0.22);
      const reasons: string[] = [];
      if (global >= CONSEQUENTIAL_FLOOR) {
        reasons.push("Clears global-significance floor for research shortlist.");
      }
      if (input.independentSourceCount >= this.targets.independentSourcesMajor.min) {
        reasons.push(
          `${input.independentSourceCount} independent sources (syndicate-collapsed).`,
        );
      } else if (input.independentSourceCount <= 1) {
        reasons.push("Single independent source — provisional; research may still be warranted if globally significant.");
      }
      if (personal >= 0.55) {
        reasons.push("Personal relevance is a secondary boost — not the primary shortlist driver.");
      } else {
        reasons.push("Shortlist driven by global/editorial signals, not personal match.");
      }
      if (input.publishers.length >= 2 && input.independentSourceCount < input.publishers.length) {
        reasons.push(
          "Publisher count exceeds independence — syndicated copies discounted.",
        );
      }

      return PreliminaryRankResultSchema.parse({
        clusterKey: input.clusterKey,
        score,
        shortlist: false,
        reasons,
      });
    });

    scored.sort((a, b) => b.score - a.score);
    const maxShortlist = this.targets.researchCandidates.max;
    // Never invent: only shortlist real inputs, capped at funnel max.
    for (let i = 0; i < scored.length; i++) {
      const row = scored[i]!;
      const shortlist =
        i < maxShortlist &&
        (row.score >= 0.42 || i < this.targets.researchCandidates.min);
      scored[i] = { ...row, shortlist };
    }
    return scored;
  }
}

export function createPreliminaryRanker(
  targets?: EditorialFunnelTargets,
): PreliminaryRanker {
  return new HeuristicPreliminaryRanker(targets);
}

/** Build PreliminaryRankInput independence count from raw publishers/fingerprints. */
export function independentCountForRankInput(input: {
  publishers: string[];
  syndicateFingerprints?: Array<string | undefined>;
  relationKinds?: string[];
}): number {
  const n = input.publishers.length;
  return countIndependentSources(
    Array.from({ length: n }, (_, i) => ({
      publisher: input.publishers[i]!,
      syndicateFingerprint: input.syndicateFingerprints?.[i],
      relationKind: input.relationKinds?.[i],
    })),
  );
}
