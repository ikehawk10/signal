/**
 * Following narrative memory — durable identity + material-change honesty.
 * Deterministic heuristics (no vector DB). Honesty over notification spam.
 */

import type { MaterialChangeKind, NarrativeIdentityKind } from "./schemas.js";

export type NarrativeEventKind = "material_update" | "previously_reported" | "note";

export interface NarrativeMemoryEvent {
  id?: string;
  clusterId?: string | null;
  kind: string;
  summary: string;
  changeKind?: string | null;
  dedupeKey?: string | null;
  createdAt?: Date | string | null;
  /** When true, prior AI speculation — must not harden into factual memory. */
  isAiSpeculation?: boolean;
}

export interface FollowedNarrative {
  id: string;
  title: string;
  description?: string;
  topics: string[];
  durableKey?: string;
  identityKind?: NarrativeIdentityKind | string;
  currentState?: string | null;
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
  implications?: string;
  evidenceNotes?: string[];
  contradictionNotes?: string[];
  globalImportance?: number;
  /** Stable cluster key from Agent 1 clustering — links event identity. */
  stableKey?: string;
  publisherCount?: number;
}

export interface NarrativeKnowledge {
  narrativeId: string;
  knownClusterIds: Set<string>;
  knownTitleKeys: Set<string>;
  knownStableKeys: Set<string>;
  knownDedupeKeys: Set<string>;
  priorSummaries: string[];
  /** Compact token set the user has already been told (facts only). */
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
  changeKind: MaterialChangeKind;
  summary: string;
  /** True when we should skip inserting another duplicate row / notification. */
  skipPersist: boolean;
  notify: boolean;
  continuityNote: string;
  whyItMatters: string;
  novelSignals: string[];
  dedupeKey: string;
  remainingUncertainties: string[];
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

const ESCALATION =
  /\b(escalat|attack(ed|s)?|invasion|strike(s|d)?|missile|casualt|killed|explosion|coup|emergency|ultimatum|unprecedented)\b/i;
const RESOLUTION =
  /\b(ceasefire|agreement|signed|treaty|withdraw|de[- ]escalat|truce|settled|resolved)\b/i;
const OUTCOME =
  /\b(forecast|expected|likely|unlikely|will |outlook|projection|revised)\b/i;
const TIMELINE =
  /\b(delay(ed)?|deadline|postponed|accelerat|earlier|later|schedule|timeline)\b/i;
const CONTRADICTION =
  /\b(contradict|deny|denied|refut|walked back|contrary|dispute(d|s)?)\b/i;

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

/** Stable durable key for a user narrative (survives cluster rebuilds). */
export function makeNarrativeDurableKey(title: string, topics: string[]): string {
  const base = normalizeTitleKey(title).replace(/\s+/g, "-").slice(0, 48) || "narrative";
  const topicBit = topics
    .map((t) => t.toLowerCase())
    .sort()
    .slice(0, 3)
    .join("+");
  return `nar:${base}:${topicBit || "general"}`;
}

export function buildNarrativeKnowledge(
  narrativeId: string,
  events: NarrativeMemoryEvent[],
): NarrativeKnowledge {
  const knownClusterIds = new Set<string>();
  const knownTitleKeys = new Set<string>();
  const knownStableKeys = new Set<string>();
  const knownDedupeKeys = new Set<string>();
  const priorSummaries: string[] = [];
  const knownTokens = new Set<string>();
  let lastMaterialAt: Date | null = null;

  for (const e of events) {
    if (e.isAiSpeculation) {
      // Speculation must not harden into factual memory tokens.
      continue;
    }
    if (e.clusterId) knownClusterIds.add(e.clusterId);
    if (e.dedupeKey) {
      knownDedupeKeys.add(e.dedupeKey);
      // Pipeline stores cluster.stableKey as dedupeKey when available.
      if (
        !e.dedupeKey.startsWith("title:") &&
        !e.dedupeKey.startsWith("cluster:") &&
        !e.dedupeKey.startsWith("seed:")
      ) {
        knownStableKeys.add(e.dedupeKey);
      }
    }
    priorSummaries.push(e.summary);
    for (const tok of tokenizeForMemory(e.summary)) knownTokens.add(tok);
    const titleish = e.summary.replace(
      /^(material update(\s*\([^)]*\))?|previously reported context linked|previously reported|factual development|escalation|resolution|corroboration noted):\s*/i,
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
    knownStableKeys,
    knownDedupeKeys,
    priorSummaries,
    knownTokens,
    lastMaterialAt,
  };
}

/**
 * Score whether a cluster belongs on a followed narrative timeline.
 * Event identity (stableKey) strengthens continuity across rebuilds.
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
  if (candidate.stableKey) score += 0.05;

  return {
    narrativeId: narrative.id,
    score: Math.min(1, score),
    reason: titleHit
      ? `Title/topic continuity with “${narrative.title}”.`
      : `Topic continuity with followed narrative “${narrative.title}”.`,
  };
}

function classifyChangeKind(
  text: string,
  candidate: NarrativeCandidate,
  noveltyRatio: number,
): MaterialChangeKind {
  if (CONTRADICTION.test(text) || (candidate.contradictionNotes?.length ?? 0) > 0) {
    return "contradiction";
  }
  if (RESOLUTION.test(text)) return "resolution";
  if (ESCALATION.test(text)) return "escalation";
  if (TIMELINE.test(text)) return "timeline_change";
  if (OUTCOME.test(text)) return "outcome_shift";
  if ((candidate.publisherCount ?? 1) >= 3 && noveltyRatio < 0.35) {
    return "new_corroboration";
  }
  if (noveltyRatio < 0.25) return "repetitive_coverage";
  return "factual_development";
}

function whyForChange(kind: MaterialChangeKind, title: string): string {
  switch (kind) {
    case "escalation":
      return `Escalation signal in “${title.slice(0, 80)}” — stakes or violence markers shifted.`;
    case "resolution":
      return `Possible resolution/de-escalation in “${title.slice(0, 80)}”.`;
    case "contradiction":
      return `Contradictory evidence appeared relative to prior coverage of this narrative.`;
    case "timeline_change":
      return `Timeline or deadline posture changed for this narrative.`;
    case "outcome_shift":
      return `Expected outcome language shifted — treat as uncertain until corroborated.`;
    case "new_corroboration":
      return `Additional outlets corroborate an existing thread (not necessarily new facts).`;
    case "repetitive_coverage":
      return `Coverage looks repetitive relative to what you already know.`;
    default:
      return `New factual development relative to your prior narrative memory.`;
  }
}

/**
 * Decide material_update vs previously_reported given what the user already knows.
 */
export function classifyNarrativeChange(
  knowledge: NarrativeKnowledge,
  candidate: NarrativeCandidate,
  opts?: {
    forceMaterial?: boolean;
    quietRepetitive?: boolean;
    alreadyKnew?: boolean;
  },
): NarrativeChangeDecision {
  const titleKey = normalizeTitleKey(candidate.title);
  const dedupeKey =
    candidate.stableKey?.trim() ||
    `title:${titleKey}` ||
    `cluster:${candidate.clusterId}`;

  const alreadyCluster =
    knowledge.knownClusterIds.has(candidate.clusterId) ||
    knowledge.knownTitleKeys.has(titleKey) ||
    knowledge.knownDedupeKeys.has(dedupeKey) ||
    (candidate.stableKey
      ? knowledge.knownStableKeys.has(candidate.stableKey)
      : false);

  const text = `${candidate.title} ${candidate.summary ?? ""} ${candidate.body ?? ""} ${candidate.implications ?? ""}`;
  const tokens = tokenizeForMemory(text);
  const novelSignals = tokens.filter((t) => !knowledge.knownTokens.has(t)).slice(0, 12);
  const noveltyRatio =
    tokens.length === 0 ? 0 : novelSignals.length / Math.max(tokens.length, 1);

  const changeKind = classifyChangeKind(text, candidate, noveltyRatio);
  const continuityNote = alreadyCluster
    ? `User already saw this cluster/title/stable key — restating as previously reported.`
    : novelSignals.length
      ? `Continuity: ${novelSignals.slice(0, 5).join(", ")} appear new relative to prior timeline.`
      : `Continuity: overlaps prior narrative knowledge; no strong material delta.`;

  const uncertainties = [
    ...(candidate.contradictionNotes ?? []).slice(0, 2),
    changeKind === "outcome_shift"
      ? "Outcome language is interpretive until grounded in sourced facts."
      : null,
  ].filter(Boolean) as string[];

  if (opts?.alreadyKnew || (alreadyCluster && !opts?.forceMaterial)) {
    return {
      kind: "previously_reported",
      changeKind: "repetitive_coverage",
      summary: `Previously reported context linked: ${candidate.title}`,
      skipPersist: true,
      notify: false,
      continuityNote,
      whyItMatters: whyForChange("repetitive_coverage", candidate.title),
      novelSignals: [],
      dedupeKey,
      remainingUncertainties: uncertainties,
    };
  }

  const materialKinds: MaterialChangeKind[] = [
    "factual_development",
    "outcome_shift",
    "contradiction",
    "timeline_change",
    "escalation",
    "resolution",
  ];
  const material =
    opts?.forceMaterial === true ||
    (!alreadyCluster &&
      materialKinds.includes(changeKind) &&
      (noveltyRatio >= 0.35 ||
        changeKind === "escalation" ||
        changeKind === "resolution" ||
        changeKind === "contradiction") &&
      novelSignals.length >= 2);

  if (material) {
    return {
      kind: "material_update",
      changeKind,
      summary: `Material update (${changeKind.replace(/_/g, " ")}): ${candidate.title}`,
      skipPersist: false,
      notify: true,
      continuityNote,
      whyItMatters: whyForChange(changeKind, candidate.title),
      novelSignals,
      dedupeKey,
      remainingUncertainties: uncertainties,
    };
  }

  if (changeKind === "new_corroboration" && !alreadyCluster) {
    return {
      kind: "note",
      changeKind,
      summary: `Corroboration noted: ${candidate.title}`,
      skipPersist: false,
      notify: false,
      continuityNote,
      whyItMatters: whyForChange(changeKind, candidate.title),
      novelSignals,
      dedupeKey,
      remainingUncertainties: uncertainties,
    };
  }

  const overlappingPrior = knowledge.priorSummaries.some((s) => {
    const priorToks = new Set(tokenizeForMemory(s));
    const overlap = tokens.filter((t) => priorToks.has(t)).length;
    return tokens.length > 0 && overlap / tokens.length >= 0.6;
  });

  const quiet = opts?.quietRepetitive !== false;
  return {
    kind: "previously_reported",
    changeKind: "repetitive_coverage",
    summary: `Previously reported context linked: ${candidate.title}`,
    skipPersist: quiet || overlappingPrior || alreadyCluster,
    notify: false,
    continuityNote,
    whyItMatters: whyForChange("repetitive_coverage", candidate.title),
    novelSignals,
    dedupeKey,
    remainingUncertainties: uncertainties,
  };
}

/**
 * Pick followed narratives.
 *
 * Semantics (intentional):
 * - `undefined` → legacy fallback: treat as follow-all (pre-prefs rows).
 * - `[]` → follow none (explicit unfollow of everything must stick).
 * - non-empty → only listed ids.
 */
export function activeNarratives<T extends FollowedNarrative>(
  narratives: T[],
  followedIds: string[] | undefined,
): T[] {
  if (followedIds === undefined) {
    return narratives;
  }
  if (followedIds.length === 0) {
    return [];
  }
  const set = new Set(followedIds);
  return narratives.filter((n) => set.has(n.id));
}

/**
 * Whether a notification with this dedupe key should be inserted.
 * Survives across edition rebuilds when prior notification rows are retained.
 */
export function shouldNotifyMaterialUpdate(input: {
  decision: Pick<NarrativeChangeDecision, "notify" | "kind">;
  dedupeKey: string;
  existingNotificationDedupeKeys: Iterable<string>;
}): boolean {
  if (!input.decision.notify || input.decision.kind !== "material_update") {
    return false;
  }
  const seen = new Set(input.existingNotificationDedupeKeys);
  return Boolean(input.dedupeKey) && !seen.has(input.dedupeKey);
}

/** Notification dedupe key for a narrative material update. */
export function notificationDedupeKey(
  narrativeId: string,
  changeDedupeKey: string,
): string {
  return `nar:${narrativeId}:${changeDedupeKey}`;
}
