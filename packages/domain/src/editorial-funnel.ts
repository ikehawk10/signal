/**
 * Editorial funnel operating targets — not quotas.
 * Never invent or promote weak stories to satisfy a target.
 */

export interface RangeTarget {
  min: number;
  max: number;
}

export interface EditorialFunnelTargets {
  /** Aspirational discovery volume when feeds yield enough material. */
  discoverArticlesWhenAvailable: number;
  /** Pre-research shortlist after inexpensive ranking. */
  researchCandidates: RangeTarget;
  briefingStories: RangeTarget;
  horizonStories: RangeTarget;
  discoveryStories: RangeTarget;
  /** Target independent sources for major stories when available. */
  independentSourcesMajor: RangeTarget;
}

/** Default Phase 4 operating targets from founder brief §15–16. */
export const DEFAULT_EDITORIAL_FUNNEL_TARGETS: EditorialFunnelTargets = {
  discoverArticlesWhenAvailable: 200,
  researchCandidates: { min: 10, max: 15 },
  briefingStories: { min: 5, max: 10 },
  horizonStories: { min: 3, max: 5 },
  discoveryStories: { min: 1, max: 3 },
  independentSourcesMajor: { min: 3, max: 5 },
};

export interface FunnelStageCounts {
  articlesDiscovered: number;
  articlesAccepted: number;
  eventsIdentified: number;
  eventsShortlisted: number;
  researched: number;
  briefingPublished: number;
  horizonPublished: number;
  discoveryPublished: number;
}

export interface FunnelAssessment {
  targets: EditorialFunnelTargets;
  counts: FunnelStageCounts;
  notes: string[];
  /** True when a stage under-filled because corpus was thin — not a failure to hit quota. */
  underfilledWithoutPadding: boolean;
}

function clampToAvailable(available: number, range: RangeTarget): number {
  if (available <= 0) return 0;
  return Math.min(available, range.max);
}

/**
 * Cap a candidate list to funnel max without padding.
 * Returns fewer items when quality/corpus is thin — never invents rows.
 */
export function selectWithinFunnelTarget<T>(
  candidates: T[],
  range: RangeTarget,
  opts: { qualityGate?: (item: T) => boolean } = {},
): T[] {
  const gated = opts.qualityGate
    ? candidates.filter(opts.qualityGate)
    : candidates;
  const n = clampToAvailable(gated.length, range);
  return gated.slice(0, n);
}

export function assessEditorialFunnel(
  counts: FunnelStageCounts,
  targets: EditorialFunnelTargets = DEFAULT_EDITORIAL_FUNNEL_TARGETS,
): FunnelAssessment {
  const notes: string[] = [];
  let underfilledWithoutPadding = false;

  if (counts.articlesDiscovered < targets.discoverArticlesWhenAvailable) {
    notes.push(
      `Discovery yielded ${counts.articlesDiscovered} articles (target ~${targets.discoverArticlesWhenAvailable} when available) — operating target, not a quota.`,
    );
    underfilledWithoutPadding = true;
  }
  if (counts.eventsShortlisted < targets.researchCandidates.min) {
    notes.push(
      `Only ${counts.eventsShortlisted} events shortlisted for research (target ${targets.researchCandidates.min}–${targets.researchCandidates.max}) — do not pad with weak events.`,
    );
    underfilledWithoutPadding = true;
  }
  if (counts.briefingPublished < targets.briefingStories.min) {
    notes.push(
      `Briefing published ${counts.briefingPublished} (target ${targets.briefingStories.min}–${targets.briefingStories.max}) — thin corpus accepted over invented stories.`,
    );
    underfilledWithoutPadding = true;
  }
  if (counts.briefingPublished > targets.briefingStories.max) {
    notes.push(
      `Briefing exceeded soft max (${counts.briefingPublished} > ${targets.briefingStories.max}) — trim lowest-quality surplus.`,
    );
  }

  notes.push(
    "Funnel numbers are operating targets for attention allocation, never publication quotas.",
  );

  return { targets, counts, notes, underfilledWithoutPadding };
}

/** Resolve experience selection counts from funnel targets + prefs. */
export function experienceCountsFromFunnel(
  prefsBriefingLength: number,
  targets: EditorialFunnelTargets = DEFAULT_EDITORIAL_FUNNEL_TARGETS,
): {
  briefing: number;
  horizon: number;
  discovery: number;
  researchShortlist: number;
} {
  return {
    briefing: Math.min(
      Math.max(prefsBriefingLength, targets.briefingStories.min),
      targets.briefingStories.max,
    ),
    horizon: targets.horizonStories.max,
    discovery: targets.discoveryStories.max,
    researchShortlist: targets.researchCandidates.max,
  };
}
