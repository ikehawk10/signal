import type { EpistemicClaim } from "@signal/domain";
import { sanitizeUntrustedText } from "@signal/domain";

export interface ProseSource {
  url: string;
  title: string;
  snippet: string;
}

/**
 * Build reader-facing prose without leaking RSS truncation artifacts (… / mid-sentence cuts).
 * Uses domain sanitization for injection scrub, then trims at a sentence or word boundary
 * without appending an ellipsis that looks like editorial voice.
 */
export function cleanNarrativeProse(
  text: string,
  maxLen: number,
  allowedUrls: string[] = [],
): string {
  const buffer = Math.max(maxLen + 120, maxLen);
  let clean = sanitizeUntrustedText(text, buffer, allowedUrls).trim();
  // Strip raw Markdown tables / HTML entities that sometimes leak from research excerpts.
  clean = clean
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ");
  clean = clean.replace(/(?:^|\n)\s*\|.+\|\s*\n\s*\|?\s*[-:| ]+\|?\s*\n(?:\s*\|.+\|\s*\n?)*/g, " ");
  clean = clean.replace(/^\s*\|.+\|\s*$/gm, " ");
  clean = clean.replace(/…+/g, " ").replace(/\.{3,}/g, " ").replace(/\s+/g, " ").trim();
  if (!clean) return "";
  if (clean.length <= maxLen) return clean;

  const sliced = clean.slice(0, maxLen);
  const sentenceEnd = Math.max(
    sliced.lastIndexOf(". "),
    sliced.lastIndexOf("? "),
    sliced.lastIndexOf("! "),
    sliced.endsWith(".") || sliced.endsWith("?") || sliced.endsWith("!")
      ? sliced.length - 1
      : -1,
  );
  if (sentenceEnd >= Math.floor(maxLen * 0.35)) {
    const end = sliced[sentenceEnd] === " " ? sentenceEnd : sentenceEnd + 1;
    return sliced.slice(0, end).trim();
  }
  const wordEnd = sliced.lastIndexOf(" ");
  return (wordEnd >= Math.floor(maxLen * 0.5) ? sliced.slice(0, wordEnd) : sliced).trim();
}

/** Prefer complete sentences from title + snippet; never dump truncated RSS as the summary. */
export function summarizeFromSources(
  title: string,
  snippet: string,
  maxLen: number,
  allowedUrls: string[] = [],
): string {
  const titleClean = cleanNarrativeProse(title, Math.min(180, maxLen), allowedUrls);
  const snippetClean = cleanNarrativeProse(snippet, Math.max(80, maxLen - titleClean.length - 2), allowedUrls);
  if (!snippetClean) return titleClean || "Source headline only; no usable excerpt.";
  if (!titleClean) return snippetClean;
  // Avoid "Title. Title continued…" duplication when snippet restates the headline.
  const normTitle = normalizeMatchText(titleClean);
  const normSnippet = normalizeMatchText(snippetClean);
  if (normSnippet.startsWith(normTitle) || normTitle.includes(normSnippet)) {
    return cleanNarrativeProse(snippetClean, maxLen, allowedUrls);
  }
  return cleanNarrativeProse(`${titleClean}. ${snippetClean}`, maxLen, allowedUrls);
}

export function normalizeMatchText(s: string): string {
  return s
    .toLowerCase()
    .replace(/[“”«»]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[…]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** True when quoteSpan is a contiguous substring of the provided corpus (semantic grounding). */
export function quoteSpanInCorpus(quoteSpan: string, corpus: string): boolean {
  const q = normalizeMatchText(quoteSpan);
  if (q.length < 6) return false;
  return normalizeMatchText(corpus).includes(q);
}

/**
 * URL allowlisting alone is not evidence. Drop quoteSpans that are not found in
 * the cited source's title/snippet (or any provided source if URL missing from map).
 * Does not invent replacement quotes.
 */
export function stripUngroundedQuoteSpans(
  claims: EpistemicClaim[],
  sources: ProseSource[],
): { claims: EpistemicClaim[]; removedQuoteSpans: number } {
  const byUrl = new Map(sources.map((s) => [s.url.trim(), s]));
  const allCorpus = sources.map((s) => `${s.title}\n${s.snippet}`).join("\n");
  let removedQuoteSpans = 0;

  const next = claims.map((claim) => {
    const citations = claim.citations.map((cit) => {
      if (!cit.quoteSpan?.trim()) return cit;
      const src = byUrl.get(cit.url.trim());
      const corpus = src ? `${src.title}\n${src.snippet}` : allCorpus;
      if (quoteSpanInCorpus(cit.quoteSpan, corpus)) return cit;
      removedQuoteSpans += 1;
      const { quoteSpan: _drop, ...rest } = cit;
      return rest;
    });
    return { ...claim, citations };
  });

  return { claims: next, removedQuoteSpans };
}

/** Pull a short concrete subject phrase from a headline for implications copy. */
export function focalPhraseFromTitle(title: string, maxLen = 72): string {
  const cleaned = cleanNarrativeProse(title, maxLen, []);
  if (!cleaned) return "the reported development";
  return cleaned.replace(/\.$/, "");
}

const STOP = new Set([
  "the",
  "a",
  "an",
  "and",
  "or",
  "of",
  "to",
  "in",
  "on",
  "for",
  "as",
  "is",
  "are",
  "was",
  "were",
  "be",
  "by",
  "with",
  "that",
  "this",
  "from",
  "at",
  "it",
  "its",
]);

function contentTokens(text: string): string[] {
  return normalizeMatchText(text)
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 2 && !STOP.has(t));
}

/**
 * Light narrative↔source overlap check (not full NLI).
 * Low overlap → warn; does not invent replacement prose.
 */
export function assessNarrativeGrounding(
  narrative: string,
  sources: ProseSource[],
): { overlapRatio: number; thin: boolean; detail: string } {
  const narrTokens = [...new Set(contentTokens(narrative))];
  if (narrTokens.length < 4) {
    return {
      overlapRatio: 1,
      thin: false,
      detail: "Narrative too short to score overlap.",
    };
  }
  const corpus = new Set(
    contentTokens(sources.map((s) => `${s.title} ${s.snippet}`).join(" ")),
  );
  if (corpus.size < 4) {
    return {
      overlapRatio: 0,
      thin: true,
      detail: "Source corpus too thin for confident narrative grounding.",
    };
  }
  const hit = narrTokens.filter((t) => corpus.has(t)).length;
  const overlapRatio = hit / narrTokens.length;
  const thin = overlapRatio < 0.28;
  return {
    overlapRatio,
    thin,
    detail: thin
      ? `Narrative overlap with sources is low (${(overlapRatio * 100).toFixed(0)}%) — treat unsupported specifics as unverified.`
      : `Narrative overlap with sources ≈ ${(overlapRatio * 100).toFixed(0)}%.`,
  };
}

const GENERIC_FILLER =
  /\b(highlights growing concerns|remains to be seen|in today's world|raises questions|sparked debate|a developing story)\b/i;

export function detectGenericFiller(text: string): boolean {
  return GENERIC_FILLER.test(text);
}
