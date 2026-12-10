/**
 * V3 draft verification helpers.
 * Lexical overlap is diagnostic only — never an acceptance criterion.
 * Truth requires semantic assessment against claim-specific cited evidence.
 */
import type {
  ClaimLedgerEntry,
  EvidencePacket,
  LabV3EvidenceDossier,
  LabV3StoryDraft,
} from "@signal/domain";
import { assessClaimCorroboration } from "@signal/domain";
import type {
  SemanticClaimAssessor,
  SemanticClaimAssessment,
} from "../briefing-lab-v2/semantic.js";
import { dossierDocIds } from "./dossier.js";
import {
  selectRelevantPassage,
  wrapCanonicalForLlmEntry,
} from "./source-text.js";

/** Max chars per body semantic chunk — full article is covered via multiple chunks. */
export const V3_BODY_SEMANTIC_CHUNK_CHARS = 900;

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

function excerptRowsForSourceIds(
  dossier: LabV3EvidenceDossier,
  sourceIds: string[],
  queryTexts: string[] = [],
): Array<{ sourceDocumentId: string; text: string }> {
  const ids = new Set(sourceIds);
  return dossier.documents
    .filter(
      (d) =>
        ids.has(d.id) &&
        d.provenance !== "candidate_snippet" &&
        d.excerpt.trim(),
    )
    .map((d) => {
      const bounded = selectRelevantPassage(
        [d.title, d.excerpt, ...d.quotations].join("\n"),
        { maxChars: 4000, queryTexts },
      );
      return {
        sourceDocumentId: d.id,
        // Complete untrusted fence at every semantic LLM entry — never slice after wrap.
        text: wrapCanonicalForLlmEntry({
          label: `verify:${d.id}`,
          body: bounded,
          url: d.url,
        }),
      };
    });
}

/** Pack full text into sentence-aware chunks without silent truncation. */
export function chunkTextForSemanticVerify(
  text: string,
  maxChars = V3_BODY_SEMANTIC_CHUNK_CHARS,
): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (trimmed.length <= maxChars) return [trimmed];

  const sentences = trimmed.split(/(?<=[.!?])\s+/).filter(Boolean);
  const chunks: string[] = [];
  let buf = "";
  for (const sent of sentences) {
    if (!buf) {
      if (sent.length <= maxChars) {
        buf = sent;
      } else {
        // Hard-split oversized sentence so nothing is dropped.
        for (let i = 0; i < sent.length; i += maxChars) {
          chunks.push(sent.slice(i, i + maxChars));
        }
        buf = "";
      }
      continue;
    }
    if (`${buf} ${sent}`.length <= maxChars) {
      buf = `${buf} ${sent}`;
    } else {
      chunks.push(buf);
      if (sent.length <= maxChars) buf = sent;
      else {
        for (let i = 0; i < sent.length; i += maxChars) {
          chunks.push(sent.slice(i, i + maxChars));
        }
        buf = "";
      }
    }
  }
  if (buf) chunks.push(buf);
  return chunks;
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
  /** Per assess() invocation — for request-construction regression tests. */
  assessRequests: Array<{
    claims: Array<{ id: string; text: string; sourceIds: string[] }>;
    excerpts: Array<{ sourceDocumentId: string; text: string }>;
  }>;
};

/**
 * Verify every consequential claim against its *own* cited excerpts only.
 * Supporting evidence elsewhere in the dossier cannot rescue a wrong citation.
 */
export async function verifyClaimsAgainstCitedEvidence(input: {
  draft: LabV3StoryDraft;
  dossier: LabV3EvidenceDossier;
  assessor: SemanticClaimAssessor;
}): Promise<ClaimEvidenceVerification> {
  const ids = dossierDocIds(input.dossier);
  const errors: string[] = [];
  const assessments: SemanticClaimAssessment[] = [];
  const assessRequests: ClaimEvidenceVerification["assessRequests"] = [];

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

  for (const c of input.draft.claims) {
    if (!c.consequential) continue;
    const excerpts = excerptRowsForSourceIds(input.dossier, c.sourceIds, [
      c.text,
      input.draft.headline,
    ]);
    const req = {
      claims: [{ id: c.id, text: c.text, sourceIds: [...c.sourceIds] }],
      excerpts,
    };
    assessRequests.push(req);
    const batch = await input.assessor.assess(req);
    // Match by claimId only — missing assessment fails closed.
    const a = batch.find((row) => row.claimId === c.id);
    if (!a) {
      errors.push(`claim_semantic_missing:${c.id}`);
      assessments.push({
        claimId: c.id,
        claimText: c.text,
        outcome: "insufficient",
        lexicalOk: false,
        rationale: "assessment_id_missing_fail_closed",
        method: "mock_semantic",
      });
      continue;
    }
    assessments.push(a);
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
    assessRequests,
  };
}

export type IndependentSourceSupport = {
  sourceId: string;
  independenceGroup: string;
  sourceClass: string;
  outcome: "supported" | "contradicted" | "insufficient";
};

export type ClaimCorroborationFromSources = {
  mode: ClaimLedgerEntry["corroboration"]["mode"];
  independentGroupIds: string[];
  primaryDocIds: string[];
  supportingSourceIds: string[];
  perSource: IndependentSourceSupport[];
};

/**
 * Corroboration from independently supported sources — not mere citation counts.
 * Each cited source is assessed in isolation; only `supported` sources count.
 */
export async function assessCorroborationFromIndependentSources(input: {
  claim: { id: string; text: string; sourceIds: string[]; consequential: boolean };
  dossier: LabV3EvidenceDossier;
  packet: EvidencePacket;
  assessor: SemanticClaimAssessor;
}): Promise<ClaimCorroborationFromSources> {
  const perSource: IndependentSourceSupport[] = [];
  const supportingSourceIds: string[] = [];

  for (const sid of input.claim.sourceIds) {
    const doc = input.dossier.documents.find((d) => d.id === sid);
    if (!doc || doc.provenance === "candidate_snippet") {
      perSource.push({
        sourceId: sid,
        independenceGroup: "unknown",
        sourceClass: "unknown",
        outcome: "insufficient",
      });
      continue;
    }
    const excerpts = excerptRowsForSourceIds(input.dossier, [sid], [
      input.claim.text,
    ]);
    const batch = await input.assessor.assess({
      claims: [
        {
          id: `${input.claim.id}__src__${sid}`,
          text: input.claim.text,
          sourceIds: [sid],
        },
      ],
      excerpts,
    });
    const a = batch.find((row) => row.claimId === `${input.claim.id}__src__${sid}`);
    const outcome =
      a?.outcome === "supported" ||
      a?.outcome === "contradicted" ||
      a?.outcome === "insufficient"
        ? a.outcome
        : "insufficient";
    perSource.push({
      sourceId: sid,
      independenceGroup: doc.independenceGroup || doc.publisher || doc.id,
      sourceClass: doc.sourceClass,
      outcome,
    });
    if (outcome === "supported") supportingSourceIds.push(sid);
  }

  const supportingGroups = [
    ...new Set(
      perSource
        .filter((p) => p.outcome === "supported")
        .map((p) => p.independenceGroup),
    ),
  ];
  const primaryDocIds = perSource
    .filter((p) => p.outcome === "supported" && p.sourceClass === "primary")
    .map((p) => p.sourceId);

  // Use domain helper with semanticSupported only when ≥1 source independently supports.
  const base = assessClaimCorroboration({
    claim: {
      text: input.claim.text,
      sourceIds: supportingSourceIds,
      consequential: input.claim.consequential,
      epistemic: "attribution",
    },
    packet: input.packet,
    allowAuthoritativePrimary: true,
    semanticSupported: supportingSourceIds.length > 0,
  });

  // multi_independent requires ≥2 independently supporting groups — not raw cites.
  let mode = base.mode;
  if (supportingGroups.length >= 2) {
    mode = "multi_independent";
  } else if (
    primaryDocIds.length >= 1 &&
    supportingSourceIds.length >= 1 &&
    supportingGroups.length === 1
  ) {
    mode = "authoritative_primary";
  } else if (supportingSourceIds.length === 0) {
    mode = "none";
  } else if (supportingGroups.length < 2 && primaryDocIds.length === 0) {
    mode = "none";
  }

  return {
    mode,
    independentGroupIds: supportingGroups,
    primaryDocIds,
    supportingSourceIds,
    perSource,
  };
}

export type HeadlineBodySemanticVerification = {
  ok: boolean;
  errors: string[];
  headlineSupported: boolean;
  bodySupported: boolean;
  assessments: SemanticClaimAssessment[];
  bodyChunkCount: number;
  assessRequests: ClaimEvidenceVerification["assessRequests"];
};

/**
 * Semantic verification of complete headline and *entire* body against cited evidence.
 * Body is chunked — nothing is silently truncated away from assessment.
 */
export async function verifyHeadlineBodySemantically(input: {
  draft: LabV3StoryDraft;
  dossier: LabV3EvidenceDossier;
  assessor: SemanticClaimAssessor;
}): Promise<HeadlineBodySemanticVerification> {
  const allCited = [...new Set(input.draft.claims.flatMap((c) => c.sourceIds))];
  const errors: string[] = [];
  const assessRequests: ClaimEvidenceVerification["assessRequests"] = [];
  if (allCited.length === 0) {
    errors.push("no_cited_evidence");
  }

  const excerpts = excerptRowsForSourceIds(input.dossier, allCited, [
    input.draft.headline,
    input.draft.body.slice(0, 500),
  ]);
  if (excerpts.length === 0 && allCited.length > 0) {
    errors.push("cited_evidence_empty_or_snippet_only");
  }

  const bodyChunks = chunkTextForSemanticVerify(input.draft.body);
  const claims = [
    {
      id: "__headline__",
      text: input.draft.headline,
      sourceIds: allCited,
    },
    ...bodyChunks.map((chunk, i) => ({
      id: `__body_chunk_${i}__`,
      text: chunk,
      sourceIds: allCited,
    })),
  ];

  const assessments: SemanticClaimAssessment[] = [];
  if (excerpts.length > 0) {
    // Assess one-at-a-time so request construction stays claim-isolated for body chunks too.
    for (const claim of claims) {
      const req = { claims: [claim], excerpts };
      assessRequests.push(req);
      const batch = await input.assessor.assess(req);
      const a = batch.find((row) => row.claimId === claim.id);
      if (!a) {
        errors.push(`semantic_assessment_missing:${claim.id}`);
        assessments.push({
          claimId: claim.id,
          claimText: claim.text,
          outcome: "insufficient",
          lexicalOk: false,
          rationale: "assessment_id_missing_fail_closed",
          method: "mock_semantic",
        });
      } else {
        assessments.push(a);
      }
    }
  }

  const byId = new Map(assessments.map((a) => [a.claimId, a] as const));
  const headline = byId.get("__headline__");
  const headlineSupported = headline?.outcome === "supported";
  const chunkOutcomes = bodyChunks.map((_, i) => byId.get(`__body_chunk_${i}__`));
  const bodySupported =
    bodyChunks.length > 0 &&
    chunkOutcomes.every((a) => a?.outcome === "supported");

  if (!headlineSupported) {
    errors.push(`headline_semantic_${headline?.outcome ?? "missing"}`);
  }
  if (bodyChunks.length === 0) {
    errors.push("body_empty");
  } else {
    chunkOutcomes.forEach((a, i) => {
      if (a?.outcome !== "supported") {
        errors.push(
          `body_chunk_${i}_semantic_${a?.outcome ?? "missing"}`,
        );
      }
    });
  }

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
    bodyChunkCount: bodyChunks.length,
    assessRequests,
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
