/**
 * Following narrative memory — what the user already knows, and when a change is material.
 * Deterministic heuristics (no vector DB). Honesty over notification spam.
 */

export type NarrativeEventKind = "material_update" | "previously_reported" | "note";

export interface NarrativeMemoryEvent {
  id?: string;
  clusterId?: string | null;
  kind: string;
  summary: string;
  createdAt?: Date | string | null;
}

export interface FollowedNarrative {
  id: string;
  title: string;
  description?: string;
  topics: string[];
  /** When false / omitted and prefs gate follows, skip linking. */
  followed?: boolean;
}

export interface NarrativeCandidate {
  clusterId: string;
  title: string;
  topics: string[];
  summary?: string;
  /** Optional analysis continuity / what-happened text. */
  body?: string;
  globalImportance?: number;
}

export interface NarrativeKnowledge {
  narrativeId: string;
  knownClusterIds: Set<string>;
  knownTitleKeys: Set<string>;
  priorSummaries: string[];
  /** Compact token set the user has already been told. */
  knownTokens: Set<string>;
  lastMaterialAt?: Date | null;
}

export interface NarrativeMatchResult {
  narrativeId: string;
  score: number;
  reason: string;
}

export interface NarrativeChangeDecision {
  kind: NarrativeEventKind;
  summary: string;
  /** True when we should skip inserting another duplicate “previously reported” row. */
  skipPersist: boolean;
  continuityNote: string;
  /** Tokens / facts that appear new relative to prior knowledge. */
  novelSignals: string[];
}

const STOP = new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "that",
  "this",
  "into",
  "over",
  "after",
  "before",
  "about",
  "have",
  "has",
  "had",
  "were",
  "was",
  "are",
  "been",
  "will",
  "would",
  "could",
  "should",
  "their",
  "there",
  "what",
  "when",
  "where",
  "which",
  "while",
  "than",
  "then",
  "them",
  "they",
  "said",
  "says",
  "a",
  "an",
  "of",
  "to",
  "in",
  "on",
  "at",
  "by",
  "as",
  "or",
  "is",
  "it",
]);

/** Material-change cue phrases — new development, not restatement. */
const MATERIAL_CUES =
  /\b(broke|break(ing)?|ceasefire|agreement|signed|passed|approved|struck|attack(ed|s)?|invasion|withdraw|resign(ed|s|ation)?|election|verdict|sanction(s|ed)?|explosion|casualty|casualties|killed|hostage|treaty|indict(ed|ment)?|coup|emergency|deadline|ultimatum|unprecedented)\b/i;

function normalizeTitleKey(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function tokenizeForMemory(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 3 && !STOP.has(t));
}

export function buildNarrativeKnowledge(
  narrativeId: string,
  events: NarrativeMemoryEvent[],
): NarrativeKnowledge {
  const knownClusterIds = new Set<string>();
  const knownTitleKeys = new Set<string>();
  const priorSummaries: string[] = [];
  const knownTokens = new Set<string>();
  let lastMaterialAt: Date | null = null;

  for (const e of events) {
    if (e.clusterId) knownClusterIds.add(e.clusterId);
    priorSummaries.push(e.summary);
    for (const tok of tokenizeForMemory(e.summary)) knownTokens.add(tok);
    // Pull a title-like fragment after common prefixes
    const titleish = e.summary.replace(
      /^(material update|previously reported context linked|previously reported):\s*/i,
      "",
    );
    if (titleish) knownTitleKeys.add(normalizeTitleKey(titleish));
    if (e.kind === "material_update" && e.createdAt) {
      const d = typeof e.createdAt === "string" ? new Date(e.createdAt) : e.createdAt;
      if (!lastMaterialAt || d > lastMaterialAt) lastMaterialAt = d;
    }
  }

  return {
    narrativeId,
    knownClusterIds,
    knownTitleKeys,
    priorSummaries,
    knownTokens,
    lastMaterialAt,
  };
}

/**
 * Score whether a cluster belongs on a followed narrative timeline.
 */
export function matchStoryToNarrative(
  narrative: FollowedNarrative,
  candidate: NarrativeCandidate,
): NarrativeMatchResult | null {
  const topics = narrative.topics.map((t) => t.toLowerCase());
  const ct = candidate.topics.map((t) => t.toLowerCase());
  const titleTokens = tokenizeForMemory(narrative.title);
  const hay = `${candidate.title} ${candidate.summary ?? ""} ${candidate.body ?? ""}`.toLowerCase();

  const topicHit = topics.some((t) => ct.includes(t) || hay.includes(t));
  const titleHit = titleTokens.some((t) => hay.includes(t));
  const securityish =
    /border|conflict|security council|diplomacy|ceasefire|war|military/.test(hay) &&
    topics.some((t) => ["security", "world", "politics"].includes(t));

  if (!(titleHit && (topicHit || securityish))) {
    return null;
  }

  let score = 0;
  if (titleHit) score += 0.45;
  if (topicHit) score += 0.35;
  if (securityish) score += 0.1;
  if ((candidate.globalImportance ?? 0) >= 0.72) score += 0.1;

  return {
    narrativeId: narrative.id,
    score: Math.min(1, score),
    reason: titleHit
      ? `Title/topic continuity with “${narrative.title}”.`
      : `Topic continuity with followed narrative “${narrative.title}”.`,
  };
}

/**
 * Decide material_update vs previously_reported given what the user already knows.
 *
 * Rules:
 * - Same cluster already linked → skip (or previously_reported if forced).
 * - Same title already on timeline → previously_reported, skip persist.
 * - Novel high-signal tokens / material cue phrases → material_update.
 * - Otherwise previously_reported (and skip if we already have a similar note).
 */
export function classifyNarrativeChange(
  knowledge: NarrativeKnowledge,
  candidate: NarrativeCandidate,
  opts?: { forceMaterial?: boolean },
): NarrativeChangeDecision {
  const titleKey = normalizeTitleKey(candidate.title);
  const alreadyCluster =
    knowledge.knownClusterIds.has(candidate.clusterId) ||
    knowledge.knownTitleKeys.has(titleKey);

  const text = `${candidate.title} ${candidate.summary ?? ""} ${candidate.body ?? ""}`;
  const tokens = tokenizeForMemory(text);
  const novelSignals = tokens.filter((t) => !knowledge.knownTokens.has(t)).slice(0, 12);
  const noveltyRatio =
    tokens.length === 0 ? 0 : novelSignals.length / Math.max(tokens.length, 1);
  const cueHit = MATERIAL_CUES.test(text);

  const continuityNote = alreadyCluster
    ? `User already saw cluster/title on this narrative — restating as previously reported.`
    : novelSignals.length
      ? `Continuity: ${novelSignals.slice(0, 5).join(", ")} appear new relative to prior timeline.`
      : `Continuity: overlaps prior narrative knowledge; no strong material delta.`;

  if (alreadyCluster && !opts?.forceMaterial) {
    return {
      kind: "previously_reported",
      summary: `Previously reported context linked: ${candidate.title}`,
      skipPersist: true,
      continuityNote,
      novelSignals: [],
    };
  }

  const material =
    opts?.forceMaterial === true ||
    (!alreadyCluster && (cueHit || noveltyRatio >= 0.45) && novelSignals.length >= 3);

  if (material) {
    return {
      kind: "material_update",
      summary: `Material update: ${candidate.title}`,
      skipPersist: false,
      continuityNote,
      novelSignals,
    };
  }

  // Near-duplicate restatement of known narrative — don't spam the timeline.
  const overlappingPrior = knowledge.priorSummaries.some((s) => {
    const priorToks = new Set(tokenizeForMemory(s));
    const overlap = tokens.filter((t) => priorToks.has(t)).length;
    return tokens.length > 0 && overlap / tokens.length >= 0.6;
  });

  return {
    kind: "previously_reported",
    summary: `Previously reported context linked: ${candidate.title}`,
    skipPersist: overlappingPrior || alreadyCluster,
    continuityNote,
    novelSignals,
  };
}

/**
 * Pick followed narratives (respect prefs.followedNarrativeIds when provided).
 */
export function activeNarratives<T extends FollowedNarrative>(
  narratives: T[],
  followedIds: string[] | undefined,
): T[] {
  if (!followedIds || followedIds.length === 0) {
    // Empty follow list historically meant “all seeded narratives” in Phase 1 seed UX.
    return narratives;
  }
  const set = new Set(followedIds);
  return narratives.filter((n) => set.has(n.id));
}
