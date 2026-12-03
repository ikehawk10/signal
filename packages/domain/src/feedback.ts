/**
 * Lightweight story feedback → inspectable preference updates.
 * No engagement/outrage optimization; no opaque reinforcement.
 */

import {
  InferredInterestSchema,
  type FeedbackKind,
  type InferredInterest,
  type InterestCategory,
  type Preferences,
} from "./schemas.js";

const SENSITIVE_LABEL =
  /\b(race|ethnicity|religion|sexual|gender identity|pregnancy|disability|mental illness|hiv|ssn|social security|passport|home address)\b/i;

export interface FeedbackApplication {
  prefs: Preferences;
  /** Human-readable explanation of what changed. */
  explanation: string;
  /** New or updated inferred interest ids (empty when only explicit fields changed). */
  touchedInferredIds: string[];
  /** Narrative follow/unfollow side effects for the caller. */
  followNarrativeId?: string;
  unfollowNarrativeId?: string;
  /** Suggested mute topic when not_relevant / less_like_this. */
  mutedTopicAdded?: string;
}

export interface FeedbackContext {
  kind: FeedbackKind;
  clusterId?: string;
  narrativeId?: string;
  title: string;
  topics: string[];
  /** Optional primary category hint from topics. */
  category?: InterestCategory;
  nowIso?: string;
}

function id(): string {
  return `inf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function safeLabel(raw: string): string | null {
  const cleaned = raw.trim().slice(0, 80);
  if (!cleaned) return null;
  if (SENSITIVE_LABEL.test(cleaned)) return null;
  return cleaned;
}

function upsertInferred(
  list: InferredInterest[],
  partial: {
    id?: string;
    createdAt?: string;
    label: string;
    category?: InterestCategory;
    weight: number;
    reason: string;
    source?: "feedback";
  },
  now: string,
): { list: InferredInterest[]; id: string } {
  const labelKey = partial.label.toLowerCase();
  const existing = list.find((i) => i.label.toLowerCase() === labelKey);
  if (existing) {
    const next = InferredInterestSchema.parse({
      ...existing,
      weight: Math.min(1, Math.max(0, partial.weight)),
      reason: partial.reason,
      category: partial.category ?? existing.category,
      updatedAt: now,
    });
    return {
      list: list.map((i) => (i.id === existing.id ? next : i)),
      id: existing.id,
    };
  }
  const created = InferredInterestSchema.parse({
    id: partial.id ?? id(),
    label: partial.label,
    category: partial.category,
    weight: partial.weight,
    reason: partial.reason,
    source: "feedback",
    createdAt: now,
  });
  return { list: [...list, created], id: created.id };
}

/**
 * Apply one feedback signal to preferences. Transparent and reversible.
 * Does not invent sensitive traits; refuses sensitive labels.
 */
export function applyFeedback(
  prefs: Preferences,
  ctx: FeedbackContext,
): FeedbackApplication {
  const now = ctx.nowIso ?? new Date().toISOString();
  const topicLabel =
    safeLabel(ctx.topics[0] ?? ctx.category ?? ctx.title.slice(0, 48)) ??
    safeLabel(ctx.title.slice(0, 48));
  const next: Preferences = {
    ...prefs,
    inferredInterests: [...prefs.inferredInterests],
    mutedTopics: [...prefs.mutedTopics],
    followedNarrativeIds: [...prefs.followedNarrativeIds],
    categories: prefs.categories.map((c) => ({ ...c })),
  };
  const touched: string[] = [];
  let explanation = "";
  let followNarrativeId: string | undefined;
  let unfollowNarrativeId: string | undefined;
  let mutedTopicAdded: string | undefined;

  switch (ctx.kind) {
    case "more_like_this":
    case "particularly_useful": {
      if (ctx.category) {
        const cat = next.categories.find((c) => c.category === ctx.category);
        if (cat) cat.weight = Math.min(1, cat.weight + 0.1);
        else next.categories.push({ category: ctx.category, weight: 0.55 });
      }
      if (topicLabel) {
        const up = upsertInferred(
          next.inferredInterests,
          {
            label: topicLabel,
            category: ctx.category,
            weight: ctx.kind === "particularly_useful" ? 0.65 : 0.5,
            reason:
              ctx.kind === "particularly_useful"
                ? `You marked “${ctx.title.slice(0, 60)}” as particularly useful.`
                : `You asked for more coverage like “${ctx.title.slice(0, 60)}”.`,
          },
          now,
        );
        next.inferredInterests = up.list;
        touched.push(up.id);
      }
      explanation =
        ctx.kind === "particularly_useful"
          ? "Recorded as useful — raised related interest weight (inspectable inferred interest)."
          : "Recorded “more like this” — raised related interest weight (inspectable).";
      break;
    }
    case "less_like_this":
    case "not_relevant": {
      if (ctx.category) {
        const cat = next.categories.find((c) => c.category === ctx.category);
        if (cat) cat.weight = Math.max(0, cat.weight - 0.15);
      }
      if (topicLabel) {
        const muted = topicLabel.toLowerCase();
        if (!next.mutedTopics.map((t) => t.toLowerCase()).includes(muted)) {
          next.mutedTopics.push(topicLabel);
          mutedTopicAdded = topicLabel;
        }
        next.inferredInterests = next.inferredInterests.filter(
          (i) => i.label.toLowerCase() !== muted,
        );
      }
      explanation =
        ctx.kind === "not_relevant"
          ? "Marked not relevant — topic muted (consequential global news still eligible)."
          : "Recorded “less like this” — reduced weight / muted topic (inspectable).";
      break;
    }
    case "already_knew": {
      explanation =
        "Noted as already known — helps Following treat restatements as non-material.";
      break;
    }
    case "follow_development": {
      if (ctx.narrativeId) {
        if (!next.followedNarrativeIds.includes(ctx.narrativeId)) {
          next.followedNarrativeIds.push(ctx.narrativeId);
        }
        followNarrativeId = ctx.narrativeId;
        explanation = "Following this development — narrative added to your Following list.";
      } else {
        explanation =
          "Follow requested — create or link a durable narrative id to complete follow.";
      }
      break;
    }
    case "unfollow": {
      if (ctx.narrativeId) {
        next.followedNarrativeIds = next.followedNarrativeIds.filter(
          (id) => id !== ctx.narrativeId,
        );
        unfollowNarrativeId = ctx.narrativeId;
        explanation = "Unfollowed — narrative removed from your Following list.";
      } else {
        explanation = "Unfollow requested — no narrative id provided.";
      }
      break;
    }
    default:
      explanation = "Feedback recorded.";
  }

  return {
    prefs: next,
    explanation,
    touchedInferredIds: touched,
    followNarrativeId,
    unfollowNarrativeId,
    mutedTopicAdded,
  };
}

/** Remove an inferred interest by id. */
export function removeInferredInterest(
  prefs: Preferences,
  inferredId: string,
): Preferences {
  return {
    ...prefs,
    inferredInterests: prefs.inferredInterests.filter((i) => i.id !== inferredId),
  };
}

/** Clear all inferred interests (explicit prefs untouched). */
export function clearInferredInterests(prefs: Preferences): Preferences {
  return { ...prefs, inferredInterests: [] };
}

/** Profile fields safe to send to an external model — empty unless user opted in. */
export function profileForExternalModel(prefs: Preferences): Record<string, unknown> | null {
  if (!prefs.privacy.sendProfileToExternalModels) return null;
  return {
    categories: prefs.categories,
    geographicRegions: prefs.geographicRegions,
    professionalInterests: prefs.professionalInterests,
    depth: prefs.depth,
    // Never include muted list details beyond count; never include inferred reasons verbatim off-box without consent — still gated by flag.
    inferredInterestLabels: prefs.inferredInterests.map((i) => i.label),
  };
}
