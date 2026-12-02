import type { InterestCategory, Preferences } from "./schemas.js";

export interface RankableStory {
  id: string;
  topics: string[];
  globalImportance: number; // 0..1
  title: string;
  summary?: string;
  isFollowed?: boolean;
  previouslyReported?: boolean;
  materialUpdate?: boolean;
  discoveryScore?: number;
}

const CATEGORY_KEYWORDS: Record<InterestCategory, string[]> = {
  world: ["world", "international", "global", "un ", "diplomacy"],
  politics: ["election", "congress", "parliament", "policy", "government", "vote"],
  business: ["market", "economy", "business", "trade", "company", "bank"],
  technology: ["tech", "software", "ai", "chip", "cyber", "internet"],
  science: ["research", "study", "scientists", "space", "physics"],
  climate: ["climate", "emissions", "warming", "renewable", "carbon"],
  health: ["health", "hospital", "disease", "vaccine", "medical"],
  culture: ["culture", "arts", "film", "music", "book"],
  security: ["security", "military", "war", "defense", "conflict"],
  local: ["local", "city", "county", "mayor"],
};

export function personalRelevance(
  story: RankableStory,
  prefs: Preferences,
): number {
  if (prefs.categories.length === 0) return 0.5;
  const hay = `${story.title} ${story.summary ?? ""} ${story.topics.join(" ")}`.toLowerCase();
  let score = 0;
  let weightSum = 0;
  for (const { category, weight } of prefs.categories) {
    weightSum += weight;
    const keys = CATEGORY_KEYWORDS[category] ?? [];
    const hit =
      story.topics.map((t) => t.toLowerCase()).includes(category) ||
      keys.some((k) => hay.includes(k));
    if (hit) score += weight;
  }
  if (weightSum === 0) return 0.5;
  return Math.min(1, score / Math.max(weightSum * 0.5, 0.01));
}

/**
 * Rank for briefing: blend global importance with personal relevance.
 * Never zero out high globalImportance — consequential news stays visible.
 */
export function rankForBriefing(
  stories: RankableStory[],
  prefs: Preferences,
): Array<RankableStory & { relevance: number; blended: number }> {
  const floor = 0.72; // globally consequential floor
  return stories
    .map((s) => {
      const relevance = personalRelevance(s, prefs);
      const consequential = s.globalImportance >= floor;
      // Consequential stories get a hard priority band above ordinary personal matches.
      const blended = consequential
        ? 1.0 + 0.5 * s.globalImportance + 0.2 * relevance
        : 0.4 * s.globalImportance + 0.6 * relevance;
      return { ...s, relevance, blended };
    })
    .sort((a, b) => b.blended - a.blended);
}

export function selectBriefing(
  stories: RankableStory[],
  prefs: Preferences,
): Array<RankableStory & { relevance: number; blended: number }> {
  const ranked = rankForBriefing(stories, prefs);
  const n = prefs.briefingLength;
  const selected = ranked.slice(0, n);

  // Diversity: ensure at least one story outside top personal categories when available
  const topCats = new Set(
    [...prefs.categories]
      .sort((a, b) => b.weight - a.weight)
      .slice(0, 3)
      .map((c) => c.category),
  );
  const hasUnfamiliar = selected.some((s) => {
    const topics = s.topics.map((t) => t.toLowerCase());
    return topics.length === 0 || topics.every((t) => !topCats.has(t as InterestCategory));
  });
  if (!hasUnfamiliar) {
    const outsider = ranked
      .slice(n)
      .find((s) =>
        s.topics.every((t) => !topCats.has(t.toLowerCase() as InterestCategory)),
      );
    if (outsider && selected.length > 0) {
      selected[selected.length - 1] = outsider;
    }
  }
  return selected;
}

export function selectDiscovery(
  stories: RankableStory[],
  prefs: Preferences,
  count = 2,
): RankableStory[] {
  const briefingIds = new Set(selectBriefing(stories, prefs).map((s) => s.id));
  // Keep room for discovery even on tiny corpora: reserve outside the briefing set,
  // but if the corpus is smaller than briefingLength, drop only the top personal matches.
  const ranked = rankForBriefing(stories, prefs);
  const exclude =
    briefingIds.size < stories.length
      ? briefingIds
      : new Set(ranked.slice(0, Math.max(0, stories.length - count)).map((s) => s.id));

  return stories
    .filter((s) => !exclude.has(s.id))
    .map((s) => ({
      ...s,
      discoveryScore:
        (s.discoveryScore ?? 0.5) * (1 - personalRelevance(s, prefs) * 0.7) +
        s.globalImportance * 0.2,
    }))
    .sort((a, b) => (b.discoveryScore ?? 0) - (a.discoveryScore ?? 0))
    .slice(0, count);
}
