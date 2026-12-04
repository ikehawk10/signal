/**
 * Phase 5 — deterministic editorial synthesis helpers.
 * Produce coherent, source-grounded reader prose without inventing facts.
 * All fixtures used with these helpers must be labeled synthetic when not live.
 */

import type { EvidencePacket } from "./phase4/evidence-packet.js";
import type { StoryAnalysis } from "./schemas.js";

const HTML_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
};

const CLICKBAIT_RE =
  /\b(you won't believe|shocking|gone wrong|what happened next|this one trick|unbelievable)\b/i;

const EMPTY_CURIOSITY_RE =
  /^(curiosity|interesting|overlooked|see more|read more|learn more)\.?$/i;

/** Decode common HTML entities without pulling in a browser DOM. */
export function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&#(\d+);/g, (_, n) => {
      const code = Number(n);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => {
      const code = Number.parseInt(h, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : "";
    })
    .replace(/&([a-z]+);/gi, (full, name: string) => {
      const mapped = HTML_ENTITIES[name.toLowerCase()];
      return mapped ?? full;
    });
}

/** Strip raw Markdown tables and HTML-ish remnants from reader-facing text. */
export function stripRawMarkupArtifacts(text: string): string {
  let out = text.replace(/\r\n/g, "\n");
  // Drop markdown table blocks (header + separator + rows).
  out = out.replace(
    /(?:^|\n)\s*\|.+\|\s*\n\s*\|?\s*[-:| ]+\|?\s*\n(?:\s*\|.+\|\s*\n?)*/g,
    "\n",
  );
  // Any remaining table-like pipe rows.
  out = out.replace(/^\s*\|.*\|\s*$/gm, "");
  out = out.replace(/(?:^|\s)\|[^|\n]+\|/g, " ");
  out = out.replace(/<\/?(?:nav|script|style|table|tr|td|th|thead|tbody)[^>]*>/gi, " ");
  out = out.replace(/<[^>]+>/g, " ");
  return out;
}

/** Remove duplicated consecutive paragraphs / near-duplicate sentences. */
export function dedupeNarrativeParagraphs(text: string): string {
  const parts = text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const part of parts) {
    const key = normalizeForDedupe(part);
    if (key.length < 12) {
      out.push(part);
      continue;
    }
    if (seen.has(key)) continue;
    // Soft near-dup: first 48 normalized chars.
    const prefix = key.slice(0, 48);
    if ([...seen].some((s) => s.startsWith(prefix) || prefix.startsWith(s.slice(0, 48)))) {
      continue;
    }
    seen.add(key);
    out.push(part);
  }
  return out.join(" ").replace(/\s+/g, " ").trim();
}

function normalizeForDedupe(s: string): string {
  return s
    .toLowerCase()
    .replace(/[“”«»]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[…]/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Drop publisher-prefixed excerpt lead-ins ("Reuters: …"). */
export function stripPublisherPrefix(line: string): string {
  const idx = line.indexOf(": ");
  if (idx > 0 && idx < 48) {
    const prefix = line.slice(0, idx);
    // Keep time-like or URL-ish prefixes; strip when it looks like a publisher label.
    if (!/https?|^\d/.test(prefix) && /^[\w .&'-]+$/.test(prefix)) {
      return line.slice(idx + 2).trim();
    }
  }
  return line.trim();
}

/** Repair truncated RSS endings without inventing a closing clause. */
export function repairTruncatedSentence(text: string): string {
  let t = text.trim();
  t = t.replace(/…+\s*$/g, "").replace(/\.{3,}\s*$/g, "").trim();
  // Mid-word cut: drop the incomplete final token when no terminal punctuation.
  if (t && !/[.!?]"?$/.test(t)) {
    const parts = t.split(/\s+/);
    const last = parts[parts.length - 1] ?? "";
    if (parts.length > 3 && last.length > 0 && !/[.!?]$/.test(last) && last.length < 4) {
      parts.pop();
      t = parts.join(" ").trim();
    }
    if (t && !/[.!?]"?$/.test(t)) {
      // Prefer ending at last complete sentence if present.
      const m = t.match(/^(.+[.!?])(?:\s+\S+)*$/);
      if (m && m[1] && m[1].length >= Math.floor(t.length * 0.45)) {
        t = m[1].trim();
      }
    }
  }
  return t;
}

/**
 * Full reader-facing cleanup: entities, markup, publisher prefixes,
 * truncation, and duplicated paragraphs.
 */
export function sanitizeReaderProse(text: string, maxLen = 720): string {
  let clean = decodeHtmlEntities(text);
  clean = stripRawMarkupArtifacts(clean);
  // Split on newlines and sentence boundaries so duplicated RSS dumps collapse.
  const chunks = clean
    .split(/\n+|(?<=[.!?])\s+/)
    .map((s) => stripPublisherPrefix(s.trim()))
    .filter(Boolean);
  clean = chunks.join(" ");
  clean = repairTruncatedSentence(clean);
  clean = dedupeNarrativeParagraphs(clean);
  // Second pass: collapse exact repeated phrases even without punctuation.
  clean = collapseRepeatedPhrases(clean);
  clean = clean.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  const sliced = clean.slice(0, maxLen);
  const end = Math.max(
    sliced.lastIndexOf(". "),
    sliced.lastIndexOf("? "),
    sliced.lastIndexOf("! "),
  );
  if (end >= Math.floor(maxLen * 0.4)) return sliced.slice(0, end + 1).trim();
  const word = sliced.lastIndexOf(" ");
  return (word > 0 ? sliced.slice(0, word) : sliced).trim();
}

/** Collapse an exact repeated half when prose was concatenated without punctuation. */
function collapseRepeatedPhrases(text: string): string {
  const norm = text.trim();
  if (norm.length < 40) return norm;
  const mid = Math.floor(norm.length / 2);
  for (let delta = 0; delta < 24; delta += 1) {
    for (const cut of [mid - delta, mid + delta]) {
      if (cut < 16 || cut > norm.length - 16) continue;
      const a = normalizeForDedupe(norm.slice(0, cut));
      const b = normalizeForDedupe(norm.slice(cut));
      if (a.length >= 20 && a === b) return norm.slice(0, cut).trim();
      if (a.length >= 24 && (b.startsWith(a) || a.startsWith(b))) {
        return norm.slice(0, cut).trim();
      }
    }
  }
  // Token-window dedupe: drop a trailing span that repeats an earlier span.
  const tokens = norm.split(/\s+/);
  if (tokens.length >= 12) {
    const half = Math.floor(tokens.length / 2);
    const left = tokens.slice(0, half).join(" ");
    const right = tokens.slice(half).join(" ");
    if (normalizeForDedupe(left) === normalizeForDedupe(right)) {
      return left.trim();
    }
  }
  return norm;
}

export function isUnsupportedCuriosityPrompt(text: string | undefined): boolean {
  if (!text?.trim()) return true;
  return EMPTY_CURIOSITY_RE.test(text.trim()) || text.trim().length < 24;
}

export function isEmptyDiscoverySection(text: string | undefined): boolean {
  return !text?.trim() || text.trim().length < 12;
}

/**
 * Derive an original Signal headline that names the central development.
 * Prefers primary/supporting packet substance over publisher clickbait titles.
 */
export function deriveEditorialHeadline(input: {
  clusterTitle: string;
  packet?: EvidencePacket | null;
  whatHappened?: string;
  sources?: Array<{ title: string; publisher?: string }>;
}): { headline: string; warnings: string[]; misleading: boolean } {
  const warnings: string[] = [];
  const cluster = sanitizeReaderProse(input.clusterTitle, 140);
  const primaryDoc = input.packet?.documents.find((d) => d.sourceClass === "primary");
  const support = input.packet?.supportingEvidence[0];
  const excerpt = input.packet?.excerpts.find(
    (e) => e.sourceDocumentId === primaryDoc?.id,
  );

  let candidate =
    (primaryDoc?.title && sanitizeReaderProse(primaryDoc.title, 140)) ||
    (excerpt?.text && headlineFromSentence(sanitizeReaderProse(excerpt.text, 180))) ||
    (support && headlineFromSentence(sanitizeReaderProse(stripPublisherPrefix(support), 180))) ||
    (input.whatHappened && headlineFromSentence(sanitizeReaderProse(input.whatHappened, 180))) ||
    cluster;

  const misleading =
    CLICKBAIT_RE.test(cluster) ||
    (Boolean(input.whatHappened) &&
      titlesContradictBody(cluster, input.whatHappened!));

  if (misleading) {
    warnings.push("MISLEADING_HEADLINE: cluster title conflicted with body/packet — Signal headline rewritten.");
    if (input.whatHappened) {
      candidate = headlineFromSentence(sanitizeReaderProse(input.whatHappened, 180));
    } else if (support) {
      candidate = headlineFromSentence(
        sanitizeReaderProse(stripPublisherPrefix(support), 180),
      );
    }
  } else if (candidate === cluster && primaryDoc?.title) {
    // Prefer non-wire primary titles when they name the development more clearly.
    candidate = sanitizeReaderProse(primaryDoc.title, 140);
    warnings.push("EDITORIAL_HEADLINE:preferred_primary_document_title");
  } else if (candidate !== cluster) {
    warnings.push("EDITORIAL_HEADLINE:derived_from_packet");
  }

  return {
    headline: finalizeHeadline(candidate || cluster),
    warnings,
    misleading,
  };
}

function titlesContradictBody(title: string, body: string): boolean {
  const titleTokens = new Set(
    normalizeForDedupe(title)
      .split(" ")
      .filter((t) => t.length > 3),
  );
  const bodyNorm = normalizeForDedupe(body);
  if (titleTokens.size < 3) return false;
  let hits = 0;
  for (const t of titleTokens) if (bodyNorm.includes(t)) hits += 1;
  return hits / titleTokens.size < 0.25;
}

function headlineFromSentence(sentence: string): string {
  const first = sentence.split(/(?<=[.!?])\s+/)[0] ?? sentence;
  return finalizeHeadline(first);
}

function finalizeHeadline(text: string): string {
  let h = sanitizeReaderProse(text, 120);
  h = h.replace(/\.$/, "");
  // Avoid publisher-prefixed headlines.
  h = stripPublisherPrefix(h);
  if (h.length > 110) {
    const cut = h.slice(0, 110);
    const word = cut.lastIndexOf(" ");
    h = (word > 40 ? cut.slice(0, word) : cut).trim();
  }
  return h || "Developing story";
}

export type BriefingSynthesis = {
  whatHappened: string;
  whyItMatters: string;
  implications: string;
  headline?: string;
  warnings: string[];
};

/**
 * Coherent briefing synthesis from a researched packet.
 * Replaces append-only "Context:/Disagreement:/Watch:" bolting when packet
 * substance can ground a clearer narrative.
 */
export function synthesizeBriefingFromPacket(
  analysis: StoryAnalysis,
  packet: EvidencePacket,
): BriefingSynthesis {
  const warnings: string[] = [];
  const whatBase = sanitizeReaderProse(analysis.whatHappened, 560);
  const whyBase = sanitizeReaderProse(analysis.whyItMatters, 420);
  const implBase = sanitizeReaderProse(analysis.implications, 420);

  const primaryExcerpt = packet.excerpts.find((e) => {
    const doc = packet.documents.find((d) => d.id === e.sourceDocumentId);
    return doc?.sourceClass === "primary";
  });
  const supportLine = packet.supportingEvidence[0]
    ? sanitizeReaderProse(stripPublisherPrefix(packet.supportingEvidence[0]), 320)
    : "";
  const contextLine = packet.historicalContext[0]
    ? sanitizeReaderProse(stripPublisherPrefix(packet.historicalContext[0]), 280)
    : "";
  const conflictLine = packet.conflictingEvidence[0]
    ? sanitizeReaderProse(stripPublisherPrefix(packet.conflictingEvidence[0]), 280)
    : "";
  const watchLine = packet.unresolvedQuestions.find(
    (q) => !/coverage completeness is not factual verification/i.test(q),
  );

  // whatHappened: prefer researched primary substance when RSS prose is thin
  // or overlaps poorly with packet evidence (RSS paraphrase of the headline).
  let what = whatBase;
  const researchedWhat = primaryExcerpt
    ? sanitizeReaderProse(primaryExcerpt.text, 520)
    : supportLine;
  if (researchedWhat) {
    const overlap = tokenOverlap(whatBase, researchedWhat);
    if (whatBase.length < 100 || overlap < 0.4) {
      // Merge: lead with researched facts; keep unique RSS detail if any.
      what =
        overlap < 0.25 || whatBase.length < 80
          ? researchedWhat
          : sanitizeReaderProse(`${researchedWhat} ${whatBase}`, 560);
      warnings.push("BRIEFING_SYNTH:what_happened_from_packet");
    }
  }

  // whyItMatters: weave mechanism + historical context into one paragraph.
  const whyParts: string[] = [];
  if (whyBase && !isGenericFiller(whyBase)) whyParts.push(whyBase);
  if (contextLine && !alreadyReflects(whyParts.join(" "), contextLine)) {
    whyParts.push(contextLine);
    warnings.push("BRIEFING_SYNTH:historical_context");
  } else if (
    supportLine &&
    !contextLine &&
    !alreadyReflects(whyParts.join(" "), supportLine)
  ) {
    whyParts.push(supportLine);
    warnings.push("BRIEFING_SYNTH:supporting_evidence");
  }
  let why = sanitizeReaderProse(whyParts.join(" "), 720);
  if (!why) why = whyBase || supportLine || what;

  // implications: disagreement + watch next as coherent close, not labeled dump.
  const implParts: string[] = [];
  if (implBase && !isGenericFiller(implBase)) implParts.push(implBase);
  if (conflictLine && !alreadyReflects(implParts.join(" "), conflictLine)) {
    implParts.push(conflictLine);
    warnings.push("BRIEFING_SYNTH:disagreement");
  }
  if (watchLine && !alreadyReflects(implParts.join(" "), watchLine)) {
    const watchClean = sanitizeReaderProse(watchLine, 200);
    implParts.push(
      /[?]$/.test(watchClean)
        ? `Watch next: ${watchClean}`
        : `Watch next: ${watchClean}${watchClean.endsWith(".") ? "" : "."}`,
    );
    warnings.push("BRIEFING_SYNTH:watch_next");
  }
  let implications = sanitizeReaderProse(implParts.join(" "), 720);
  if (!implications) implications = implBase || "Monitor corroboration in subsequent editions.";

  const headlineSeed =
    analysis.headline?.trim() ||
    analysis.events?.[0]?.replace(/^[^:]+:\s*/, "").slice(0, 140) ||
    what.slice(0, 120);
  const headlineResult = deriveEditorialHeadline({
    clusterTitle: headlineSeed,
    packet,
    whatHappened: what,
  });
  warnings.push(...headlineResult.warnings);

  return {
    whatHappened: what,
    whyItMatters: why,
    implications,
    headline: headlineResult.headline,
    warnings,
  };
}

function alreadyReflects(haystack: string, needle: string): boolean {
  const h = normalizeForDedupe(haystack);
  const n = normalizeForDedupe(needle);
  if (n.length < 24) return h.includes(n);
  return h.includes(n.slice(0, Math.min(48, n.length)));
}

function tokenOverlap(a: string, b: string): number {
  const ta = new Set(normalizeForDedupe(a).split(" ").filter((t) => t.length > 3));
  const tb = new Set(normalizeForDedupe(b).split(" ").filter((t) => t.length > 3));
  if (!ta.size || !tb.size) return 0;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter += 1;
  return inter / Math.min(ta.size, tb.size);
}

function isGenericFiller(text: string): boolean {
  return /\b(highlights growing concerns|remains to be seen|in today's world|raises questions|sparked debate|a developing story)\b/i.test(
    text,
  );
}

/** Research query budget by editorial experience tier. */
export type ResearchTier = "briefing_lead" | "briefing" | "horizon" | "discovery" | "other";

export function researchQueriesForTier(
  tier: ResearchTier,
  queriesPerStoryCap: number,
): number {
  const desired =
    tier === "briefing_lead"
      ? 8
      : tier === "briefing"
        ? 6
        : tier === "horizon"
          ? 5
          : tier === "discovery"
            ? 3
            : 2;
  return Math.max(1, Math.min(desired, queriesPerStoryCap));
}

export function researchTierForCluster(
  clusterId: string,
  targets: {
    briefing: string[];
    horizon: string[];
    discovery: string[];
  },
): ResearchTier {
  const briefingIdx = targets.briefing.indexOf(clusterId);
  if (briefingIdx === 0) return "briefing_lead";
  if (briefingIdx > 0) return "briefing";
  if (targets.horizon.includes(clusterId)) return "horizon";
  if (targets.discovery.includes(clusterId)) return "discovery";
  return "other";
}

/**
 * Flag misleading headlines when title claims are absent from body/excerpt.
 * Used by Phase 4 regression harness + Phase 5 evals.
 */
export function flagMisleadingHeadline(input: {
  headline: string;
  body: string;
  packetExcerpt?: string;
}): { flagged: boolean; reason: string } {
  if (CLICKBAIT_RE.test(input.headline)) {
    return { flagged: true, reason: "Clickbait lexicon in headline." };
  }
  const corpus = `${input.body} ${input.packetExcerpt ?? ""}`;
  if (titlesContradictBody(input.headline, corpus)) {
    return {
      flagged: true,
      reason: "Headline tokens poorly grounded in body/excerpt.",
    };
  }
  return { flagged: false, reason: "Headline aligned with body." };
}
