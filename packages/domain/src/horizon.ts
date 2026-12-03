import type { Preferences, StoryAnalysis } from "./schemas.js";
import { selectBriefing, type RankableStory } from "./personalization.js";

export type HorizonFitStory = RankableStory & {
  freshnessHours?: number;
  sourceCount?: number;
};

export type HorizonSelection = HorizonFitStory & {
  relevance: number;
  horizonScore: number;
  reasons: string[];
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
  revisitNote?: string | null;
};

export type ForecastRevisitDecision = ForecastRecord & {
  revisitedAt?: string;
  matchedEvidence?: string;
};

export type ProjectedHorizonNotes = NonNullable<StoryAnalysis["horizonNotes"]>;

const STRUCTURAL_RE =
  /\b(trend|structural|long[- ]?term|outlook|trajectory|shift|realign|multipolar|supply.?chain|regulation|climate|demograph|institutional|forecast|predict|scenario|monitor|watch(?:point)?|years?|decade|secular)\b/i;

const BREAKING_RE =
  /\b(breaking|just in|minutes ago|live updates?|developing now|this morning|overnight)\b/i;

const CONFIRM_RE =
  /\b(confirm(?:ed|s)?|materializ(?:e|ed)|came to pass|as (?:predicted|forecast)|held|stabiliz(?:e|ed))\b/i;

const FALSIFY_RE =
  /\b(falsif(?:y|ied)|contradict(?:ed|s)?|did not (?:happen|materialize)|failed to|reversed|collapsed|unexpectedly)\b/i;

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

/**
 * Score how well a story belongs on Horizon vs Briefing.
 * Prefers structural / forecast / monitoring language and durable consequence;
 * de-emphasizes pure breaking urgency and “today’s headline” fit.
 */
export function scoreHorizonFit(story: HorizonFitStory): {
  score: number;
  reasons: string[];
} {
  const hay = `${story.title} ${story.summary ?? ""} ${story.topics.join(" ")}`;
  const reasons: string[] = [];
  let score = 0.35 * clamp01(story.globalImportance);

  if (STRUCTURAL_RE.test(hay)) {
    score += 0.28;
    reasons.push("Structural / longer-view language in title or topics.");
  }
  if (story.previouslyReported || story.materialUpdate) {
    score += 0.12;
    reasons.push("Continuity with a followed or previously reported narrative.");
  }
  if ((story.sourceCount ?? 1) >= 2) {
    score += 0.08;
    reasons.push("Multi-source cluster — better for scenario competition.");
  }
  if (story.freshnessHours != null && story.freshnessHours < 6) {
    score -= 0.12;
    reasons.push("Very fresh item — Briefing urgency outweighs Horizon fit.");
  }
  if (BREAKING_RE.test(hay)) {
    score -= 0.18;
    reasons.push("Breaking/live framing belongs in Briefing, not Horizon.");
  }
  // Soft preference for mid/high importance without requiring briefing lead status.
  if (story.globalImportance >= 0.55 && story.globalImportance < 0.9) {
    score += 0.06;
  }

  return { score: clamp01(score), reasons };
}

/**
 * Select Horizon stories that are complementary to Briefing — not a recycled
 * importance top-N. Caps briefing overlap so the surfaces stay distinct.
 */
export function selectHorizon(
  stories: HorizonFitStory[],
  prefs: Preferences,
  opts?: {
    count?: number;
    briefingIds?: Iterable<string>;
    maxBriefingOverlap?: number;
  },
): HorizonSelection[] {
  const count = opts?.count ?? Math.max(4, Math.min(8, prefs.briefingLength + 1));
  const maxOverlap = opts?.maxBriefingOverlap ?? 1;
  const briefingIds = new Set(
    opts?.briefingIds ?? selectBriefing(stories, prefs).map((s) => s.id),
  );

  const ranked = stories
    .map((s) => {
      const { score, reasons } = scoreHorizonFit(s);
      const briefingPenalty = briefingIds.has(s.id) ? 0.22 : 0;
      return {
        ...s,
        relevance: score,
        horizonScore: clamp01(score - briefingPenalty),
        reasons: briefingIds.has(s.id)
          ? [...reasons, "Also in Briefing — only kept if Horizon-unique signal."]
          : reasons,
      };
    })
    .sort((a, b) => b.horizonScore - a.horizonScore);

  const selected: HorizonSelection[] = [];
  let overlap = 0;
  for (const story of ranked) {
    if (selected.length >= count) break;
    const inBriefing = briefingIds.has(story.id);
    if (inBriefing && overlap >= maxOverlap) continue;
    if (inBriefing) overlap += 1;
    selected.push(story);
  }

  // If corpus is tiny, still return best Horizon fits even if overlap soft-fails.
  if (!selected.length && ranked.length) {
    return ranked.slice(0, Math.min(count, ranked.length));
  }
  return selected;
}

function takeLines(lines: string[] | undefined, n: number): string[] {
  return (lines ?? []).map((l) => l.trim()).filter(Boolean).slice(0, n);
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
            ...notes.aiAnalysis.filter((l) => STRUCTURAL_RE.test(l)),
            analysis.implications,
          ],
          3,
        );

  const structuralChanges =
    notes.structuralChanges?.length
      ? notes.structuralChanges
      : takeLines(
          [analysis.whyItMatters, analysis.implications].filter((l) =>
            STRUCTURAL_RE.test(l),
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

  const forecasts = (notes.forecasts ?? []).map((f) => {
    const inferred = notes.expertPredictions.some(
      (p) => textOverlap(p, f.text) >= 0.34,
    )
      ? ("expert" as const)
      : ("signal_analysis" as const);
    // Zod default is "unattributed" — treat that as unset so we can infer.
    const attribution =
      f.attribution && f.attribution !== "unattributed"
        ? f.attribution
        : inferred;
    return { ...f, attribution };
  });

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
    forecasts,
  };
}

/**
 * Revisit open forecasts against new evidence / new forecast lines.
 * Attribution stays conservative: we never invent confirmation without overlap.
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

    let best = { score: 0, line: "" as string, kind: "none" as "none" | "confirm" | "falsify" | "echo" };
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
          "No matching evidence in the new edition; forecast detached/expired.",
      };
    }
    return { ...f };
  });
}

/** True when Horizon and Briefing share more than `max` story ids. */
export function briefingHorizonOverlapCount(
  briefingIds: Iterable<string>,
  horizonIds: Iterable<string>,
): number {
  const b = new Set(briefingIds);
  let n = 0;
  for (const id of horizonIds) if (b.has(id)) n += 1;
  return n;
}
