import type {
  Preferences,
  RankingDimension,
  RankingExplanation,
  StoryAnalysis,
} from "./schemas.js";
import {
  personalRelevance,
  rankForBriefing,
  selectBriefing,
  selectDiscovery,
  type RankableStory,
} from "./personalization.js";

export interface SignificanceInput extends RankableStory {
  sourceCount?: number;
  relationKinds?: string[];
  freshnessHours?: number;
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

/**
 * Multi-dimension significance — not popularity/emotion.
 * Scores are ordinal aids; avoid false precision in UI copy.
 */
export function scoreSignificance(
  story: SignificanceInput,
  prefs: Preferences,
): RankingDimension[] {
  const relevance = personalRelevance(story, prefs);
  const sourceCount = story.sourceCount ?? 1;
  const kinds = story.relationKinds ?? [];
  const independentKinds = kinds.filter((k) =>
    ["corroboration", "related", "new_development"].includes(k),
  ).length;
  const syndicateHeavy =
    kinds.filter((k) => k === "syndicate" || k === "duplicate").length >
    Math.max(1, kinds.length / 2);
  // Prefer independent relation kinds over raw outlet count (syndicate ≠ corroboration).
  const corroboration = clamp01(
    syndicateHeavy
      ? Math.min(0.45, (sourceCount - 1) / 4)
      : Math.max((sourceCount - 1) / 3, independentKinds / 3),
  );
  const novelty = story.previouslyReported ? 0.25 : 0.7;
  const urgency = clamp01(
    story.freshnessHours == null
      ? 0.5
      : story.freshnessHours < 12
        ? 0.85
        : story.freshnessHours < 36
          ? 0.55
          : 0.3,
  );
  const actionability = /policy|rate|fund|trial|negotiat|corridor|defense|cyber/i.test(
    `${story.title} ${story.summary ?? ""}`,
  )
    ? 0.65
    : 0.35;
  const worldview = story.discoveryScore ?? 0.3;

  return [
    {
      key: "global_consequence",
      score: clamp01(story.globalImportance),
      note: "Estimated consequence independent of personal taste.",
    },
    {
      key: "personal_relevance",
      score: clamp01(relevance),
      note: "Match to explicit interest weights — not engagement prediction.",
    },
    {
      key: "novelty",
      score: novelty,
      note: story.previouslyReported
        ? "Already on the narrative timeline."
        : "Appears new relative to followed narratives.",
    },
    {
      key: "corroboration",
      score: corroboration,
      note:
        sourceCount <= 1
          ? "Single-source — treat as provisional."
          : syndicateHeavy
            ? `${sourceCount} outlets, but relation kinds look syndicate/duplicate-heavy — not full independence.`
            : kinds.length
              ? `${sourceCount} outlets; relations include ${[...new Set(kinds)].join(", ")}.`
              : `${sourceCount} outlets in cluster (relation kinds unavailable).`,
    },
    {
      key: "actionability",
      score: actionability,
      note: "Whether the item implies concrete near-term decisions or watchpoints.",
    },
    {
      key: "worldview_expansion",
      score: clamp01(worldview),
      note: "Useful for Discovery: under-covered constructive or unfamiliar angles.",
    },
    {
      key: "urgency",
      score: urgency,
      note: "Freshness only; not the same as importance.",
    },
  ];
}

/** Top dimensions for inspectable why-included copy (highest score first). */
export function topRankingDimensions(
  dimensions: RankingDimension[],
  count = 3,
): RankingDimension[] {
  return [...dimensions].sort((a, b) => b.score - a.score).slice(0, count);
}

function formatDimensionBrief(d: RankingDimension): string {
  return `${d.key}=${d.score.toFixed(2)}`;
}

/**
 * Inspectable inclusion rationale. Always cites ranked dimensions so a reader
 * can see why editorial significance beat popularity/preference alone.
 */
export function explainInclusion(
  story: SignificanceInput,
  prefs: Preferences,
  opts: { experience: "briefing" | "horizon" | "discovery" | "following"; rank: number },
): RankingExplanation {
  const dimensions = scoreSignificance(story, prefs);
  const byKey = Object.fromEntries(dimensions.map((d) => [d.key, d])) as Record<
    string,
    RankingDimension
  >;
  const top = topRankingDimensions(dimensions, 3);
  const topBrief = top.map(formatDimensionBrief).join(", ");
  const consequential = (byKey.global_consequence?.score ?? 0) >= 0.72;
  const pubs = (story.publishers ?? []).filter(Boolean);
  const pubNote = pubs.length
    ? ` Publishers: ${[...new Set(pubs)].slice(0, 4).join(", ")}.`
    : "";

  const why =
    opts.experience === "discovery"
      ? `Included in Discovery to expand worldview beyond top interests (worldview ${((byKey.worldview_expansion?.score ?? 0) * 100) | 0}/100 ordinal). Top signals: ${topBrief}.${pubNote}`
      : opts.experience === "horizon"
        ? `Included in Horizon for structural / forecast fit (global ${(byKey.global_consequence?.score ?? 0).toFixed(2)} ordinal) — not a recycled Briefing headline. Top signals: ${topBrief}.${pubNote}`
        : opts.experience === "following"
          ? `Attached to a followed narrative because title/topic tokens matched tracked continuity. Top signals: ${topBrief}.${pubNote}`
          : consequential
            ? `Lead/briefing inclusion: globally consequential floor applied so importance is not buried by preference or popularity. Top signals: ${topBrief}.${pubNote}`
            : `Briefing inclusion: editorial blend of personal relevance and importance (rank ${opts.rank}) — not engagement/virality. Top signals: ${topBrief}.${pubNote}`;

  const topCats = [...prefs.categories]
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 2)
    .map((c) => c.category);

  return {
    whyIncluded: why,
    dimensions,
    filterBubbleGuard:
      opts.experience === "briefing"
        ? `Anti-filter-bubble: consequential stories stay eligible even outside [${topCats.join(", ") || "n/a"}]; Discovery reserves 1–2 outsider slots; publisher soft-caps reduce single-feed monopoly.`
        : undefined,
    precisionNote:
      "Scores are ordinal aids for ranking, not precise measurements of importance or truth. Popularity/engagement is not a ranking input.",
  };
}

export function attachRankingToAnalysis(
  analysis: StoryAnalysis,
  ranking: RankingExplanation,
): StoryAnalysis {
  return { ...analysis, ranking };
}

export { rankForBriefing, selectBriefing, selectDiscovery, personalRelevance };
export type { RankableStory };
