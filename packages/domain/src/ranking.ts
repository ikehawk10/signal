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
  type RankableStory,
} from "./personalization.js";
import {
  classifyRelevancePlacement,
  relevanceBadgeLabel,
} from "./relevance-placement.js";
import {
  selectDiscoveryStories,
  selectForExperiences,
  selectHorizonStories,
} from "./selection.js";

export interface SignificanceInput extends RankableStory {
  sourceCount?: number;
  relationKinds?: string[];
  freshnessHours?: number;
  /** 0..1 from article completeness / quality gates. */
  informationCompleteness?: number;
  /** Independent corroboration quality already reflected partly in relationKinds. */
  evidenceQuality?: number;
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

function humanImpactScore(story: SignificanceInput): number {
  const hay = `${story.title} ${story.summary ?? ""}`.toLowerCase();
  if (/death|killed|casualty|famine|displace|refugee|outbreak|hospital/.test(hay))
    return 0.85;
  if (/worker|patient|civilian|household|voter|student/.test(hay)) return 0.65;
  if (story.topics.includes("health") || story.topics.includes("security")) return 0.6;
  return 0.4;
}

function economicScore(story: SignificanceInput): number {
  const hay = `${story.title} ${story.summary ?? ""} ${story.topics.join(" ")}`.toLowerCase();
  if (/inflation|rate|bank|market|trade|tariff|gdp|recession|employment/.test(hay))
    return 0.8;
  if (story.topics.includes("business")) return 0.65;
  return 0.35;
}

function longTermScore(story: SignificanceInput): number {
  const hay = `${story.title} ${story.summary ?? ""}`.toLowerCase();
  if (/climate|treaty|constitution|infrastructure|pandemic|ai regulation|demograph/.test(hay))
    return 0.8;
  return clamp01(story.globalImportance * 0.7 + (story.discoveryScore ?? 0.3) * 0.3);
}

function geographicScore(story: SignificanceInput): number {
  const hay = `${story.title} ${story.summary ?? ""}`.toLowerCase();
  if (
    /\b(ukraine|israel|gaza|taiwan|china|washington|beijing|brussels|united nations|nato)\b/.test(
      hay,
    )
  ) {
    return 0.75;
  }
  if (story.topics.includes("world") || story.topics.includes("security")) return 0.6;
  if (story.topics.includes("local")) return 0.35;
  return 0.4;
}

function policyScore(story: SignificanceInput): number {
  const hay = `${story.title} ${story.summary ?? ""} ${story.topics.join(" ")}`.toLowerCase();
  if (/policy|regulation|legislation|treaty|sanctions|tariff|federal reserve|central bank/.test(hay))
    return 0.8;
  if (story.topics.includes("politics")) return 0.65;
  return 0.35;
}

function materialChangeScore(story: SignificanceInput): number {
  if (story.materialUpdate) return 0.85;
  if (story.previouslyReported) return 0.35;
  return 0.55;
}

/**
 * Multi-dimension significance — not popularity/emotion/virality.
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
  const completeness = clamp01(story.informationCompleteness ?? 0.6);
  const evidence = clamp01(
    story.evidenceQuality ??
      (syndicateHeavy ? corroboration * 0.7 : corroboration * 0.9 + 0.1),
  );
  const priorKnowledge = story.previouslyReported
    ? 0.75
    : story.isFollowed
      ? 0.55
      : 0.15;

  return [
    {
      key: "global_consequence",
      score: clamp01(story.globalImportance),
      note: "Estimated consequence independent of personal taste or virality.",
    },
    {
      key: "human_impact",
      score: humanImpactScore(story),
      note: "Likely effects on people, communities, or public health/security.",
    },
    {
      key: "economic_consequence",
      score: economicScore(story),
      note: "Markets, policy, trade, or livelihood implications.",
    },
    {
      key: "long_term_relevance",
      score: longTermScore(story),
      note: "Whether the development matters beyond the news cycle.",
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
      key: "evidence_quality",
      score: evidence,
      note: "Independent corroboration and relation-kind quality — not outlet count alone.",
    },
    {
      key: "information_completeness",
      score: completeness,
      note:
        completeness < 0.45
          ? "Thin/headline-heavy inputs — analysis should stay provisional."
          : "Enough excerpt/headline material for cautious analysis.",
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
    {
      key: "prior_knowledge",
      score: priorKnowledge,
      note: story.previouslyReported
        ? "User likely already knows this thread — prefer material updates."
        : "No strong prior-knowledge signal.",
    },
    {
      key: "geographic_importance",
      score: geographicScore(story),
      note: "Geographic scale / hotspot relevance — not local engagement bait.",
    },
    {
      key: "policy_implications",
      score: policyScore(story),
      note: "Likely policy, regulatory, or institutional consequences.",
    },
    {
      key: "material_change",
      score: materialChangeScore(story),
      note: story.materialUpdate
        ? "Material change since previous coverage."
        : story.previouslyReported
          ? "Continuation without a clear material delta."
          : "First appearance in this narrative window.",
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

  const placement = classifyRelevancePlacement(story, prefs);
  const badge = relevanceBadgeLabel(placement.placement);
  const personalBadgeNote = placement.showRelevantToYouBadge
    ? " (personal badge: Relevant to you)"
    : " (no personal badge)";

  const why =
    opts.experience === "discovery"
      ? `Included in Discovery for novelty/overlooked or constructive value (worldview ${((byKey.worldview_expansion?.score ?? 0) * 100) | 0}/100 ordinal). Placement: ${placement.placement}. Top signals: ${topBrief}.${pubNote}`
      : opts.experience === "horizon"
        ? `Included in Horizon for structural / forecast fit (global ${(byKey.global_consequence?.score ?? 0).toFixed(2)}, long-term ${(byKey.long_term_relevance?.score ?? 0).toFixed(2)}) — not a recycled Briefing headline. Placement: ${placement.placement}. Top signals: ${topBrief}.${pubNote}`
        : opts.experience === "following"
          ? `Attached to a followed narrative because title/topic tokens matched tracked continuity. Placement: ${placement.placement}. Top signals: ${topBrief}.${pubNote}`
          : consequential
            ? `Lead/briefing inclusion: globally consequential floor applied so importance is not buried by preference or popularity. Placement: ${placement.placement}${personalBadgeNote}${badge && !placement.showRelevantToYouBadge ? `; surface: ${badge}` : ""}. Top signals: ${topBrief}.${pubNote}`
            : `Briefing inclusion: editorial blend of personal relevance and importance (rank ${opts.rank}) — personal never dominates global. Placement: ${placement.placement}${personalBadgeNote}. Top signals: ${topBrief}.${pubNote}`;

  const topCats = [...prefs.categories]
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 2)
    .map((c) => c.category);

  return {
    whyIncluded: why,
    dimensions,
    filterBubbleGuard:
      opts.experience === "briefing"
        ? `Anti-filter-bubble: consequential stories stay eligible even outside [${topCats.join(", ") || "n/a"}]; Discovery reserves outsider/constructive slots; publisher soft-caps reduce single-feed monopoly. “Relevant to you” only when placement is personally_relevant or both.`
        : undefined,
    precisionNote:
      "Scores are ordinal aids for ranking, not precise measurements of importance or truth. Popularity/engagement/sensationalism is not a ranking input. Personal relevance does not dominate global significance.",
    relevancePlacement: placement.placement,
    relevancePlacementNote: placement.note,
  };
}

export function attachRankingToAnalysis(
  analysis: StoryAnalysis,
  ranking: RankingExplanation,
): StoryAnalysis {
  return { ...analysis, ranking };
}

export {
  rankForBriefing,
  selectBriefing,
  selectDiscoveryStories,
  selectHorizonStories,
  selectForExperiences,
  personalRelevance,
  classifyRelevancePlacement,
  relevanceBadgeLabel,
};
export type { RankableStory };
