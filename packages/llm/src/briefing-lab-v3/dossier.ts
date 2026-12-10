/**
 * V3 Evidence Dossier — freeze research outputs with retention of extracted docs
 * even when not selected for packet intake (post38 Warren-questioning failure mode).
 * Preserves richer extracts, question associations, quotations, and contradictions.
 */
import { createHash } from "node:crypto";
import {
  LabV3EvidenceDossierSchema,
  domainFamilyFromUrl,
  type LabV3DossierDocument,
  type LabV3EvidenceDossier,
  type LabV3ResearchBrief,
} from "@signal/domain";
import { normalizeRetrievalUrl } from "../briefing-lab-v2/lifecycle.js";
import type { LabV2HostState } from "../briefing-lab-v2/tool-host.js";
import { unwrapCanonicalSourceText } from "./source-text.js";

export type RetainedExtract = {
  id: string;
  url: string;
  title: string;
  publisher: string;
  sourceClass: string;
  independenceGroup: string;
  excerpt: string;
  quotations: string[];
  questionIds: string[];
};

function briefFingerprint(brief: LabV3ResearchBrief): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        storyId: brief.storyId,
        objectives: brief.objectives.map((o) => o.questionId),
        diversity: brief.diversity,
      }),
    )
    .digest("hex")
    .slice(0, 16);
}

function extractQuotations(excerpt: string): string[] {
  const out: string[] = [];
  const re = /[“"]([^”"]{12,280})[”"]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(excerpt)) && out.length < 6) {
    out.push(m[1]!.trim());
  }
  return out;
}

function asDoc(input: {
  id: string;
  url: string;
  title?: string;
  publisher?: string;
  sourceClass?: string;
  independenceGroup?: string;
  excerpt?: string;
  quotations?: string[];
  provenance: LabV3DossierDocument["provenance"];
  questionIds?: string[];
}): LabV3DossierDocument {
  const url = input.url;
  const excerpt = unwrapCanonicalSourceText(input.excerpt ?? "").slice(0, 8000);
  return {
    id: input.id,
    url,
    title: input.title ?? "",
    publisher: input.publisher ?? "",
    sourceClass: input.sourceClass ?? "secondary",
    independenceGroup: input.independenceGroup ?? "unknown",
    domainFamily: domainFamilyFromUrl(url),
    excerpt,
    quotations:
      input.quotations && input.quotations.length > 0
        ? input.quotations
        : extractQuotations(excerpt),
    provenance: input.provenance,
    questionIds: input.questionIds ?? [],
  };
}

/** Higher rank wins; candidate_snippet never upgrades without extracted evidence. */
function mergeProvenance(
  existing: LabV3DossierDocument["provenance"],
  incoming: LabV3DossierDocument["provenance"],
): LabV3DossierDocument["provenance"] {
  const rank: Record<LabV3DossierDocument["provenance"], number> = {
    extracted_retained: 3,
    packet_intake: 3,
    fixture: 2,
    candidate_snippet: 1,
  };
  return rank[incoming] > rank[existing] ? incoming : existing;
}

function mergeDoc(
  existing: LabV3DossierDocument,
  incoming: LabV3DossierDocument,
): LabV3DossierDocument {
  const richerExcerpt =
    incoming.excerpt.length > existing.excerpt.length
      ? incoming.excerpt
      : existing.excerpt;
  return {
    ...existing,
    excerpt: unwrapCanonicalSourceText(richerExcerpt).slice(0, 8000),
    quotations: [
      ...new Set([...(existing.quotations ?? []), ...(incoming.quotations ?? [])]),
    ].slice(0, 8),
    questionIds: [
      ...new Set([...(existing.questionIds ?? []), ...(incoming.questionIds ?? [])]),
    ],
    provenance: mergeProvenance(existing.provenance, incoming.provenance),
    title: existing.title || incoming.title,
    publisher: existing.publisher || incoming.publisher,
  };
}

function detectContradictions(docs: LabV3DossierDocument[]): string[] {
  const texts = docs.map((d) => `${d.title} ${d.excerpt}`.toLowerCase());
  const out: string[] = [];
  const hasBelief = texts.some((t) => /\bbelieve[sd]?\b/.test(t));
  const hasProofDenial = texts.some(
    (t) => /no (evidence|proof)|denied|denying/.test(t),
  );
  const hasSmugglingAssert = texts.some(
    (t) => /are being smuggled|smuggling confirmed/.test(t),
  );
  if (hasBelief && hasProofDenial) {
    out.push(
      "Belief that smuggling occurs coexists with denial of proof of a named diversion — treat as unresolved, not confirmed diversion.",
    );
  }
  if (hasSmugglingAssert && hasProofDenial) {
    out.push(
      "Absolute smuggling wording conflicts with denial-of-proof language across retained sources.",
    );
  }
  return out;
}

/**
 * Build dossier from host state + retained extracts map.
 * Packet docs and extracted-but-not-intaken docs are both preserved.
 * When a document is already intaken, richer extracted content still merges in.
 */
export function buildLabV3EvidenceDossier(input: {
  brief: LabV3ResearchBrief;
  state: LabV2HostState;
  retainedExtracts: Map<string, RetainedExtract>;
  researchNotes?: string[];
  unresolvedReasons?: string[];
}): LabV3EvidenceDossier {
  const byKey = new Map<string, LabV3DossierDocument>();

  const packetDocs = input.state.packet?.documents ?? [];
  const packetExcerptRows = new Map(
    (input.state.packet?.excerpts ?? []).map((e) => [e.sourceDocumentId, e]),
  );
  const candidatesById = new Map(
    [...input.state.candidates.values()].map((c) => [c.id, c]),
  );

  for (const d of packetDocs) {
    const url = String((d as { url?: string }).url ?? "");
    if (!url) continue;
    const key = normalizeRetrievalUrl(url);
    const id = String((d as { id?: string }).id ?? key);
    const row = packetExcerptRows.get(id);
    const cand =
      candidatesById.get(id) ??
      [...input.state.candidates.values()].find(
        (c) => normalizeRetrievalUrl(c.url) === key,
      );
    const packetExcerpt = String(
      row?.text ?? (d as { excerpt?: string }).excerpt ?? "",
    );
    // packet_intake is citation-eligible only when intake retained an extracted body.
    // Search snippets stay candidate_snippet even after rank_and_intake.
    const location = String(row?.location ?? "");
    const hasExtractedBody = Boolean(
      cand?.extractedBody?.trim() || location === "extracted_body",
    );
    byKey.set(
      key,
      asDoc({
        id,
        url,
        title: String((d as { title?: string }).title ?? ""),
        publisher: String((d as { publisher?: string }).publisher ?? ""),
        sourceClass: String(
          (d as { sourceClass?: string }).sourceClass ?? "secondary",
        ),
        independenceGroup: String(
          (d as { independenceGroup?: string }).independenceGroup ?? "unknown",
        ),
        excerpt: packetExcerpt,
        provenance: hasExtractedBody ? "packet_intake" : "candidate_snippet",
      }),
    );
  }

  // Retain every extracted body — merge richer text into intaken docs.
  for (const ext of input.retainedExtracts.values()) {
    const key = normalizeRetrievalUrl(ext.url);
    const incoming = asDoc({
      id: ext.id,
      url: ext.url,
      title: ext.title,
      publisher: ext.publisher,
      sourceClass: ext.sourceClass,
      independenceGroup: ext.independenceGroup,
      excerpt: ext.excerpt,
      quotations: ext.quotations,
      provenance: "extracted_retained",
      questionIds: ext.questionIds,
    });
    const existing = byKey.get(key);
    if (existing) {
      byKey.set(key, mergeDoc(existing, incoming));
    } else {
      byKey.set(key, incoming);
    }
  }

  // Candidate snippets (not extracted) for gap awareness only.
  for (const cand of input.state.candidates.values()) {
    const key = normalizeRetrievalUrl(cand.url);
    if (byKey.has(key)) {
      // Still merge question associations / richer extract if present.
      if (cand.extractedBody) {
        const existing = byKey.get(key)!;
        byKey.set(
          key,
          mergeDoc(
            existing,
            asDoc({
              id: cand.id,
              url: cand.url,
              title: cand.title,
              publisher: cand.publisher,
              sourceClass: cand.sourceClass,
              independenceGroup: cand.independenceGroup,
              excerpt: cand.extractedBody,
              provenance: "extracted_retained",
            }),
          ),
        );
      }
      continue;
    }
    if (!cand.rawSnippet && !cand.snippet && !cand.extractedBody) continue;
    byKey.set(
      key,
      asDoc({
        id: cand.id,
        url: cand.url,
        title: cand.title,
        publisher: cand.publisher,
        sourceClass: cand.sourceClass,
        independenceGroup: cand.independenceGroup,
        excerpt: (
          cand.extractedBody ||
          cand.rawSnippet ||
          cand.snippet ||
          ""
        ).slice(0, 1200),
        provenance: cand.extractedBody
          ? "extracted_retained"
          : "candidate_snippet",
      }),
    );
  }

  const documents = [...byKey.values()];
  const domainFamilies = [
    ...new Set(documents.map((d) => d.domainFamily).filter(Boolean)),
  ];
  const independenceGroups = [
    ...new Set(documents.map((d) => d.independenceGroup).filter(Boolean)),
  ];

  const unresolvedQuestions = input.state.ledger.questions.map((q) => ({
    id: q.id,
    intent: q.intent,
    status: q.status,
    text: q.text,
    rationale: q.rationale,
  }));

  const gaps: string[] = [...(input.unresolvedReasons ?? [])];
  for (const obj of input.brief.objectives) {
    const q = unresolvedQuestions.find(
      (u) => u.id === obj.questionId || u.intent === obj.intent,
    );
    if (!q || q.status === "answered") continue;
    const line = `${obj.intent}:${q.status}:${q.rationale ?? obj.text.slice(0, 120)}`;
    if (!gaps.some((g) => g.startsWith(`${obj.intent}:`))) gaps.push(line);
  }

  const usableEvidence = documents.some(
    (d) =>
      (d.provenance === "packet_intake" ||
        d.provenance === "extracted_retained") &&
      d.excerpt.trim().length >= 40,
  );
  const meaningfulSupportedEvidence =
    usableEvidence &&
    documents.some(
      (d) =>
        (d.provenance === "packet_intake" ||
          d.provenance === "extracted_retained") &&
        (d.sourceClass === "primary" || d.excerpt.trim().length >= 120),
    );

  const diversitySatisfied =
    domainFamilies.length >= input.brief.diversity.minDistinctDomainFamilies &&
    domainFamilies.some((f) => f !== "us_senate" && f !== "us_congress");

  return LabV3EvidenceDossierSchema.parse({
    storyId: input.brief.storyId,
    briefFingerprint: briefFingerprint(input.brief),
    documents,
    unresolvedQuestions,
    contradictions: detectContradictions(documents),
    gaps,
    usableEvidence,
    meaningfulSupportedEvidence,
    diversitySatisfied,
    domainFamilies,
    independenceGroups,
    researchNotes: input.researchNotes ?? [],
  });
}

export function dossierDocIds(dossier: LabV3EvidenceDossier): Set<string> {
  return new Set(dossier.documents.map((d) => d.id));
}
