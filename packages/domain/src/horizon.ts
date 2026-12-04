import type {
  AttributedForecast,
  HorizonEligibilityKind,
  HorizonEntry,
  HorizonLifecycle,
  Preferences,
  StoryAnalysis,
} from "./schemas.js";
import { personalRelevance, selectBriefing, type RankableStory } from "./personalization.js";

export type HorizonFitStory = RankableStory & {
  freshnessHours?: number;
  sourceCount?: number;
  analysis?: StoryAnalysis;
};

export type HorizonEligibility = {
  eligible: boolean;
  score: number;
  kinds: HorizonEligibilityKind[];
  reasons: string[];
  exclusionReason?: string;
};

export type HorizonSelection = HorizonFitStory & {
  relevance: number;
  horizonScore: number;
  reasons: string[];
  eligibility: HorizonEligibility;
  trendKey: string;
};

export type ForecastStatus =
  | "open"
  | "revisited"
  | "confirmed"
  | "falsified"
  | "expired";

export type ForecastRecord = {
  id: string;
  text: string;
  horizon?: string;
  status: ForecastStatus;
  source?: string;
  clusterId?: string | null;
  trendKey?: string | null;
  revisitNote?: string | null;
};

export type ForecastRevisitDecision = ForecastRecord & {
  revisitedAt?: string;
  matchedEvidence?: string;
};

export type ProjectedHorizonNotes = NonNullable<StoryAnalysis["horizonNotes"]>;

export type TrendAssociation = {
  trendKey: string;
  title: string;
  topics: string[];
  clusterIds: string[];
  stories: HorizonFitStory[];
};

export type NarrativeHint = {
  id: string;
  title: string;
  topics: string[];
};

const ELIGIBILITY_PATTERNS: Array<{
  kind: Exclude<HorizonEligibilityKind, "ineligible_isolated_event">;
  re: RegExp;
  weight: number;
  label: string;
}> = [
  {
    kind: "structural_change",
    re: /\b(structural|secular|realign(?:ment)?|institution(?:al)?|paradigm|fundamentals?)\b/i,
    weight: 0.22,
    label: "Emerging structural change language",
  },
  {
    kind: "technological_development",
    // Prefer sustained tech shifts — bare "AI" alone is handled with a lower
    // weight and must still clear the sustained-pattern gate below.
    re: /\b(artificial intelligence|semiconductor|software engineering|inference|automation|platform shift|ai tooling|ai (?:labor|employment|governance|safety))\b/i,
    weight: 0.18,
    label: "Sustained technological development signal",
  },
  {
    kind: "economic_shift",
    re: /\b(econom(?:y|ic)|pricing|labor market|employment|affordability|productivity|cost of)\b/i,
    weight: 0.16,
    label: "Significant economic shift signal",
  },
  {
    kind: "geopolitical_realignment",
    re: /\b(geopolitical|alliance|trade corridor|multipolar|diplomacy|sanctions regime)\b/i,
    weight: 0.18,
    label: "Developing geopolitical realignment",
  },
  {
    kind: "scientific_breakthrough",
    re: /\b(clinical trial|breakthrough|peer[- ]reviewed|genome|vaccine platform|research shows)\b/i,
    weight: 0.16,
    label: "Meaningful scientific development",
  },
  {
    kind: "expert_forecast",
    re: /\b(analysts? (?:predict|forecast|expect)|forecast|outlook|projected to)\b/i,
    weight: 0.2,
    label: "Credible expert-forecast language in sources",
  },
  {
    kind: "policy_change",
    re: /\b(regulat(?:ion|ory)|legislation|policy (?:shift|change)|export control|rulemaking)\b/i,
    weight: 0.16,
    label: "Consequential policy change",
  },
  {
    kind: "persistent_pattern",
    // Do NOT match bare "year" / "years" — that false-positives App of the Year
    // and anniversary retrospectives as structural trends.
    re: /\b(trend|trajectory|multi[- ]year|decade(?:-scale)?|ongoing|sustained|across (?:multiple|several) )\b/i,
    weight: 0.2,
    label: "Persistent pattern across time / events",
  },
];

const BREAKING_RE =
  /\b(breaking|just in|minutes ago|live updates?|developing now|this morning|overnight|hour[- ]by[- ]hour)\b/i;

const TRIVIAL_RE =
  /\b(box office|red carpet|celebrity|gossip|viral meme|game recap|lottery)\b/i;

/** Commemorative / retrospective packaging — not a structural trend. */
export const COMMEMORATIVE_RE =
  /\b(anniversary|centennial|commemorat(?:e|es|ing|ion)?|retrospect(?:ive)?|looks? back|over the years|years of (?:innovation|progress|service|coverage)|hall of fame|lifetime achievement|celebrates?\s+\d+)\b/i;

/** Awards / "App of the Year" packaging — Briefing-or-Discovery, not Horizon. */
export const AWARD_CEREMONY_RE =
  /\b(app of the year|awards?|awarded|awardee|wins? (?:an? )?(?:oscar|emmy|grammy)|best (?:app|product|game) of(?: the)? year|named .{0,40} of the year)\b/i;

/** Weak lone "AI" mention — insufficient without sustained pattern evidence. */
const BARE_AI_RE = /\bai\b/i;

const CONFIRM_RE =
  /\b(confirm(?:ed|s)?|materializ(?:e|ed)|came to pass|as (?:predicted|forecast)|held|stabiliz(?:e|ed))\b/i;

const FALSIFY_RE =
  /\b(falsif(?:y|ied)|contradict(?:ed|s)?|did not (?:happen|materialize)|failed to|reversed|collapsed|unexpectedly)\b/i;

const WEAKEN_RE =
  /\b(weaken(?:ing|ed)?|slow(?:ing|ed)|fade|less likely|cooling|doubt(?:s|ed)?)\b/i;

const STRENGTHEN_RE =
  /\b(strengthen(?:ing|ed)?|accelerat(?:e|ing|ed)|more evidence|corroborat(?:e|ed|ion))\b/i;

/** Minimum eligibility score to publish a Horizon entry (prefer fewer, stronger). */
export const HORIZON_QUALITY_FLOOR = 0.42;

/** Target band for published Horizon trends. */
export const HORIZON_ENTRY_MIN = 3;
export const HORIZON_ENTRY_MAX = 5;

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

function tokenize(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((t) => t.length > 3),
  );
}

/**
 * Overlap on content tokens — max of Jaccard and coverage of the smaller set.
 * Used for forecast↔evidence matching (short lines should still match).
 */
export function textOverlap(a: string, b: string): number {
  const ta = tokenize(a);
  const tb = tokenize(b);
  if (!ta.size || !tb.size) return 0;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter += 1;
  const jaccard = inter / (ta.size + tb.size - inter);
  const coverage = inter / Math.min(ta.size, tb.size);
  return Math.max(jaccard, coverage);
}

function storyHay(story: {
  title: string;
  summary?: string;
  topics?: string[];
}): string {
  return `${story.title} ${story.summary ?? ""} ${(story.topics ?? []).join(" ")}`;
}

/**
 * Durable trend identity from topics + structural stems — stable across editions.
 * Coordinate with Agent 4 narratives via `suggestNarrativeLink`.
 */
export function stableTrendKey(input: {
  title: string;
  topics?: string[];
}): string {
  const topics = (input.topics ?? [])
    .map((t) => t.toLowerCase().replace(/[^a-z0-9]+/g, "-"))
    .filter(Boolean)
    .sort();
  const stems = [...tokenize(input.title)]
    .filter((t) =>
      /ai|software|employment|inference|energy|trade|housing|climate|health|policy|chip|semiconductor|fabricat|capacity|export|labor|diplomacy|research|underwrit|insur/.test(
        t,
      ),
    )
    .map((t) =>
      t.startsWith("chip")
        ? "chip"
        : t.startsWith("semiconductor")
          ? "semiconductor"
          : t.startsWith("fabricat")
            ? "fabricat"
            : t,
    )
    .sort()
    .slice(0, 4);
  const parts = [...topics.slice(0, 3), ...stems];
  if (!parts.length) {
    const fallback = [...tokenize(input.title)].slice(0, 3);
    return `trend:${fallback.join("+") || "general"}`;
  }
  return `trend:${parts.join("+")}`;
}

/**
 * Classify Horizon eligibility. A single unusual event is not automatically a trend.
 * Does not manufacture long-term significance from trivial headlines.
 */
export function assessHorizonEligibility(
  story: HorizonFitStory,
): HorizonEligibility {
  const hay = storyHay(story);
  const kinds: HorizonEligibilityKind[] = [];
  const reasons: string[] = [];
  let score = 0.12 * clamp01(story.globalImportance);

  if (TRIVIAL_RE.test(hay)) {
    return {
      eligible: false,
      score: 0,
      kinds: ["ineligible_isolated_event"],
      reasons: ["Trivial / entertainment framing — not Horizon material."],
      exclusionReason: "trivial_headline",
    };
  }

  if (COMMEMORATIVE_RE.test(hay)) {
    return {
      eligible: false,
      score: 0,
      kinds: ["ineligible_isolated_event"],
      reasons: [
        "Commemorative / anniversary packaging — not evidence of a sustained structural trend.",
      ],
      exclusionReason: "commemorative_event",
    };
  }

  if (AWARD_CEREMONY_RE.test(hay)) {
    return {
      eligible: false,
      score: 0,
      kinds: ["ineligible_isolated_event"],
      reasons: [
        "Awards / App-of-the-Year packaging — isolated news event, not a Horizon trend.",
      ],
      exclusionReason: "award_ceremony",
    };
  }

  if (BREAKING_RE.test(hay) && !ELIGIBILITY_PATTERNS.some((p) => p.re.test(hay))) {
    return {
      eligible: false,
      score: clamp01(score * 0.4),
      kinds: ["ineligible_isolated_event"],
      reasons: ["Breaking/live item without structural or forecast signal."],
      exclusionReason: "isolated_breaking_event",
    };
  }

  for (const pattern of ELIGIBILITY_PATTERNS) {
    if (pattern.re.test(hay)) {
      kinds.push(pattern.kind);
      score += pattern.weight;
      reasons.push(pattern.label);
    }
  }

  // Bare "AI" is a weak hint only — never enough alone for Horizon.
  if (
    BARE_AI_RE.test(hay) &&
    !kinds.includes("technological_development")
  ) {
    score += 0.06;
    reasons.push("Mentions AI — weak signal pending sustained-pattern evidence.");
  }

  const multiSource = (story.sourceCount ?? 1) >= 2;
  if (multiSource) {
    score += 0.08;
    reasons.push("Multi-source cluster supports pattern competition.");
  }
  if (story.previouslyReported || story.materialUpdate) {
    score += 0.1;
    kinds.push("persistent_pattern");
    reasons.push("Continuity with prior reporting — pattern, not one-off.");
  }
  if (BREAKING_RE.test(hay)) {
    score -= 0.14;
    reasons.push("Breaking framing reduces Horizon fit vs Briefing.");
  }
  if (story.freshnessHours != null && story.freshnessHours < 6 && kinds.length < 2) {
    score -= 0.1;
    reasons.push("Very fresh single-signal item — prefer Briefing.");
  }

  // Packet / analysis structural signals — prefer durable trends over single events.
  // Still insufficient alone for commemoratives (already excluded above).
  const structuralFromAnalysis = assessStructuralSignals(story);
  if (structuralFromAnalysis.kinds.length) {
    for (const k of structuralFromAnalysis.kinds) {
      if (!kinds.includes(k)) kinds.push(k);
    }
    score += structuralFromAnalysis.bonus;
    reasons.push(...structuralFromAnalysis.reasons);
  }

  // Isolated news-event packaging (hearing / announcement) without structural depth.
  if (
    /\b(hearing|press conference|announces?|said tuesday|said monday)\b/i.test(hay) &&
    kinds.filter((k) => k !== "ineligible_isolated_event").length <= 1 &&
    !structuralFromAnalysis.kinds.length
  ) {
    score -= 0.16;
    reasons.push(
      "Single news-event packaging without structural trend evidence — prefer Briefing.",
    );
  }

  // Isolated high-importance event without eligibility kinds → exclude.
  if (!kinds.length) {
    return {
      eligible: false,
      score: clamp01(score),
      kinds: ["ineligible_isolated_event"],
      reasons: reasons.length
        ? reasons
        : ["No credible structural / forecast / pattern evidence."],
      exclusionReason: "no_eligibility_signal",
    };
  }

  const uniqueKinds = [...new Set(kinds)];
  // Require sustained-pattern evidence before classifying as a structural trend.
  const sustainedEvidence =
    multiSource ||
    Boolean(story.previouslyReported || story.materialUpdate) ||
    uniqueKinds.length >= 2 ||
    (structuralFromAnalysis.kinds.length > 0 &&
      (notesHaveSustainedLanguage(story) || multiSource));

  if (!sustainedEvidence) {
    return {
      eligible: false,
      score: clamp01(score * 0.5),
      kinds: ["ineligible_isolated_event"],
      reasons: [
        ...reasons,
        "Lacks sustained-pattern evidence (multi-source, continuity, or multiple structural kinds).",
      ],
      exclusionReason: "no_sustained_pattern",
    };
  }

  const eligible = clamp01(score) >= HORIZON_QUALITY_FLOOR;
  return {
    eligible,
    score: clamp01(score),
    kinds: uniqueKinds,
    reasons,
    exclusionReason: eligible ? undefined : "below_quality_floor",
  };
}

function notesHaveSustainedLanguage(story: HorizonFitStory): boolean {
  const blob = [
    ...(story.analysis?.horizonNotes?.structuralChanges ?? []),
    ...(story.analysis?.horizonNotes?.emergingTrends ?? []),
    ...(story.analysis?.layers?.context ?? []),
  ].join(" ");
  return /\b(multi[- ]year|decade|sustained|ongoing|trajectory|structural|secular)\b/i.test(
    blob,
  );
}

/** @deprecated Prefer assessHorizonEligibility — kept for prior call sites. */
export function scoreHorizonFit(story: HorizonFitStory): {
  score: number;
  reasons: string[];
} {
  const e = assessHorizonEligibility(story);
  return { score: e.score, reasons: e.reasons };
}

/**
 * Select Horizon stories that are complementary to Briefing — not a recycled
 * importance top-N. Caps briefing overlap; prefers 3–5 eligible trends.
 */
export function selectHorizon(
  stories: HorizonFitStory[],
  prefs: Preferences,
  opts?: {
    count?: number;
    briefingIds?: Iterable<string>;
    maxBriefingOverlap?: number;
    qualityFloor?: number;
  },
): HorizonSelection[] {
  const count = opts?.count ?? HORIZON_ENTRY_MAX;
  const maxOverlap = opts?.maxBriefingOverlap ?? 1;
  const floor = opts?.qualityFloor ?? HORIZON_QUALITY_FLOOR;
  const briefingIds = new Set(
    opts?.briefingIds ?? selectBriefing(stories, prefs).map((s) => s.id),
  );

  const ranked = stories
    .map((s) => {
      const eligibility = assessHorizonEligibility(s);
      const personal = personalRelevance(s, prefs);
      // Personal relevance is a blend — never a hardcode of founder topics.
      const blended =
        eligibility.score * 0.75 + personal * 0.25 - (briefingIds.has(s.id) ? 0.2 : 0);
      return {
        ...s,
        relevance: eligibility.score,
        horizonScore: clamp01(blended),
        reasons: [
          ...eligibility.reasons,
          personal >= 0.55
            ? "Elevated by configured interest weights."
            : "Global/structural weight exceeds thin personal match.",
          briefingIds.has(s.id)
            ? "Also in Briefing — only kept if Horizon-unique signal."
            : "Not selected for Briefing lead set.",
        ],
        eligibility,
        trendKey: stableTrendKey({ title: s.title, topics: s.topics }),
      };
    })
    .filter((s) => s.eligibility.eligible || s.eligibility.score >= floor)
    .sort((a, b) => b.horizonScore - a.horizonScore);

  const selected: HorizonSelection[] = [];
  let overlap = 0;
  const usedTrends = new Set<string>();
  for (const story of ranked) {
    if (selected.length >= count) break;
    if (!story.eligibility.eligible && story.horizonScore < floor) continue;
    if (usedTrends.has(story.trendKey)) continue;
    const inBriefing = briefingIds.has(story.id);
    if (inBriefing && overlap >= maxOverlap) continue;
    if (inBriefing) overlap += 1;
    usedTrends.add(story.trendKey);
    selected.push(story);
  }

  // Prefer fewer meaningful trends — never pad the slate with weak near-misses.
  const strong = selected.filter((s) => s.eligibility.eligible);
  return strong.slice(0, Math.min(count, HORIZON_ENTRY_MAX));
}

/**
 * Classify whether two clusters are independent developments across time,
 * duplicate coverage of one event, or merely same-topic but unrelated.
 * Text similarity / publisher count alone must not invent a structural trend.
 */
export type DevelopmentRelation = "independent" | "same_event" | "unrelated";

export function classifyDevelopmentRelation(
  a: HorizonFitStory,
  b: HorizonFitStory,
): DevelopmentRelation {
  const titleOverlap = textOverlap(a.title, b.title);
  const hayOverlap = textOverlap(
    `${a.title} ${a.summary ?? ""}`,
    `${b.title} ${b.summary ?? ""}`,
  );
  // Near-duplicate packaging = multiple reports of one event, not multi-event support.
  if (titleOverlap >= 0.55 || hayOverlap >= 0.62) return "same_event";

  const sharedTopics = (a.topics ?? []).filter((t) =>
    (b.topics ?? []).includes(t),
  );
  if (!sharedTopics.length) return "unrelated";

  const stemsA = trendStems(a.title);
  const stemsB = trendStems(b.title);
  const sharedStems = stemsA.filter((s) => stemsB.includes(s));
  const continuity =
    Boolean(a.previouslyReported || a.materialUpdate) ||
    Boolean(b.previouslyReported || b.materialUpdate);

  // Shared topic only (e.g. both "technology") without shared stems or continuity
  // is not enough — avoids merging unrelated AI/tech articles.
  if (!sharedStems.length && hayOverlap < 0.18 && !continuity) {
    return "unrelated";
  }

  // Independent developments: related theme with distinct wording, or continuity
  // across editions, without collapsing into near-duplicate coverage.
  if (
    (sharedStems.length > 0 && hayOverlap >= 0.14 && hayOverlap < 0.62) ||
    (continuity && hayOverlap >= 0.12 && hayOverlap < 0.62) ||
    (hayOverlap >= 0.22 && hayOverlap < 0.55 && sharedStems.length > 0)
  ) {
    return "independent";
  }

  if (hayOverlap < 0.14) return "unrelated";
  return "same_event";
}

function trendStems(title: string): string[] {
  return [...tokenize(title)]
    .filter((t) =>
      /ai|software|employment|inference|energy|trade|housing|climate|health|policy|chip|semiconductor|fabricat|capacity|export|labor|diplomacy|research|underwrit|insur/.test(
        t,
      ),
    )
    .map((t) =>
      t.startsWith("chip")
        ? "chip"
        : t.startsWith("semiconductor")
          ? "semiconductor"
          : t.startsWith("fabricat")
            ? "fabricat"
            : t,
    );
}

/**
 * Distinct independent developments inside an association (dedupes same-event
 * coverage so publisher fan-out cannot inflate multi-event support).
 */
export function countIndependentDevelopments(
  stories: HorizonFitStory[],
): number {
  if (!stories.length) return 0;
  const reps: HorizonFitStory[] = [];
  for (const story of stories) {
    const dup = reps.some(
      (r) => classifyDevelopmentRelation(r, story) === "same_event",
    );
    if (!dup) reps.push(story);
  }
  // Drop unrelated stragglers that only share a broad topic with the lead.
  if (reps.length <= 1) return reps.length;
  const lead = reps[0]!;
  const independent = reps.filter(
    (s, i) =>
      i === 0 || classifyDevelopmentRelation(lead, s) === "independent",
  );
  return Math.max(1, independent.length);
}

/**
 * Group eligible clusters into durable trend identities (multi-event themes).
 * Exact stable keys merge first; only *independent* developments with shared
 * thematic stems are folded — not duplicate-event coverage or unrelated
 * same-topic articles.
 */
export function associateClustersToTrends(
  stories: HorizonFitStory[],
): TrendAssociation[] {
  const map = new Map<string, TrendAssociation>();
  for (const story of stories) {
    const eligibility = assessHorizonEligibility(story);
    if (!eligibility.eligible && eligibility.score < HORIZON_QUALITY_FLOOR) continue;
    const trendKey = stableTrendKey({ title: story.title, topics: story.topics });
    const existing = map.get(trendKey);
    if (existing) {
      // Same durable key can still be duplicate coverage — keep the cluster id
      // for provenance but independence is evaluated later for support counts.
      existing.clusterIds.push(story.id);
      existing.stories.push(story);
      for (const t of story.topics) {
        if (!existing.topics.includes(t)) existing.topics.push(t);
      }
    } else {
      map.set(trendKey, {
        trendKey,
        title: themeTitleFromStory(story),
        topics: [...story.topics],
        clusterIds: [story.id],
        stories: [story],
      });
    }
  }
  return mergeRelatedTrendAssociations([...map.values()]).sort(
    (a, b) => b.stories.length - a.stories.length || b.clusterIds.length - a.clusterIds.length,
  );
}

function mergeRelatedTrendAssociations(
  associations: TrendAssociation[],
): TrendAssociation[] {
  if (associations.length <= 1) return associations;
  const merged: TrendAssociation[] = [];
  const used = new Set<number>();

  for (let i = 0; i < associations.length; i++) {
    if (used.has(i)) continue;
    let current = associations[i]!;
    for (let j = i + 1; j < associations.length; j++) {
      if (used.has(j)) continue;
      const other = associations[j]!;
      if (!trendsAreIndependentDevelopments(current, other)) continue;
      used.add(j);
      current = {
        trendKey: current.trendKey,
        title: current.stories.length >= other.stories.length ? current.title : other.title,
        topics: [...new Set([...current.topics, ...other.topics])],
        clusterIds: [...current.clusterIds, ...other.clusterIds],
        stories: [...current.stories, ...other.stories],
      };
    }
    merged.push(current);
  }
  return merged;
}

function trendsAreIndependentDevelopments(
  a: TrendAssociation,
  b: TrendAssociation,
): boolean {
  const sharedTopics = a.topics.filter((t) => b.topics.includes(t));
  if (!sharedTopics.length) return false;
  // Compare lead stories — require at least one independent pair, and reject
  // if every pair is same_event or unrelated.
  let sawIndependent = false;
  for (const sa of a.stories) {
    for (const sb of b.stories) {
      const rel = classifyDevelopmentRelation(sa, sb);
      if (rel === "same_event") return false;
      if (rel === "independent") sawIndependent = true;
    }
  }
  return sawIndependent;
}

function themeTitleFromStory(story: HorizonFitStory): string {
  // Prefer analysis headline / structural framing over recycling the news event title.
  const structural =
    story.analysis?.horizonNotes?.structuralChanges?.[0] ||
    story.analysis?.layers?.context?.[0] ||
    story.analysis?.headline;
  if (structural && structural.length >= 24) {
    const cut = structural.slice(0, 110);
    const word = cut.lastIndexOf(" ");
    return (word > 40 ? cut.slice(0, word) : cut).replace(/\.$/, "");
  }
  const tokens = [...tokenize(story.title)].slice(0, 5).join(" ");
  if (tokens) return `Trend: ${tokens}`;
  const topics = story.topics.slice(0, 2).join(" / ");
  return topics ? `${topics} developments` : story.title;
}

function assessStructuralSignals(story: HorizonFitStory): {
  kinds: HorizonEligibilityKind[];
  bonus: number;
  reasons: string[];
} {
  const kinds: HorizonEligibilityKind[] = [];
  const reasons: string[] = [];
  let bonus = 0;
  const notes = story.analysis?.horizonNotes;
  const layers = story.analysis?.layers;
  const blob = [
    ...(notes?.structuralChanges ?? []),
    ...(notes?.emergingTrends ?? []),
    ...(layers?.context ?? []),
    ...(notes?.monitoringSignals ?? []),
  ].join(" ");

  if ((notes?.structuralChanges?.length ?? 0) > 0 || /structural|trajectory|multi[- ]year|regime/i.test(blob)) {
    kinds.push("structural_change");
    bonus += 0.14;
    reasons.push("Analysis/packet marks a structural change — not a one-off event.");
  }
  if ((notes?.emergingTrends?.length ?? 0) > 0 || /trend|ongoing|sustained/i.test(blob)) {
    kinds.push("persistent_pattern");
    bonus += 0.1;
    reasons.push("Emerging / persistent pattern evidence in analysis layers.");
  }
  if ((notes?.competingScenarios?.length ?? 0) >= 2 || (layers?.disagreement?.length ?? 0) >= 1) {
    bonus += 0.06;
    reasons.push("Competing longer-view scenarios support Horizon framing.");
  }
  return { kinds: [...new Set(kinds)], bonus, reasons };
}

/** Optional bridge to Agent 4 narrative rows — never invents narrative IDs. */
export function suggestNarrativeLink(
  trend: { title: string; topics: string[] },
  narratives: NarrativeHint[],
): string | undefined {
  let best: { id: string; score: number } | undefined;
  for (const n of narratives) {
    const topicHit = trend.topics.some((t) =>
      n.topics.map((x) => x.toLowerCase()).includes(t.toLowerCase()),
    );
    const overlap = textOverlap(trend.title, n.title);
    const score = (topicHit ? 0.4 : 0) + overlap;
    if (score >= 0.35 && (!best || score > best.score)) {
      best = { id: n.id, score };
    }
  }
  return best?.id;
}

function takeLines(lines: string[] | undefined, n: number): string[] {
  return (lines ?? []).map((l) => l.trim()).filter(Boolean).slice(0, n);
}

function inferAttributedForecasts(
  notes: NonNullable<StoryAnalysis["horizonNotes"]>,
  analysis: StoryAnalysis,
): AttributedForecast[] {
  const fromNotes = (notes.forecasts ?? []).map((f) => {
    const looksExpert =
      f.attribution === "expert" ||
      notes.expertPredictions.some((p) => textOverlap(p, f.text) >= 0.34);
    // Never upgrade to expert without a source URL/publisher on the forecast
    // or an overlapping expertPredictions line grounded in analysis sources.
    const expertGrounded =
      looksExpert &&
      (Boolean(f.sourceUrl) ||
        Boolean(f.publisher) ||
        notes.expertPredictions.some((p) => textOverlap(p, f.text) >= 0.34));
    const kind = expertGrounded
      ? ("expert" as const)
      : f.kind === "observed_trend"
        ? ("observed_trend" as const)
        : ("signal_scenario" as const);
    return {
      ...f,
      kind,
      attribution: expertGrounded
        ? ("expert" as const)
        : kind === "signal_scenario"
          ? ("signal_analysis" as const)
          : f.attribution === "unattributed"
            ? ("signal_analysis" as const)
            : f.attribution,
      timeHorizon: f.timeHorizon || f.horizon || "unspecified",
      assumptions: f.assumptions?.length
        ? f.assumptions
        : ["Based on titles/snippets available in this edition only."],
      evidenceFor: f.evidenceFor?.length ? f.evidenceFor : takeLines(notes.facts, 2),
      evidenceAgainst: f.evidenceAgainst?.length
        ? f.evidenceAgainst
        : takeLines(notes.uncertainty, 2),
      confidence: f.confidence ?? "unknown",
      monitoringIndicators: f.monitoringIndicators?.length
        ? f.monitoringIndicators
        : takeLines(notes.monitoringSignals ?? notes.uncertainty, 3),
      invalidationConditions: f.invalidationConditions?.length
        ? f.invalidationConditions
        : [
            "Material contradiction from independent outlets on the core claim.",
            "Named institutions reverse the cited trajectory.",
          ],
    } satisfies AttributedForecast;
  });

  if (fromNotes.length) return fromNotes;

  // Build conservative Signal scenarios from implications — never labeled expert.
  const scenarioText = analysis.implications?.trim();
  if (!scenarioText) return [];
  return [
    {
      id: "signal-scenario-1",
      text: scenarioText,
      kind: "signal_scenario",
      attribution: "signal_analysis",
      timeHorizon: "unspecified",
      horizon: "near-term",
      assumptions: ["Snippet-level evidence; not an expert consensus claim."],
      evidenceFor: takeLines(notes.facts, 2),
      evidenceAgainst: takeLines(notes.uncertainty, 2),
      confidence: "low",
      monitoringIndicators: takeLines(notes.uncertainty, 2),
      invalidationConditions: [
        "No corroboration appears in subsequent editions.",
      ],
      status: "open",
    },
  ];
}

/**
 * Ensure Horizon layers are populated for UI usage. Additive schema fields are
 * filled from existing notes/analysis when analyzers have not yet set them —
 * does not invent expert quotes.
 */
export function projectHorizonNotes(
  analysis: StoryAnalysis,
): ProjectedHorizonNotes | undefined {
  const notes = analysis.horizonNotes;
  if (!notes) return undefined;

  const emergingTrends =
    notes.emergingTrends?.length
      ? notes.emergingTrends
      : takeLines(
          [
            ...notes.aiAnalysis.filter((l) =>
              ELIGIBILITY_PATTERNS.some((p) => p.re.test(l)),
            ),
            analysis.implications,
          ],
          3,
        );

  const structuralChanges =
    notes.structuralChanges?.length
      ? notes.structuralChanges
      : takeLines(
          [analysis.whyItMatters, analysis.implications].filter((l) =>
            /structural|trend|trajectory|shift|outlook|years?|decade/i.test(l),
          ),
          3,
        );

  const competingScenarios =
    notes.competingScenarios?.length
      ? notes.competingScenarios
      : takeLines(notes.competingPerspectives, 4);

  const monitoringSignals =
    notes.monitoringSignals?.length
      ? notes.monitoringSignals
      : takeLines(
          [
            ...notes.uncertainty,
            ...analysis.claims
              .filter((c) =>
                ["prediction", "forecast", "speculation"].includes(c.label),
              )
              .map((c) => `Watch: ${c.text}`),
          ],
          4,
        );

  return {
    ...notes,
    emergingTrends:
      emergingTrends.length > 0
        ? emergingTrends
        : takeLines(notes.aiAnalysis, 2),
    structuralChanges:
      structuralChanges.length > 0
        ? structuralChanges
        : takeLines([analysis.whyItMatters], 1),
    competingScenarios,
    monitoringSignals,
    forecasts: inferAttributedForecasts(
      { ...notes, emergingTrends, structuralChanges, competingScenarios, monitoringSignals },
      analysis,
    ),
  };
}

/**
 * Build a consumer Horizon entry from a selected story + analysis.
 * Prefer publishing fewer entries over weak filler.
 */
export function buildHorizonEntry(
  story: HorizonFitStory,
  analysis: StoryAnalysis,
  prefs: Preferences,
  opts?: {
    lifecycle?: HorizonLifecycle;
    narratives?: NarrativeHint[];
    priorEvidenceStrength?: "stronger" | "weaker" | "same";
  },
): HorizonEntry | null {
  const eligibility = assessHorizonEligibility({
    ...story,
    summary: story.summary ?? analysis.whatHappened,
    analysis: story.analysis ?? analysis,
  });
  if (!eligibility.eligible) return null;

  const notes = projectHorizonNotes(analysis);
  const trendKey = stableTrendKey({ title: story.title, topics: story.topics });
  const personal = personalRelevance(story, prefs);
  const lifecycle =
    opts?.lifecycle ??
    (opts?.priorEvidenceStrength === "stronger"
      ? "strengthening"
      : opts?.priorEvidenceStrength === "weaker"
        ? "weakening"
        : story.previouslyReported
          ? "stable"
          : "emerging");

  // Epistemic hygiene (§19): never promote unattributed lines to expert forecasts.
  const groundedForecasts = (notes?.forecasts ?? []).filter((f) => {
    if (f.kind === "expert" || f.attribution === "expert") {
      return Boolean(f.sourceUrl || f.publisher);
    }
    return f.kind === "observed_trend" || f.kind === "signal_scenario" || !f.kind;
  });

  const supportingEvidence = [
    ...(notes?.facts ?? []),
    ...analysis.claims
      .filter((c) => c.label === "fact" && c.citations.length)
      .map((c) => c.text),
    ...(analysis.layers?.evidence ?? []),
  ].slice(0, 6);

  // Prefer empty evidence/futures over fabricated expert authority.
  const plausibleFutures = [
    ...(notes?.aiAnalysis ?? []).map((l) => `Signal scenario: ${l}`),
    ...groundedForecasts
      .filter((f) => f.kind === "signal_scenario" || f.attribution === "signal_analysis")
      .map((f) => f.text),
  ].slice(0, 4);

  return {
    trendKey,
    title: themeTitleFromStory(story),
    emergingDevelopment: analysis.whatHappened,
    whyItMattersOverTime: analysis.whyItMatters,
    recentChange: analysis.implications,
    supportingEvidence,
    disagreements: notes?.competingScenarios?.length
      ? notes.competingScenarios
      : notes?.competingPerspectives ?? analysis.layers?.disagreement ?? [],
    plausibleFutures,
    watchNext:
      notes?.monitoringSignals ??
      notes?.uncertainty ??
      analysis.layers?.watch ??
      [],
    eligibilityKinds: eligibility.kinds,
    personalRelevanceNote:
      analysis.layers?.personalRelevance ??
      (personal >= 0.45
        ? `Weighted toward your configured interests (${(personal * 100) | 0}/100 ordinal).`
        : `Surfaced for structural consequence more than narrow preference match.`),
    lifecycle,
    clusterIds: [story.id],
    facts: notes?.facts ?? analysis.layers?.evidence?.slice(0, 4) ?? [],
    forecasts: groundedForecasts,
    suggestedNarrativeId: suggestNarrativeLink(
      { title: story.title, topics: story.topics },
      opts?.narratives ?? [],
    ),
  };
}

/**
 * Compose the edition’s Horizon slate: associate trends, build entries, cap at 5.
 */
export function composeHorizonEntries(
  stories: HorizonFitStory[],
  analysisById: Map<string, StoryAnalysis>,
  prefs: Preferences,
  opts?: {
    briefingIds?: Iterable<string>;
    narratives?: NarrativeHint[];
    priorTrendKeys?: Map<string, HorizonLifecycle>;
  },
): HorizonEntry[] {
  const selected = selectHorizon(stories, prefs, {
    count: HORIZON_ENTRY_MAX,
    briefingIds: opts?.briefingIds,
  });
  const entries: HorizonEntry[] = [];
  for (const story of selected) {
    const analysis = analysisById.get(story.id) ?? story.analysis;
    if (!analysis) continue;
    const prior = opts?.priorTrendKeys?.get(story.trendKey);
    const entry = buildHorizonEntry(story, analysis, prefs, {
      lifecycle: prior ?? undefined,
      narratives: opts?.narratives,
    });
    if (entry) entries.push(entry);
  }
  return entries.slice(0, HORIZON_ENTRY_MAX);
}

/**
 * Compare prior vs current trend evidence language for lifecycle labels.
 */
export function inferLifecycleFromEvidence(
  priorSummary: string | undefined,
  currentEvidence: string[],
): HorizonLifecycle {
  if (!priorSummary) return "emerging";
  const blob = currentEvidence.join(" ");
  if (!blob.trim()) return "stable";
  if (STRENGTHEN_RE.test(blob) || textOverlap(priorSummary, blob) >= 0.45) {
    if (STRENGTHEN_RE.test(blob)) return "strengthening";
  }
  if (WEAKEN_RE.test(blob) || FALSIFY_RE.test(blob)) return "weakening";
  if (textOverlap(priorSummary, blob) >= 0.25) return "revised";
  return "stable";
}

/**
 * Revisit open forecasts against new evidence / new forecast lines.
 * Attribution stays conservative: we never invent confirmation without overlap.
 * Historical rows are updated in place — never deleted solely for a new edition.
 */
export function revisitForecastRegister(
  prior: ForecastRecord[],
  evidenceLines: string[],
  opts?: { expireUnmatchedOpen?: boolean },
): ForecastRevisitDecision[] {
  const expireUnmatched = opts?.expireUnmatchedOpen ?? false;
  const now = new Date().toISOString();
  const evidence = evidenceLines.map((e) => e.trim()).filter(Boolean);

  return prior.map((f) => {
    if (f.status !== "open" && f.status !== "revisited") {
      return { ...f };
    }

    let best = {
      score: 0,
      line: "" as string,
      kind: "none" as "none" | "confirm" | "falsify" | "echo",
    };
    for (const line of evidence) {
      const overlap = textOverlap(f.text, line);
      if (overlap < 0.22) continue;
      if (FALSIFY_RE.test(line) && overlap > best.score) {
        best = { score: overlap, line, kind: "falsify" };
      } else if (CONFIRM_RE.test(line) && overlap > best.score) {
        best = { score: overlap, line, kind: "confirm" };
      } else if (overlap > best.score) {
        best = { score: overlap, line, kind: "echo" };
      }
    }

    if (best.kind === "confirm" && best.score >= 0.28) {
      return {
        ...f,
        status: "confirmed",
        revisitedAt: now,
        matchedEvidence: best.line,
        revisitNote: `New evidence aligns with prior forecast (overlap ${(best.score * 100) | 0}%).`,
      };
    }
    if (best.kind === "falsify" && best.score >= 0.28) {
      return {
        ...f,
        status: "falsified",
        revisitedAt: now,
        matchedEvidence: best.line,
        revisitNote: `New evidence conflicts with prior forecast (overlap ${(best.score * 100) | 0}%).`,
      };
    }
    if (best.kind === "echo" && best.score >= 0.35) {
      return {
        ...f,
        status: "revisited",
        revisitedAt: now,
        matchedEvidence: best.line,
        revisitNote: `Related signal still active; forecast kept under watch (overlap ${(best.score * 100) | 0}%).`,
      };
    }
    if (expireUnmatched) {
      return {
        ...f,
        status: "expired",
        revisitedAt: now,
        revisitNote:
          f.revisitNote ??
          "No matching evidence in the new edition; forecast marked expired but retained historically.",
      };
    }
    return { ...f };
  });
}

/** Count shared story ids between Briefing and Horizon. */
export function briefingHorizonOverlapCount(
  briefingIds: Iterable<string>,
  horizonIds: Iterable<string>,
): number {
  const b = new Set(briefingIds);
  let n = 0;
  for (const id of horizonIds) if (b.has(id)) n += 1;
  return n;
}

/** Explicit exclusion helper for evals — true when Horizon must reject the item. */
export function shouldExcludeFromHorizon(story: HorizonFitStory): boolean {
  return !assessHorizonEligibility(story).eligible;
}
