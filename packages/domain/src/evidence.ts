import type {
  Citation,
  CoverageMode,
  EpistemicClaim,
  EvidenceIntegrity,
} from "./schemas.js";
import {
  citationsAreGrounded,
  filterGroundedCitations,
} from "./security.js";
import { CITATION_NOT_CORRECTNESS, UNTRUSTED_CONTENT_POLICY } from "./trust.js";
import { verifyClaimsAgainstSources } from "./evidence-verify.js";

export function validateClaimCitations(
  claims: EpistemicClaim[],
  allowedUrls: string[],
): EpistemicClaim[] {
  return claims.map((claim) => {
    const citations = filterGroundedCitations(claim.citations, allowedUrls);
    const supported = citations.length > 0;
    let label = claim.label;
    let uncertaintyNote = claim.uncertaintyNote;
    if ((label === "fact" || label === "claim") && !supported) {
      label = "unknown";
      uncertaintyNote = [
        uncertaintyNote,
        "Label downgraded: no grounded citation remained after validation.",
      ]
        .filter(Boolean)
        .join(" ");
    }
    return { ...claim, citations, supported, label, uncertaintyNote };
  });
}

export function detectContradictions(
  sources: Array<{ publisher: string; title: string; snippet: string }>,
): string[] {
  const notes: string[] = [];
  const negationPairs: Array<[RegExp, RegExp]> = [
    [/\bunchanged\b/i, /\bcut(s|ting)?\b/i],
    [/\bno confirmed\b/i, /\bconfirmed breach\b/i],
    [/\beasing\b/i, /\baccelerat/i],
  ];
  for (let i = 0; i < sources.length; i++) {
    for (let j = i + 1; j < sources.length; j++) {
      const a = `${sources[i]!.title} ${sources[i]!.snippet}`;
      const b = `${sources[j]!.title} ${sources[j]!.snippet}`;
      for (const [pos, neg] of negationPairs) {
        if ((pos.test(a) && neg.test(b)) || (neg.test(a) && pos.test(b))) {
          notes.push(
            `Possible tension between ${sources[i]!.publisher} and ${sources[j]!.publisher} (lexical contrast in snippets — verify in sources).`,
          );
        }
      }
    }
  }
  return notes;
}

export function independenceNotes(
  publishers: string[],
): string[] {
  const unique = [...new Set(publishers.map((p) => p.trim().toLowerCase()))];
  if (unique.length <= 1) {
    return [
      "Single publisher in cluster — corroboration unavailable; treat as one account.",
    ];
  }
  const wire = unique.filter((p) =>
    /reuters|associated press|\bap\b|afp|bloomberg/.test(p),
  );
  const notes = [
    `${unique.length} distinct publishers present — independence improves confidence but does not prove accuracy.`,
  ];
  if (wire.length && unique.length === wire.length) {
    notes.push(
      "Cluster is wire-service heavy; syndicate reprints may look like independent corroboration.",
    );
  }
  return notes;
}

export function buildEvidenceIntegrity(input: {
  claims: EpistemicClaim[];
  allowedUrls: string[];
  sources: Array<{
    publisher: string;
    title: string;
    snippet: string;
    articleId?: string;
    url?: string;
  }>;
  coverageMode?: CoverageMode;
}): EvidenceIntegrity {
  const claims = validateClaimCitations(input.claims, input.allowedUrls);
  const grounded = claims.filter((c) => c.supported).length;
  const unsupported = claims.length - grounded;
  const unverifiedPassages: string[] = [];
  for (const claim of claims) {
    if (!claim.supported && claim.label !== "interpretation") {
      unverifiedPassages.push(claim.text);
    }
  }
  const coverageMode = input.coverageMode ?? "excerpt";
  const verification = verifyClaimsAgainstSources({
    claims,
    sources: input.sources.map((s, i) => ({
      articleId: s.articleId ?? `src-${i}`,
      url: s.url ?? input.allowedUrls[i] ?? input.allowedUrls[0] ?? "",
      publisher: s.publisher,
      title: s.title,
      snippet: s.snippet,
    })),
  });
  const contradictionNotes = [
    ...detectContradictions(input.sources),
    ...verification.claims
      .filter((c) => c.semanticSupport === "contradicts")
      .map((c) => `Verification flag on “${c.claimText.slice(0, 80)}”: contradicts excerpts.`),
  ];
  for (const q of verification.inventedQuoteSuspects) {
    unverifiedPassages.push(`Possible non-verbatim quoteSpan: ${q}`);
  }
  for (const u of verification.materialUnsupported) {
    if (!unverifiedPassages.includes(u)) unverifiedPassages.push(u);
  }
  return {
    groundedClaimCount: grounded,
    unsupportedClaimCount: unsupported,
    contradictionNotes,
    independenceNotes: independenceNotes(input.sources.map((s) => s.publisher)),
    coverageMode,
    unverifiedPassages,
    trustNotes: [
      CITATION_NOT_CORRECTNESS,
      UNTRUSTED_CONTENT_POLICY,
      verification.caveat,
      coverageMode === "full"
        ? "Full-text coverage claimed only when the feed legally provided body text."
        : "Coverage is excerpt/headline-level; do not infer unread full-article details.",
    ],
  };
}

export function assertNoFabricatedCitations(
  citations: Citation[],
  allowedUrls: string[],
): boolean {
  return citationsAreGrounded(
    citations.map((c) => c.url),
    allowedUrls,
  );
}
