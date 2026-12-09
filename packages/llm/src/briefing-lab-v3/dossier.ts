/**
 * V3 Evidence Dossier — freeze research outputs with retention of extracted docs
 * even when not selected for packet intake (post38 Warren-questioning failure mode).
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

export type RetainedExtract = {
  id: string;
  url: string;
  title: string;
  publisher: string;
  sourceClass: string;
  independenceGroup: string;
  excerpt: string;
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
  return {
    id: input.id,
    url,
    title: input.title ?? "",
    publisher: input.publisher ?? "",
    sourceClass: input.sourceClass ?? "secondary",
    independenceGroup: input.independenceGroup ?? "unknown",
    domainFamily: domainFamilyFromUrl(url),
    excerpt: (input.excerpt ?? "").slice(0, 4000),
    quotations: input.quotations ?? [],
    provenance: input.provenance,
    questionIds: input.questionIds ?? [],
  };
}

/**
 * Build dossier from host state + retained extracts map.
 * Packet docs and extracted-but-not-intaken docs are both preserved.
 */
export function buildLabV3EvidenceDossier(input: {
  brief: LabV3ResearchBrief;
  state: LabV2HostState;
  retainedExtracts: Map<string, RetainedExtract>;
  researchNotes?: string[];
}): LabV3EvidenceDossier {
  const byKey = new Map<string, LabV3DossierDocument>();

  const packetDocs = input.state.packet?.documents ?? [];
  for (const d of packetDocs) {
    const url = String((d as { url?: string }).url ?? "");
    if (!url) continue;
    const key = normalizeRetrievalUrl(url);
    byKey.set(
      key,
      asDoc({
        id: String((d as { id?: string }).id ?? key),
        url,
        title: String((d as { title?: string }).title ?? ""),
        publisher: String((d as { publisher?: string }).publisher ?? ""),
        sourceClass: String((d as { sourceClass?: string }).sourceClass ?? "secondary"),
        independenceGroup: String(
          (d as { independenceGroup?: string }).independenceGroup ?? "unknown",
        ),
        excerpt: String(
          (d as { excerpt?: string }).excerpt ??
            (d as { body?: string }).body ??
            "",
        ),
        provenance: "packet_intake",
      }),
    );
  }

  // Retain every extracted body even if intake skipped it.
  for (const ext of input.retainedExtracts.values()) {
    const key = normalizeRetrievalUrl(ext.url);
    const existing = byKey.get(key);
    if (existing) {
      if (!existing.excerpt && ext.excerpt) existing.excerpt = ext.excerpt.slice(0, 4000);
      if (existing.provenance === "packet_intake") {
        existing.provenance = "packet_intake";
      }
      continue;
    }
    byKey.set(
      key,
      asDoc({
        id: ext.id,
        url: ext.url,
        title: ext.title,
        publisher: ext.publisher,
        sourceClass: ext.sourceClass,
        independenceGroup: ext.independenceGroup,
        excerpt: ext.excerpt,
        provenance: "extracted_retained",
        questionIds: ext.questionIds,
      }),
    );
  }

  // Candidate snippets (not extracted) for gap awareness only.
  for (const cand of input.state.candidates.values()) {
    const key = normalizeRetrievalUrl(cand.url);
    if (byKey.has(key)) continue;
    if (!cand.rawSnippet && !cand.snippet) continue;
    byKey.set(
      key,
      asDoc({
        id: cand.id,
        url: cand.url,
        title: cand.title,
        publisher: cand.publisher,
        sourceClass: cand.sourceClass,
        independenceGroup: cand.independenceGroup,
        excerpt: (cand.extractedBody || cand.rawSnippet || cand.snippet || "").slice(
          0,
          1200,
        ),
        provenance: cand.extractedBody ? "extracted_retained" : "candidate_snippet",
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

  const gaps: string[] = [];
  for (const obj of input.brief.objectives) {
    const q = unresolvedQuestions.find(
      (u) => u.id === obj.questionId || u.intent === obj.intent,
    );
    if (!q || q.status === "answered") continue;
    gaps.push(`${obj.intent}:${q.status}:${obj.text.slice(0, 120)}`);
  }

  const usableEvidence = documents.some(
    (d) =>
      (d.provenance === "packet_intake" || d.provenance === "extracted_retained") &&
      d.excerpt.trim().length >= 40,
  );
  const meaningfulSupportedEvidence =
    usableEvidence &&
    documents.some(
      (d) =>
        d.sourceClass === "primary" ||
        d.provenance === "packet_intake" ||
        d.excerpt.trim().length >= 120,
    );

  const diversitySatisfied =
    domainFamilies.length >= input.brief.diversity.minDistinctDomainFamilies ||
    (input.brief.diversity.requireSecondaryOrIndependentFamily &&
      domainFamilies.some((f) => f !== "us_senate" && f !== "us_congress"));

  return LabV3EvidenceDossierSchema.parse({
    storyId: input.brief.storyId,
    briefFingerprint: briefFingerprint(input.brief),
    documents,
    unresolvedQuestions,
    contradictions: [],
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
