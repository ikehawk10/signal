/**
 * Independent headline + body verification against cited dossier evidence.
 * Candidate snippets and uncertainty labels cannot bypass evidentiary requirements.
 */
import type {
  LabV3EvidenceDossier,
  LabV3StoryDraft,
} from "@signal/domain";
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
      // Prefer retained/packet excerpts — never allow candidate_snippet alone
      // to satisfy consequential headline/body support.
      if (d.provenance === "candidate_snippet") return "";
      return `${d.title}\n${d.excerpt}\n${d.quotations.join("\n")}`;
    })
    .join("\n");
}

export type DraftEvidenceVerification = {
  ok: boolean;
  errors: string[];
  headlineSupported: boolean;
  bodySupported: boolean;
};

/**
 * Verify draft headline and body independently against cited dossier evidence.
 */
export function verifyDraftAgainstCitedEvidence(
  draft: LabV3StoryDraft,
  dossier: LabV3EvidenceDossier,
): DraftEvidenceVerification {
  const ids = dossierDocIds(dossier);
  const errors: string[] = [];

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
    if (c.consequential && c.uncertain && c.sourceIds.length === 0) {
      errors.push(`uncertainty_used_as_evidence:${c.id}`);
    }
  }

  const allCited = [...new Set(draft.claims.flatMap((c) => c.sourceIds))];
  if (allCited.length === 0) {
    errors.push("no_cited_evidence");
  }

  const corpus = citedCorpus(dossier, allCited);
  const corpusTok = tokenize(corpus);
  const headlineTok = tokenize(draft.headline);
  const bodyTok = tokenize(draft.body);

  // Independent headline check — must not rely on uncertainty notes.
  const headlineSupported =
    headlineTok.size === 0
      ? false
      : overlapRatio(headlineTok, corpusTok) >= 0.25 ||
        [...headlineTok].some((t) => corpus.toLowerCase().includes(t));

  // Body must be substantially grounded in cited excerpts (not uncertainty).
  const bodySupported =
    bodyTok.size === 0
      ? false
      : overlapRatio(bodyTok, corpusTok) >= 0.18;

  if (!headlineSupported) errors.push("headline_unsupported_by_cited_evidence");
  if (!bodySupported) errors.push("body_unsupported_by_cited_evidence");

  // Uncertainty labels must not be treated as evidentiary support.
  for (const note of draft.uncertaintyNotes) {
    const noteTok = tokenize(note);
    if (
      noteTok.size > 0 &&
      overlapRatio(noteTok, bodyTok) > 0.5 &&
      draft.claims.every((c) => c.sourceIds.length === 0)
    ) {
      errors.push("uncertainty_substituted_for_body_evidence");
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    headlineSupported,
    bodySupported,
  };
}
