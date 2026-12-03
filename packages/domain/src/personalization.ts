import type { InterestCategory, Preferences, RankingExplanation } from "./schemas.js";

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
  /** Optional publishers in the cluster — used for briefing source diversity. */
  publishers?: string[];
  /**
   * Optional engagement/popularity proxy (clicks, shares). Editorial ranking
   * must not prefer this over significance — used only as a soft demotion test aid.
   */
  popularityScore?: number;
}

/** Globally consequential floor — personalization must not bury these. */
export const CONSEQUENTIAL_FLOOR = 0.72;

export const CATEGORY_KEYWORDS: Record<InterestCategory, string[]> = {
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

export interface PersonalRelevanceBreakdown {
  score: number;
  matchedCategories: InterestCategory[];
  matchedInferred: string[];
  matchedGeographic: string[];
  matchedProfessional: string[];
  muted: boolean;
  /** Short, user-facing “why this is for you” — never an opaque “For You”. */
  whyForYou: string;
  outsideCoreInterests: boolean;
  /** Explicit vs inferred contribution notes for inspectability. */
  sources: Array<{ kind: "explicit" | "inferred" | "geographic" | "professional" | "mute"; detail: string }>;
}

function storyHaystack(story: RankableStory): string {
  return `${story.title} ${story.summary ?? ""} ${story.topics.join(" ")}`.toLowerCase();
}

export function matchedInterestCategories(
  story: RankableStory,
  prefs: Preferences,
): InterestCategory[] {
  const hay = storyHaystack(story);
  const topics = story.topics.map((t) => t.toLowerCase());
  const matched: InterestCategory[] = [];
  for (const { category, weight } of prefs.categories) {
    if (weight <= 0) continue;
    const keys = CATEGORY_KEYWORDS[category] ?? [];
    const hit =
      topics.includes(category) || keys.some((k) => hay.includes(k));
    if (hit) matched.push(category);
  }
  return matched;
}

export function personalRelevance(
  story: RankableStory,
  prefs: Preferences,
): number {
  return explainPersonalRelevance(story, prefs).score;
}

/**
 * Inspectable personal relevance — explicit + optional inferred interests.
 * Not engagement prediction; not a black-box “For You”.
 * Muted topics dampen score but never override the consequential floor upstream.
 */
export function explainPersonalRelevance(
  story: RankableStory,
  prefs: Preferences,
): PersonalRelevanceBreakdown {
  const hay = storyHaystack(story);
  const sources: PersonalRelevanceBreakdown["sources"] = [];
  const muted = prefs.mutedTopics.some((t) => hay.includes(t.toLowerCase()));
  if (muted) {
    sources.push({
      kind: "mute",
      detail: "Matches a muted topic — dampened unless globally consequential.",
    });
  }

  const matchedGeographic = (prefs.geographicRegions ?? []).filter((g) =>
    hay.includes(g.toLowerCase()),
  );
  const matchedProfessional = (prefs.professionalInterests ?? []).filter((p) =>
    hay.includes(p.toLowerCase()),
  );
  for (const g of matchedGeographic) {
    sources.push({ kind: "geographic", detail: `Geographic relevance: ${g}` });
  }
  for (const p of matchedProfessional) {
    sources.push({ kind: "professional", detail: `Professional interest: ${p}` });
  }

  if (
    prefs.categories.length === 0 &&
    prefs.inferredInterests.length === 0 &&
    matchedGeographic.length === 0 &&
    matchedProfessional.length === 0
  ) {
    return {
      score: muted ? 0.25 : 0.5,
      matchedCategories: [],
      matchedInferred: [],
      matchedGeographic,
      matchedProfessional,
      muted,
      whyForYou:
        "No interest weights set — ranking leans on global consequence and Discovery diversity.",
      outsideCoreInterests: true,
      sources,
    };
  }

  let score = 0;
  let weightSum = 0;
  const matched: InterestCategory[] = [];
  for (const { category, weight } of prefs.categories) {
    weightSum += weight;
    const keys = CATEGORY_KEYWORDS[category] ?? [];
    const hit =
      story.topics.map((t) => t.toLowerCase()).includes(category) ||
      keys.some((k) => hay.includes(k));
    if (hit) {
      score += weight;
      matched.push(category);
      sources.push({
        kind: "explicit",
        detail: `Explicit category “${category}” (weight ${weight.toFixed(2)}).`,
      });
    }
  }

  const matchedInferred: string[] = [];
  for (const inf of prefs.inferredInterests) {
    weightSum += inf.weight * 0.6;
    const hit =
      hay.includes(inf.label.toLowerCase()) ||
      (inf.category
        ? story.topics.map((t) => t.toLowerCase()).includes(inf.category)
        : false);
    if (hit) {
      score += inf.weight * 0.6;
      matchedInferred.push(inf.label);
      sources.push({
        kind: "inferred",
        detail: `Inferred “${inf.label}” — ${inf.reason}`,
      });
    }
  }

  score += matchedGeographic.length * 0.15;
  score += matchedProfessional.length * 0.15;
  weightSum += matchedGeographic.length * 0.15 + matchedProfessional.length * 0.15;

  const topCats = [...prefs.categories]
    .filter((c) => c.weight > 0)
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 3)
    .map((c) => c.category);
  const outsideCoreInterests =
    matched.length === 0 || matched.every((c) => !topCats.includes(c));

  let normalized =
    weightSum === 0 ? 0.5 : Math.min(1, score / Math.max(weightSum * 0.5, 0.01));
  if (muted) normalized *= 0.35;

  const bits: string[] = [];
  if (matched.length) bits.push(`explicit: ${matched.join(", ")}`);
  if (matchedInferred.length) bits.push(`inferred: ${matchedInferred.join(", ")}`);
  if (matchedGeographic.length) bits.push(`geo: ${matchedGeographic.join(", ")}`);
  if (matchedProfessional.length)
    bits.push(`professional: ${matchedProfessional.join(", ")}`);
  if (muted) bits.push("muted topic (dampened)");

  const whyForYou =
    bits.length > 0
      ? `Matches your profile (${bits.join("; ")}) — not engagement prediction.`
      : story.globalImportance >= CONSEQUENTIAL_FLOOR
        ? "Outside your top interests, but kept visible because it clears the global-consequence floor."
        : "Low personal match — eligible via diversity / Discovery, not preference lock-in.";

  return {
    score: normalized,
    matchedCategories: matched,
    matchedInferred,
    matchedGeographic,
    matchedProfessional,
    muted,
    whyForYou,
    outsideCoreInterests,
    sources,
  };
}

/**
 * Rank for briefing: blend global importance with personal relevance.
 * Never zero out high globalImportance — consequential news stays visible.
 * Popularity/engagement is intentionally ignored in the blend.
 */
export function rankForBriefing(
  stories: RankableStory[],
  prefs: Preferences,
): Array<RankableStory & { relevance: number; blended: number }> {
  const floor = CONSEQUENTIAL_FLOOR;
  const personalLean = prefs.globalPersonalBalance ?? 0.45;
  const globalW = 0.35 + (1 - personalLean) * 0.35;
  const personalW = 0.35 + personalLean * 0.35;
  return stories
    .map((s) => {
      const relevance = personalRelevance(s, prefs);
      const consequential = s.globalImportance >= floor;
      // Consequential stories get a hard priority band above ordinary personal matches.
      // popularityScore is deliberately unused — editorial significance ≠ virality.
      const blended = consequential
        ? 1.0 + 0.5 * s.globalImportance + 0.2 * relevance
        : globalW * s.globalImportance + personalW * relevance;
      return { ...s, relevance, blended };
    })
    .sort((a, b) => b.blended - a.blended);
}

function publisherKey(name: string): string {
  return name.trim().toLowerCase();
}

function storyPublishers(story: RankableStory): string[] {
  return (story.publishers ?? []).map(publisherKey).filter(Boolean);
}

/**
 * Greedy briefing selection: take editorial rank order, then enforce
 * topic outsider + publisher diversity so one feed cannot monopolize the edition.
 */
export function selectBriefing(
  stories: RankableStory[],
  prefs: Preferences,
): Array<RankableStory & { relevance: number; blended: number }> {
  const ranked = rankForBriefing(stories, prefs);
  const n = prefs.briefingLength;
  const selected: Array<RankableStory & { relevance: number; blended: number }> =
    [];
  const publisherCounts = new Map<string, number>();
  // Soft cap: prefer not to take more than ~half the briefing from one publisher
  // when alternatives exist.
  const maxPerPublisher = Math.max(2, Math.ceil(n / 2));

  for (const story of ranked) {
    if (selected.length >= n) break;
    const pubs = storyPublishers(story);
    const wouldExceed =
      pubs.length > 0 &&
      pubs.every((p) => (publisherCounts.get(p) ?? 0) >= maxPerPublisher);
    if (wouldExceed) {
      // Skip for now; may fill later if we run short.
      continue;
    }
    selected.push(story);
    for (const p of pubs) {
      publisherCounts.set(p, (publisherCounts.get(p) ?? 0) + 1);
    }
  }

  // Backfill if diversity caps left us short.
  if (selected.length < n) {
    const have = new Set(selected.map((s) => s.id));
    for (const story of ranked) {
      if (selected.length >= n) break;
      if (have.has(story.id)) continue;
      selected.push(story);
      have.add(story.id);
    }
  }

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
      .filter((s) => !selected.some((x) => x.id === s.id))
      .find((s) =>
        s.topics.every((t) => !topCats.has(t.toLowerCase() as InterestCategory)),
      );
    if (outsider && selected.length > 0) {
      selected[selected.length - 1] = outsider;
    }
  }

  // Publisher diversity: if the whole briefing is a single publisher and alternatives
  // exist, swap the lowest-ranked slot for a different publisher.
  const selectedPubs = selected.flatMap(storyPublishers);
  const uniquePubs = new Set(selectedPubs);
  if (uniquePubs.size === 1 && selected.length > 1) {
    const monopoly = [...uniquePubs][0]!;
    const replacement = ranked.find((s) => {
      if (selected.some((x) => x.id === s.id)) return false;
      const pubs = storyPublishers(s);
      return pubs.length > 0 && pubs.every((p) => p !== monopoly);
    });
    if (replacement) {
      selected[selected.length - 1] = replacement;
    }
  }

  // Hard guarantee: every globally consequential story that fits remains eligible —
  // if the top-N selection dropped one, swap the least-important personal match.
  const selectedIds = new Set(selected.map((s) => s.id));
  const missingConsequential = ranked.filter(
    (s) => s.globalImportance >= CONSEQUENTIAL_FLOOR && !selectedIds.has(s.id),
  );
  for (const missing of missingConsequential) {
    if (selected.length < n) {
      selected.push(missing);
      selectedIds.add(missing.id);
      continue;
    }
    let replaceAt = -1;
    let lowest = Number.POSITIVE_INFINITY;
    for (let i = 0; i < selected.length; i++) {
      const cur = selected[i]!;
      if (cur.globalImportance >= CONSEQUENTIAL_FLOOR) continue;
      if (cur.blended < lowest) {
        lowest = cur.blended;
        replaceAt = i;
      }
    }
    if (replaceAt >= 0) {
      selected[replaceAt] = missing;
      selectedIds.add(missing.id);
    }
  }

  return selected.sort((a, b) => b.blended - a.blended);
}

export function selectDiscovery(
  stories: RankableStory[],
  prefs: Preferences,
  count = 2,
): RankableStory[] {
  if (prefs.discovery?.enabled === false) return [];
  const n = prefs.discovery?.maxItems ?? count;
  const briefingIds = new Set(selectBriefing(stories, prefs).map((s) => s.id));
  // Keep room for discovery even on tiny corpora: reserve outside the briefing set,
  // but if the corpus is smaller than briefingLength, drop only the top personal matches.
  const ranked = rankForBriefing(stories, prefs);
  const exclude =
    briefingIds.size < stories.length
      ? briefingIds
      : new Set(ranked.slice(0, Math.max(0, stories.length - n)).map((s) => s.id));

  return stories
    .filter((s) => !exclude.has(s.id))
    .map((s) => {
      const personal = personalRelevance(s, prefs);
      let discoveryScore =
        (s.discoveryScore ?? 0.5) * (1 - personal * 0.7) + s.globalImportance * 0.2;
      if (prefs.discovery?.preferConstructive) {
        // Mild boost when title/summary reads constructive (not engagement bait).
        const hay = storyHaystack(s);
        if (/restor|rebuild|agreement|breakthrough|open.?source|conservation/.test(hay)) {
          discoveryScore += 0.08;
        }
      }
      return { ...s, discoveryScore };
    })
    .sort((a, b) => (b.discoveryScore ?? 0) - (a.discoveryScore ?? 0))
    .slice(0, n);
}

export interface AntiBubbleAudit {
  ok: boolean;
  consequentialPreserved: boolean;
  hasOutsiderOrDiscovery: boolean;
  notes: string[];
}

/**
 * Audit a briefing (+ optional discovery) for filter-bubble failure modes.
 * Personalization may reorder; it must not erase consequence or unfamiliar views.
 */
export function auditAntiFilterBubble(
  briefing: RankableStory[],
  corpus: RankableStory[],
  prefs: Preferences,
  discovery: RankableStory[] = [],
): AntiBubbleAudit {
  const notes: string[] = [];
  const briefingIds = new Set(briefing.map((s) => s.id));
  const corpusConsequential = corpus.filter(
    (s) => s.globalImportance >= CONSEQUENTIAL_FLOOR,
  );
  const missing = corpusConsequential.filter((s) => !briefingIds.has(s.id));
  // Allow missing only when briefing is already full of equal/higher consequential items.
  const consequentialInBriefing = briefing.filter(
    (s) => s.globalImportance >= CONSEQUENTIAL_FLOOR,
  ).length;
  const consequentialPreserved =
    missing.length === 0 ||
    consequentialInBriefing >= Math.min(corpusConsequential.length, prefs.briefingLength);

  if (!consequentialPreserved) {
    notes.push(
      `Filter-bubble risk: ${missing.length} consequential stor(ies) absent from briefing.`,
    );
  } else {
    notes.push("Consequential floor honored — importance not buried by preference weights.");
  }

  const topCats = new Set(
    [...prefs.categories]
      .sort((a, b) => b.weight - a.weight)
      .slice(0, 3)
      .map((c) => c.category),
  );
  const outsiderInBriefing = briefing.some((s) => {
    const topics = s.topics.map((t) => t.toLowerCase());
    return topics.length === 0 || topics.every((t) => !topCats.has(t as InterestCategory));
  });
  const hasOutsiderOrDiscovery = outsiderInBriefing || discovery.length > 0;
  if (!hasOutsiderOrDiscovery && corpus.length > briefing.length) {
    notes.push("No outsider in briefing and Discovery empty — diversity weak.");
  } else {
    notes.push(
      discovery.length
        ? `Discovery holds ${discovery.length} worldview-expansion slot(s).`
        : "Briefing includes at least one topic outside top personal categories.",
    );
  }

  return {
    ok: consequentialPreserved && (hasOutsiderOrDiscovery || corpus.length <= 1),
    consequentialPreserved,
    hasOutsiderOrDiscovery,
    notes,
  };
}

/**
 * Enrich a RankingExplanation with inspectable personalization copy.
 * Additive — does not change schema shape.
 */
export function annotateRankingWithPersonalization(
  ranking: RankingExplanation,
  story: RankableStory,
  prefs: Preferences,
): RankingExplanation {
  const breakdown = explainPersonalRelevance(story, prefs);
  const dimensions = ranking.dimensions.map((d) =>
    d.key === "personal_relevance"
      ? {
          ...d,
          score: breakdown.score,
          note: breakdown.whyForYou,
        }
      : d,
  );
  const hasPersonalDim = dimensions.some((d) => d.key === "personal_relevance");
  if (!hasPersonalDim) {
    dimensions.push({
      key: "personal_relevance",
      score: breakdown.score,
      note: breakdown.whyForYou,
    });
  }
  return {
    ...ranking,
    dimensions,
    filterBubbleGuard:
      ranking.filterBubbleGuard ??
      `Anti-filter-bubble: consequential ≥${CONSEQUENTIAL_FLOOR} stays eligible; Discovery reserves outsider slots. ${breakdown.whyForYou}`,
  };
}
