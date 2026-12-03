/**
 * Distinguish globally important vs personally relevant vs both vs worth discovering.
 * Not every story should receive a “Relevant to you” label.
 */

import { CONSEQUENTIAL_FLOOR, explainPersonalRelevance, type RankableStory } from "./personalization.js";
import type { Preferences, RelevancePlacement } from "./schemas.js";

export type { RelevancePlacement };

export interface RelevancePlacementResult {
  placement: RelevancePlacement;
  /** User-facing badge — only when personally_relevant or both. */
  showRelevantToYouBadge: boolean;
  note: string;
  globalScore: number;
  personalScore: number;
}

const PERSONAL_FLOOR = 0.55;
const DISCOVERY_PERSONAL_CEILING = 0.45;

/**
 * Classify how a story relates to the reader without letting personal relevance
 * dominate global significance labels.
 */
export function classifyRelevancePlacement(
  story: RankableStory,
  prefs: Preferences,
): RelevancePlacementResult {
  const personal = explainPersonalRelevance(story, prefs);
  const globalScore = story.globalImportance;
  const personalScore = personal.score;
  const globallyImportant = globalScore >= CONSEQUENTIAL_FLOOR;
  const personallyRelevant =
    personalScore >= PERSONAL_FLOOR &&
    !personal.outsideCoreInterests &&
    personal.matchedCategories.length +
      personal.matchedInferred.length +
      personal.matchedGeographic.length +
      personal.matchedProfessional.length >
      0;

  if (globallyImportant && personallyRelevant) {
    return {
      placement: "both",
      showRelevantToYouBadge: true,
      note: `Both globally consequential (${globalScore.toFixed(2)}) and matched to your profile — ${personal.whyForYou}`,
      globalScore,
      personalScore,
    };
  }
  if (globallyImportant) {
    return {
      placement: "globally_important",
      showRelevantToYouBadge: false,
      note: `Globally important (${globalScore.toFixed(2)}) — kept visible by consequence floor, not a personal-match label.`,
      globalScore,
      personalScore,
    };
  }
  if (personallyRelevant) {
    return {
      placement: "personally_relevant",
      showRelevantToYouBadge: true,
      note: personal.whyForYou,
      globalScore,
      personalScore,
    };
  }
  if (
    (story.discoveryScore ?? 0) >= 0.7 ||
    (personal.outsideCoreInterests && personalScore < DISCOVERY_PERSONAL_CEILING)
  ) {
    return {
      placement: "worth_discovering",
      note: "Worth discovering despite limited personal relevance — worldview / overlooked angle.",
      showRelevantToYouBadge: false,
      globalScore,
      personalScore,
    };
  }
  return {
    placement: "none",
    showRelevantToYouBadge: false,
    note: "No strong global or personal placement signal.",
    globalScore,
    personalScore,
  };
}

export function relevanceBadgeLabel(placement: RelevancePlacement): string | null {
  switch (placement) {
    case "both":
    case "personally_relevant":
      return "Relevant to you";
    case "globally_important":
      return "Globally important";
    case "worth_discovering":
      return "Worth discovering";
    default:
      return null;
  }
}
