/**
 * Experience-specific selection policies (Agent 1 editorial ownership).
 * Coordinates with Agent 3 (Horizon eligibility) and Agent 4 (prefs / narratives).
 * A story may appear in multiple experiences only when each adds distinct value.
 */

import type { Preferences } from "./schemas.js";
import {
  DEFAULT_EDITORIAL_FUNNEL_TARGETS,
  experienceCountsFromFunnel,
  selectWithinFunnelTarget,
  type EditorialFunnelTargets,
} from "./editorial-funnel.js";
import {
  personalRelevance,
  rankForBriefing,
  selectBriefing,
  type RankableStory,
} from "./personalization.js";
import { selectHorizon as selectHorizonEligible } from "./horizon.js";
import { scoreDiscoveryWorldview } from "./packet-synthesis.js";

export type ExperienceKind = "briefing" | "horizon" | "discovery" | "following";

export interface ExperienceSelection {
  briefing: Array<RankableStory & { relevance: number; blended: number }>;
  horizon: RankableStory[];
  discovery: RankableStory[];
  following: RankableStory[];
  /** Cluster ids intentionally shared across experiences with rationale. */
  multiExperience: Array<{ id: string; experiences: ExperienceKind[]; reason: string }>;
}

function constructiveHint(story: RankableStory): boolean {
  return (
    (story.discoveryScore ?? 0) >= 0.75 ||
    /restoration|community-led|toolkit|open-source|breakthrough|vaccine trial success|reef|manuscript/i.test(
      `${story.title} ${story.summary ?? ""}`,
    )
  );
}

/**
 * Lightweight longer-horizon consequence ranking (Agent 1). Prefer
 * `selectHorizon` from horizon.ts (Agent 3) for edition builds — this helper
 * remains for unit tests / ranking re-exports under a non-colliding name.
 */
export function selectHorizonStories(
  stories: RankableStory[],
  count = 6,
): RankableStory[] {
  return [...stories]
    .map((s) => ({
      ...s,
      horizonScore:
        s.globalImportance * 0.7 +
        (s.discoveryScore ?? 0.3) * 0.1 +
        (/climate|policy|treaty|rate|defense|pandemic|AI|chip|infrastructure/i.test(
          `${s.title} ${s.summary ?? ""} ${s.topics.join(" ")}`,
        )
          ? 0.2
          : 0),
    }))
    .sort((a, b) => (b.horizonScore ?? 0) - (a.horizonScore ?? 0))
    .slice(0, count);
}

/**
 * Discovery: novelty, overlooked significance, constructive developments,
 * worldview expansion — outside the briefing core.
 */
export function selectDiscoveryStories(
  stories: RankableStory[],
  prefs: Preferences,
  count = 2,
  opts?: {
    /** Optional packet map — when present, evidence quality affects Discovery rank. */
    packetsByClusterId?: Map<string, import("./phase4/evidence-packet.js").EvidencePacket>;
    analysisById?: Map<string, import("./schemas.js").StoryAnalysis>;
  },
): RankableStory[] {
  const briefingIds = new Set(selectBriefing(stories, prefs).map((s) => s.id));
  const ranked = rankForBriefing(stories, prefs);
  const exclude =
    briefingIds.size < stories.length
      ? briefingIds
      : new Set(ranked.slice(0, Math.max(0, stories.length - count)).map((s) => s.id));

  return stories
    .filter((s) => !exclude.has(s.id))
    .map((s) => {
      const personal = personalRelevance(s, prefs);
      const overlooked = (1 - personal) * 0.45;
      const constructive = constructiveHint(s) ? 0.25 : 0;
      const novelty = s.previouslyReported ? 0.05 : 0.2;
      const analysis = opts?.analysisById?.get(s.id);
      const worldview = scoreDiscoveryWorldview({
        title: s.title,
        summary: s.summary ?? analysis?.whatHappened,
        topics: s.topics,
        packet: opts?.packetsByClusterId?.get(s.id),
        discoveryAngle: analysis?.discoveryAngle,
      });
      // Prefer worldview expansion; suppress alarming clickbait (§21).
      // Evidence quality > source quantity: thin/insufficient packets lose rank.
      const discoveryScore =
        overlooked +
        constructive +
        novelty +
        (s.discoveryScore ?? 0.4) * 0.25 +
        s.globalImportance * 0.1 +
        worldview.score * 0.35 -
        (worldview.alarming ? 0.25 : 0) -
        (worldview.evidenceOk ? 0 : 0.2);
      return { ...s, discoveryScore };
    })
    .filter((s) => (s.discoveryScore ?? 0) > 0.15)
    .sort((a, b) => (b.discoveryScore ?? 0) - (a.discoveryScore ?? 0))
    .slice(0, count);
}

/**
 * Following: stories matching followed narratives / continuity tokens.
 * Agent 4 owns narrative persistence; this selects candidates by token overlap.
 */
export function selectFollowingStories(
  stories: RankableStory[],
  opts: {
    narrativeTopics?: string[];
    narrativeTitleTokens?: string[];
    limit?: number;
  } = {},
): RankableStory[] {
  const topics = (opts.narrativeTopics ?? []).map((t) => t.toLowerCase());
  const tokens = (opts.narrativeTitleTokens ?? [])
    .map((t) => t.toLowerCase())
    .filter((t) => t.length > 3);
  if (!topics.length && !tokens.length) {
    return stories.filter((s) => s.isFollowed || s.materialUpdate).slice(0, opts.limit ?? 3);
  }
  return stories
    .filter((s) => {
      const ct = s.topics.map((t) => t.toLowerCase());
      const hay = s.title.toLowerCase();
      const topicHit = topics.some((t) => ct.includes(t));
      const titleHit = tokens.some((t) => hay.includes(t));
      return titleHit && (topicHit || s.materialUpdate || s.isFollowed);
    })
    .sort((a, b) => {
      const am = a.materialUpdate ? 1 : 0;
      const bm = b.materialUpdate ? 1 : 0;
      return bm - am || b.globalImportance - a.globalImportance;
    })
    .slice(0, opts.limit ?? 3);
}

/**
 * Compose edition targets with distinct policies and limited multi-experience overlap.
 */
export function selectForExperiences(
  stories: RankableStory[],
  prefs: Preferences,
  opts: {
    horizonCount?: number;
    discoveryCount?: number;
    narrativeTopics?: string[];
    narrativeTitleTokens?: string[];
    funnelTargets?: EditorialFunnelTargets;
  } = {},
): ExperienceSelection {
  const funnel =
    opts.funnelTargets ?? DEFAULT_EDITORIAL_FUNNEL_TARGETS;
  const counts = experienceCountsFromFunnel(prefs.briefingLength, funnel);
  const briefing = selectWithinFunnelTarget(
    selectBriefing(stories, prefs),
    funnel.briefingStories,
  );
  // Agent 3 eligibility-gated Horizon (not a recycled Briefing top-N).
  const horizon = selectWithinFunnelTarget(
    selectHorizonEligible(stories, prefs, {
      count: opts.horizonCount ?? counts.horizon,
      briefingIds: briefing.map((b) => b.id),
      maxBriefingOverlap: 1,
    }),
    funnel.horizonStories,
  );
  const discovery = selectWithinFunnelTarget(
    selectDiscoveryStories(
      stories,
      prefs,
      opts.discoveryCount ?? counts.discovery,
    ),
    funnel.discoveryStories,
  );
  const following = selectFollowingStories(stories, {
    narrativeTopics: opts.narrativeTopics,
    narrativeTitleTokens: opts.narrativeTitleTokens,
  });

  const briefingIds = new Set(briefing.map((s) => s.id));
  const horizonIds = new Set(horizon.map((s) => s.id));
  const discoveryIds = new Set(discovery.map((s) => s.id));

  // Soft-dedupe: if a Discovery pick is already a briefing lead with no constructive/
  // worldview edge, replace it.
  const discoveryFinal = discovery.filter((d) => {
    if (!briefingIds.has(d.id)) return true;
    return constructiveHint(d) || (d.discoveryScore ?? 0) >= 0.85;
  });
  const discoveryTarget = Math.min(
    opts.discoveryCount ?? counts.discovery,
    funnel.discoveryStories.max,
  );
  if (discoveryFinal.length < discoveryTarget) {
    for (const s of selectDiscoveryStories(stories, prefs, 6)) {
      if (discoveryFinal.length >= discoveryTarget) break;
      if (discoveryFinal.some((d) => d.id === s.id)) continue;
      if (briefingIds.has(s.id) && !constructiveHint(s)) continue;
      discoveryFinal.push(s);
    }
  }

  const discoveryCapped = selectWithinFunnelTarget(
    discoveryFinal,
    funnel.discoveryStories,
  );

  const multiExperience: ExperienceSelection["multiExperience"] = [];
  for (const s of stories) {
    const experiences: ExperienceKind[] = [];
    if (briefingIds.has(s.id)) experiences.push("briefing");
    if (horizonIds.has(s.id)) experiences.push("horizon");
    if (discoveryCapped.some((d) => d.id === s.id)) experiences.push("discovery");
    if (following.some((f) => f.id === s.id)) experiences.push("following");
    if (experiences.length >= 2) {
      const reason =
        experiences.includes("briefing") && experiences.includes("horizon")
          ? "Briefing for near-term attention; Horizon for longer-arc consequence."
          : experiences.includes("discovery")
            ? "Also in Discovery for worldview/constructive angle beyond briefing framing."
            : "Multi-experience overlap justified by distinct product surfaces.";
      multiExperience.push({ id: s.id, experiences, reason });
    }
  }

  return {
    briefing,
    horizon,
    discovery: discoveryCapped,
    following,
    multiExperience,
  };
}

