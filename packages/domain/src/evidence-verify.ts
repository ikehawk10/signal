import type { EpistemicClaim, EpistemicLabel } from "./schemas.js";
import { citationsAreGrounded } from "./security.js";

export type EvidenceSupport =
  | "supports"
  | "partial"
  | "irrelevant"
  | "contradicts"
  | "insufficient";

export interface ClaimVerification {
  claimId: string;
  claimText: string;
  label: EpistemicLabel;
  /** Citation URL is on the allowlist for this cluster. */
  citationUrlValid: boolean;
  /** Citation publisher/articleId associates to a provided source. */
  sourceAssociationOk: boolean;
  /** quoteSpan is a contiguous substring of provided source text when present. */
  verbatimSpanOk: boolean | "n/a";
  /** Deterministic lexical support vs provided corpus — not world truth. */
  semanticSupport: EvidenceSupport;
  notes: string[];
}

export interface StoryVerificationReport {
  claims: ClaimVerification[];
  materialUnsupported: string[];
  inventedQuoteSuspects: string[];
  /** Explicit: probabilistic/heuristic checks ≠ guarantee of truth. */
  caveat: string;
}

function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/[“”«»]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[…]/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokens(s: string): string[] {
  return normalize(s)
    .split(" ")
    .filter((t) => t.length > 3 || /^\d+$/.test(t));
}

function lexicalSupport(claim: string, corpus: string): EvidenceSupport {
  const ct = tokens(claim);
  if (!ct.length) return "insufficient";
  if (!corpus.trim()) return "insufficient";
  const hay = normalize(corpus);
  const hits = ct.filter((t) => hay.includes(t)).length;
  const ratio = hits / ct.length;
  // Crude contradiction: claim asserts "confirmed" while corpus says "no confirmed"
  if (
    /\bconfirmed\b/i.test(claim) &&
    /\b(no(?:t)?|never|have not|has not)\s+confirmed\b/i.test(corpus) &&
    !/\b(no(?:t)?|never|have not|has not)\s+confirmed\b/i.test(claim)
  ) {
    return "contradicts";
  }
  if (ratio >= 0.55) return "supports";
  if (ratio >= 0.3) return "partial";
  if (ratio >= 0.15) return "irrelevant";
  return "insufficient";
}

export function quoteSpanIsVerbatim(
  quoteSpan: string | undefined,
  corpus: string,
): boolean | "n/a" {
  if (!quoteSpan || !quoteSpan.trim()) return "n/a";
  const q = normalize(quoteSpan);
  if (q.length < 6) return false;
  return normalize(corpus).includes(q);
}

/**
 * Deterministic claim verification against provided sources only.
 * Does not assert open-world truth. Combine with human/model review offline.
 */
export function verifyClaimsAgainstSources(input: {
  claims: EpistemicClaim[];
  sources: Array<{
    articleId: string;
    url: string;
    publisher: string;
    title: string;
    snippet: string;
  }>;
}): StoryVerificationReport {
  const allowedUrls = input.sources.map((s) => s.url);
  const corpus = input.sources
    .map((s) => `${s.title} ${s.snippet}`)
    .join("\n");
  const byId = new Map(input.sources.map((s) => [s.articleId, s]));
  const byUrl = new Map(input.sources.map((s) => [s.url, s]));

  const claims: ClaimVerification[] = [];
  const materialUnsupported: string[] = [];
  const inventedQuoteSuspects: string[] = [];

  for (const claim of input.claims) {
    const urls = claim.citations.map((c) => c.url);
    const citationUrlValid = citationsAreGrounded(urls, allowedUrls);
    let sourceAssociationOk = true;
    for (const c of claim.citations) {
      const src = byId.get(c.articleId) ?? byUrl.get(c.url);
      if (!src) {
        sourceAssociationOk = false;
        break;
      }
      if (
        c.publisher &&
        src.publisher.toLowerCase() !== c.publisher.toLowerCase() &&
        !src.publisher.toLowerCase().includes(c.publisher.toLowerCase())
      ) {
        // Soft mismatch — still associated by URL/id
        sourceAssociationOk = sourceAssociationOk && Boolean(src);
      }
    }

    let verbatimSpanOk: boolean | "n/a" = "n/a";
    for (const c of claim.citations) {
      const src = byId.get(c.articleId) ?? byUrl.get(c.url);
      const localCorpus = src ? `${src.title} ${src.snippet}` : corpus;
      const span = quoteSpanIsVerbatim(c.quoteSpan, localCorpus);
      if (span === false) {
        verbatimSpanOk = false;
        if (c.quoteSpan) inventedQuoteSuspects.push(c.quoteSpan);
        break;
      }
      if (span === true) verbatimSpanOk = true;
    }

    const semanticSupport = lexicalSupport(claim.text, corpus);
    const notes: string[] = [];
    if (!citationUrlValid) notes.push("Citation URL not on allowlist.");
    if (verbatimSpanOk === false) {
      notes.push("quoteSpan not found verbatim in provided excerpts.");
    }
    if (
      (claim.label === "fact" || claim.label === "claim") &&
      (semanticSupport === "insufficient" || semanticSupport === "irrelevant")
    ) {
      notes.push("Material claim lacks lexical support in provided excerpts.");
      materialUnsupported.push(claim.text);
    }
    if (semanticSupport === "contradicts") {
      notes.push("Lexical contradiction signals vs provided excerpts.");
      materialUnsupported.push(claim.text);
    }

    claims.push({
      claimId: claim.id,
      claimText: claim.text,
      label: claim.label,
      citationUrlValid,
      sourceAssociationOk,
      verbatimSpanOk,
      semanticSupport,
      notes,
    });
  }

  return {
    claims,
    materialUnsupported: [...new Set(materialUnsupported)],
    inventedQuoteSuspects: [...new Set(inventedQuoteSuspects)],
    caveat:
      "Verification is relative to provided titles/snippets only. Support scores are heuristic and do not guarantee journalistic truth.",
  };
}

/** Extract candidate material sentences from analysis prose fields for spot checks. */
export function extractMaterialProseClaims(fields: string[]): string[] {
  const out: string[] = [];
  for (const field of fields) {
    const parts = field
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 40);
    out.push(...parts.slice(0, 3));
  }
  return out;
}
