import type { ArticleCompleteness, CoverageMode } from "@signal/domain";

const TRUNCATION_MARKERS = [
  /\bcontinue reading\b/i,
  /\bread more\b/i,
  /\bsubscribe to (read|continue)\b/i,
  /\.\.\.\s*$/,
  /…\s*$/,
  /\[\s*\.\.\.\s*\]/,
];

const LOW_INFO_TITLES = [
  /^(breaking|update|live|watch|photos?):?\s*$/i,
  /^untitled$/i,
];

export interface QualityInput {
  title: string;
  snippet: string;
  publishedAt?: string;
  coverageMode?: CoverageMode;
  /** Max age in hours before marking stale (default 168 = 7d). */
  staleAfterHours?: number;
}

export interface QualityAssessment {
  completeness: ArticleCompleteness;
  qualityScore: number;
  rejected: boolean;
  rejectReason?: string;
  /** True coverage for downstream — never upgrade truncated excerpt to full. */
  coverageMode: CoverageMode;
}

function freshnessHours(publishedAt?: string): number | undefined {
  if (!publishedAt) return undefined;
  const t = new Date(publishedAt).getTime();
  if (Number.isNaN(t)) return undefined;
  return Math.max(0, (Date.now() - t) / 3_600_000);
}

/**
 * Assess whether an article has enough content for useful analysis.
 * Distinguishes headline vs excerpt vs (rare) full; never invents body text.
 */
export function assessArticleQuality(input: QualityInput): QualityAssessment {
  const notes: string[] = [];
  const title = input.title.trim();
  const snippet = input.snippet.trim();
  const titleChars = title.length;
  const bodyChars = snippet.length;
  const hours = freshnessHours(input.publishedAt);
  const staleAfter = input.staleAfterHours ?? 168;
  const stale = hours != null && hours > staleAfter;
  if (stale) notes.push(`Stale: published ~${Math.round(hours!)}h ago (>${staleAfter}h).`);

  let malformed = false;
  if (!title || LOW_INFO_TITLES.some((re) => re.test(title))) {
    malformed = true;
    notes.push("Title missing or non-informative.");
  }
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(`${title}${snippet}`)) {
    malformed = true;
    notes.push("Control characters detected in title/snippet.");
  }

  const truncationSuspected = TRUNCATION_MARKERS.some((re) => re.test(snippet));
  if (truncationSuspected) {
    notes.push(
      "Truncation markers detected — treat as excerpt, never as complete explanation.",
    );
  }

  let level: ArticleCompleteness["level"];
  let coverageMode: CoverageMode;
  if (bodyChars === 0) {
    level = titleChars >= 12 ? "headline" : "insufficient";
    coverageMode = "headline";
    notes.push("Headline-only — no RSS excerpt body.");
  } else if (bodyChars < 40) {
    level = "insufficient";
    coverageMode = "headline";
    notes.push("Snippet too short for useful analysis.");
  } else if (bodyChars < 1200 || truncationSuspected || input.coverageMode !== "full") {
    // Signal never fetches paywalled full text; RSS bodies stay excerpt.
    level = "excerpt";
    coverageMode = "excerpt";
    notes.push(
      "RSS/excerpt coverage only — do not present as completed AI reading of full article.",
    );
  } else {
    level = "full";
    coverageMode = "full";
    notes.push("Feed provided a long body field; still subject to license notes.");
  }

  if (stale && level !== "insufficient") {
    notes.push("Stale item eligible for downgrade in ranking.");
  }

  const usefulForAnalysis =
    !malformed &&
    level !== "insufficient" &&
    titleChars >= 12 &&
    (bodyChars >= 40 || (level === "headline" && titleChars >= 40));

  let qualityScore = 0.2;
  if (usefulForAnalysis) qualityScore = 0.55;
  if (level === "excerpt" && bodyChars >= 120) qualityScore = 0.72;
  if (level === "full") qualityScore = 0.85;
  if (stale) qualityScore *= 0.7;
  if (truncationSuspected) qualityScore *= 0.9;
  if (malformed) qualityScore = Math.min(qualityScore, 0.25);
  qualityScore = Math.max(0, Math.min(1, qualityScore));

  let rejected = false;
  let rejectReason: string | undefined;
  if (malformed || level === "insufficient" || !usefulForAnalysis) {
    rejected = true;
    rejectReason = notes[0] ?? "Insufficient information for analysis.";
  }

  return {
    completeness: {
      level: rejected ? "insufficient" : level,
      titleChars,
      bodyChars,
      usefulForAnalysis: usefulForAnalysis && !rejected,
      stale,
      malformed,
      truncationSuspected,
      notes,
    },
    qualityScore,
    rejected,
    rejectReason,
    coverageMode: rejected ? "headline" : coverageMode,
  };
}
