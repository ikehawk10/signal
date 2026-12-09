/**
 * V3 draft verification helpers.
 * Lexical overlap is diagnostic only — never an acceptance criterion.
 * Truth requires semantic assessment against cited dossier evidence.
 */
import type {
  LabV3EvidenceDossier,
  LabV3StoryDraft,
} from "@signal/domain";
import type {
  SemanticClaimAssessor,
  SemanticClaimAssessment,
} from "../briefing-lab-v2/semantic.js";
import { dossierDocIds } from "./dossier.js";

function tokenize(s: string): Set<string> {
  return new Set(
    s
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((t) => t.length >= 4),
  );
}

function overlapRatio(a: Set<string>, b: Set<string>): number {
  if (a.size === 0) return 0;
  let hit = 0;
  for (const t of a) if (b.has(t)) hit += 1;
  return hit / a.size;
}

function citedCorpus(
  dossier: LabV3EvidenceDossier,
  sourceIds: string[],
): string {
  const ids = new Set(sourceIds);
  return dossier.documents
    .filter((d) => ids.has(d.id))
    .map((d) => {
      if (d.provenance === "candidate_snippet") return "";
      return `${d.title}\n${d.excerpt}\n${d.quotations.join("\n")}`;
    })
    .join("\n");
}

export type LexicalDraftDiagnostics = {
  headlineLexicalOverlap: number;
  bodyLexicalOverlap: number;
  headlineLexicalHint: boolean;
  bodyLexicalHint: boolean;
  notes: string[];
};

/**
 * Lexical overlap diagnostics only — MUST NOT gate publication.
 */
export function lexicalDraftDiagnostics(
  draft: LabV3StoryDraft,
  dossier: LabV3EvidenceDossier,
): LexicalDraftDiagnostics {
  const allCited = [...new Set(draft.claims.flatMap((c) => c.sourceIds))];
  const corpus = citedCorpus(dossier, allCited);
  const corpusTok = tokenize(corpus);
  const headlineTok = tokenize(draft.headline);
  const bodyTok = tokenize(draft.body);
  const headlineLexicalOverlap = overlapRatio(headlineTok, corpusTok);
  const bodyLexicalOverlap = overlapRatio(bodyTok, corpusTok);
  const notes: string[] = [
    `lexical_diag:headline_overlap=${headlineLexicalOverlap.toFixed(3)}`,
    `lexical_diag:body_overlap=${bodyLexicalOverlap.toFixed(3)}`,
  ];
  if (allCited.length === 0) notes.push("lexical_diag:no_cited_evidence");
  for (const c of draft.claims) {
    for (const sid of c.sourceIds) {
      const doc = dossier.documents.find((d) => d.id === sid);
      if (doc?.provenance === "candidate_snippet" && c.consequential) {
        notes.push(`lexical_diag:claim_snippet_only:${c.id}:${sid}`);
      }
    }
  }
  return {
    headlineLexicalOverlap,
    bodyLexicalOverlap,
    headlineLexicalHint: headlineLexicalOverlap >= 0.25,
    bodyLexicalHint: bodyLexicalOverlap >= 0.18,
    notes,
  };
}

export type ClaimEvidenceVerification = {
  ok: boolean;
  errors: string[];
  assessments: SemanticClaimAssessment[];
};

/**
 * Verify every consequential claim against its actual cited excerpts via the
 * semantic assessor. Does not consult narrative-coverage results.
 */
export async function verifyClaimsAgainstCitedEvidence(input: {
  draft: LabV3StoryDraft;
  dossier: LabV3EvidenceDossier;
  assessor: SemanticClaimAssessor;
}): Promise<ClaimEvidenceVerification> {
  const ids = dossierDocIds(input.dossier);
  const errors: string[] = [];
  const excerpts = input.dossier.documents
    .filter((d) => d.provenance !== "candidate_snippet" && d.excerpt.trim())
    .map((d) => ({
      sourceDocumentId: d.id,
      text: [d.title, d.excerpt, ...d.quotations].join("\n").slice(0, 4000),
    }));

  for (const c of input.draft.claims) {
    if (c.consequential && c.sourceIds.length === 0) {
      errors.push(`claim_missing_sources:${c.id}`);
    }
    for (const sid of c.sourceIds) {
      if (!ids.has(sid)) errors.push(`claim_unknown_source:${c.id}:${sid}`);
      const doc = input.dossier.documents.find((d) => d.id === sid);
      if (doc?.provenance === "candidate_snippet" && c.consequential) {
        errors.push(`claim_snippet_only:${c.id}:${sid}`);
      }
    }
  }

  const claims = input.draft.claims.map((c) => ({
    id: c.id,
    text: c.text,
    sourceIds: c.sourceIds,
  }));

  const assessments =
    claims.length === 0
      ? []
      : await input.assessor.assess({ claims, excerpts });

  const byId = new Map(assessments.map((a) => [a.claimId, a] as const));
  for (const c of input.draft.claims) {
    if (!c.consequential) continue;
    const a = byId.get(c.id);
    if (!a) {
      errors.push(`claim_semantic_missing:${c.id}`);
      continue;
    }
    if (a.outcome === "contradicted") {
      errors.push(`claim_semantic_contradicted:${c.id}`);
    } else if (a.outcome !== "supported") {
      errors.push(`claim_semantic_insufficient:${c.id}:${a.outcome}`);
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    assessments,
  };
}

export type HeadlineBodySemanticVerification = {
  ok: boolean;
  errors: string[];
  headlineSupported: boolean;
  bodySupported: boolean;
  assessments: SemanticClaimAssessment[];
};

/**
 * Semantic verification of complete headline and body against cited evidence.
 * Lexical hints are not consulted for acceptance.
 */
export async function verifyHeadlineBodySemantically(input: {
  draft: LabV3StoryDraft;
  dossier: LabV3EvidenceDossier;
  assessor: SemanticClaimAssessor;
}): Promise<HeadlineBodySemanticVerification> {
  const allCited = [...new Set(input.draft.claims.flatMap((c) => c.sourceIds))];
  const errors: string[] = [];
  if (allCited.length === 0) {
    errors.push("no_cited_evidence");
  }

  const excerpts = input.dossier.documents
    .filter(
      (d) =>
        allCited.includes(d.id) &&
        d.provenance !== "candidate_snippet" &&
        d.excerpt.trim(),
    )
    .map((d) => ({
      sourceDocumentId: d.id,
      text: [d.title, d.excerpt, ...d.quotations].join("\n").slice(0, 4000),
    }));

  if (excerpts.length === 0 && allCited.length > 0) {
    errors.push("cited_evidence_empty_or_snippet_only");
  }

  const claims = [
    {
      id: "__headline__",
      text: input.draft.headline,
      sourceIds: allCited,
    },
    {
      id: "__body__",
      text: input.draft.body.slice(0, 1200),
      sourceIds: allCited,
    },
  ];

  const assessments =
    excerpts.length === 0
      ? []
      : await input.assessor.assess({ claims, excerpts });

  const byId = new Map(assessments.map((a) => [a.claimId, a] as const));
  const headline = byId.get("__headline__");
  const body = byId.get("__body__");
  const headlineSupported = headline?.outcome === "supported";
  const bodySupported = body?.outcome === "supported";

  if (!headlineSupported) {
    errors.push(
      `headline_semantic_${headline?.outcome ?? "missing"}`,
    );
  }
  if (!bodySupported) {
    errors.push(`body_semantic_${body?.outcome ?? "missing"}`);
  }

  // Uncertainty must not substitute for semantic body support.
  if (
    !bodySupported &&
    input.draft.uncertaintyNotes.length > 0 &&
    input.draft.claims.every((c) => c.sourceIds.length === 0)
  ) {
    errors.push("uncertainty_substituted_for_body_evidence");
  }

  return {
    ok: errors.length === 0,
    errors,
    headlineSupported,
    bodySupported,
    assessments,
  };
}

/** @deprecated Prefer semantic verification; retained for diagnostic call sites. */
export function verifyDraftAgainstCitedEvidence(
  draft: LabV3StoryDraft,
  dossier: LabV3EvidenceDossier,
): {
  ok: boolean;
  errors: string[];
  headlineSupported: boolean;
  bodySupported: boolean;
} {
  const diag = lexicalDraftDiagnostics(draft, dossier);
  const ids = dossierDocIds(dossier);
  const errors: string[] = [...diag.notes.filter((n) => n.includes("snippet"))];
  for (const c of draft.claims) {
    if (c.consequential && c.sourceIds.length === 0) {
      errors.push(`claim_missing_sources:${c.id}`);
    }
    for (const sid of c.sourceIds) {
      if (!ids.has(sid)) errors.push(`claim_unknown_source:${c.id}:${sid}`);
      const doc = dossier.documents.find((d) => d.id === sid);
      if (doc?.provenance === "candidate_snippet" && c.consequential) {
        errors.push(`claim_snippet_only:${c.id}:${sid}`);
      }
    }
  }
  // Lexical must NOT establish acceptance — always report ok:false for gating use.
  // Callers that need truth must use verifyHeadlineBodySemantically.
  return {
    ok: false,
    errors: [
      ...errors,
      "lexical_not_acceptance_criterion",
      ...diag.notes,
    ],
    headlineSupported: diag.headlineLexicalHint,
    bodySupported: diag.bodyLexicalHint,
  };
}
