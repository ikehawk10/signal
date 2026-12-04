import { contentHash, type EvidencePacket } from "@signal/domain";

/** Optional research runtime knobs that affect synthesis inputs. */
export type InferenceResearchConfigFingerprint = {
  workflowVersion?: string;
  /** Research provider id (tavily/exa/fixture/none/…). */
  providerId?: string;
  searchEnabled?: boolean;
  searchLimitUsd?: number;
  editionMode?: string;
};

function sorted(lines: string[]): string[] {
  return [...lines].map((l) => l.trim()).filter(Boolean).sort();
}

/**
 * Deterministic fingerprint of every synthesis-relevant evidence-packet field.
 * Truncating slices / packetId+docCount alone are insufficient — changing an
 * excerpt body must invalidate inference cache even when ids/counts match.
 */
export function hashEvidencePacketForInferenceCache(
  packet: EvidencePacket | null | undefined,
  researchConfig?: InferenceResearchConfigFingerprint,
): string {
  if (!packet) {
    return contentHash([
      "no-packet",
      researchConfig?.workflowVersion ?? "",
      researchConfig?.providerId ?? "",
      String(researchConfig?.searchEnabled ?? ""),
      String(researchConfig?.searchLimitUsd ?? ""),
      researchConfig?.editionMode ?? "",
    ]);
  }

  const docs = [...packet.documents].sort((a, b) => a.id.localeCompare(b.id));
  const excerpts = [...packet.excerpts].sort((a, b) => a.id.localeCompare(b.id));
  const stats = [...(packet.statistics ?? [])].sort((a, b) =>
    a.claim.localeCompare(b.claim),
  );
  const queries = [...(packet.queriesExecuted ?? [])].sort((a, b) =>
    a.id.localeCompare(b.id),
  );

  return contentHash([
    "evidence-packet-inference-v1",
    packet.packetId,
    packet.eventId,
    packet.durableEventKey ?? "",
    packet.workflowVersion ?? "",
    packet.sufficiency,
    packet.coverageLabel,
    String(packet.primarySourceCoverage),
    String(packet.independentSourceCount),
    ...sorted(packet.researchObjectives ?? []),
    ...sorted(packet.supportingEvidence),
    ...sorted(packet.conflictingEvidence),
    ...sorted(packet.historicalContext),
    ...sorted(packet.unresolvedQuestions),
    ...sorted(packet.independenceNotes),
    ...docs.flatMap((d) => [
      d.id,
      d.url,
      d.title,
      d.publisher,
      d.sourceClass,
      d.publishedAt ?? "",
      d.retrievedAt,
      d.independenceGroup ?? "",
      d.syndicateFingerprint ?? "",
      d.contentFingerprint ?? "",
      d.coverageMode ?? "",
      d.provider ?? "",
      d.permissionNotes ?? "",
      String(d.isFixture ?? false),
    ]),
    ...excerpts.flatMap((e) => [
      e.id,
      e.sourceDocumentId,
      e.text,
      e.location ?? "",
      e.retrievedAt,
    ]),
    ...stats.flatMap((s) => [
      s.claim,
      s.value,
      s.asOf ?? "",
      s.sourceDocumentId ?? "",
      String(s.outdatedRisk ?? false),
    ]),
    ...queries.flatMap((q) => [
      q.id,
      q.text,
      q.objective,
      String(q.resultCount ?? 0),
    ]),
    researchConfig?.workflowVersion ?? packet.workflowVersion ?? "",
    researchConfig?.providerId ?? "",
    String(researchConfig?.searchEnabled ?? ""),
    String(researchConfig?.searchLimitUsd ?? ""),
    researchConfig?.editionMode ?? "",
  ]);
}
