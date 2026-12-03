import {
  EvidenceDocumentSchema,
  EvidenceExcerptSchema,
  EvidencePacketSchema,
  type EvidenceDocument,
  type EvidenceExcerpt,
  type EvidencePacket,
  type EvidenceSufficiency,
  type ResearchPlan,
  type ResearchQuery,
  type ResearchResult,
  type SourceClass,
} from "@signal/domain";
import { contentHash } from "@signal/domain";
import { gateRetrievalUrl } from "@signal/domain";
import type { FixtureDocument, FixtureResearchProvider } from "./providers/fixture.js";

export interface BuiltQueryRecord {
  query: ResearchQuery;
  results: ResearchResult[];
}

export interface BuildEvidencePacketInput {
  packetId: string;
  eventId: string;
  durableEventKey?: string;
  plan: ResearchPlan;
  queryRecords: BuiltQueryRecord[];
  researchCostUsd: number;
  researchLatencyMs: number;
  cacheHit?: boolean;
  createdAt?: string;
  /** Optional fixture metadata for richer classification in CI. */
  fixtureProvider?: FixtureResearchProvider;
  contextCharBudget?: number;
}

function classifySource(
  result: ResearchResult,
  fixture?: FixtureDocument,
): SourceClass {
  if (fixture?.sourceClass) return fixture.sourceClass;
  const host = (() => {
    try {
      return new URL(result.url).hostname.toLowerCase();
    } catch {
      return "";
    }
  })();
  if (
    /\.(gov|mil)$/.test(host) ||
    host.endsWith(".gov") ||
    host.includes("federalreserve") ||
    host.includes("ecb.europa") ||
    host.includes("bls.gov") ||
    host.includes("sec.gov")
  ) {
    return "primary";
  }
  if (host.includes("reuters") || host.includes("apnews") || host.includes("afp")) {
    return host.includes("apnews") ? "wire" : "secondary";
  }
  return "secondary";
}

function independenceGroup(
  result: ResearchResult,
  fixture?: FixtureDocument,
): string {
  if (fixture?.independenceGroup) return fixture.independenceGroup;
  try {
    return new URL(result.url).hostname.replace(/^www\./, "");
  } catch {
    return result.publisher ?? "unknown";
  }
}

function isConflictOriented(query: ResearchQuery): boolean {
  return /conflict|disput|deny|contradict|critic|skeptic|counter/i.test(
    `${query.objective} ${query.text}`,
  );
}

function isHistorical(query: ResearchQuery): boolean {
  return /historical|previous|context|prior/i.test(
    `${query.objective} ${query.text}`,
  );
}

function assessSufficiency(input: {
  documents: EvidenceDocument[];
  primarySourceCoverage: boolean;
  independentSourceCount: number;
  hasConflictSignal: boolean;
  degraded: boolean;
}): EvidenceSufficiency {
  if (input.degraded && input.documents.length === 0) return "degraded";
  if (input.documents.length === 0) return "insufficient";
  if (
    input.primarySourceCoverage &&
    input.independentSourceCount >= 2 &&
    input.documents.length >= 3
  ) {
    return "sufficient";
  }
  if (input.documents.length >= 2 || input.primarySourceCoverage) {
    return "partial";
  }
  return "insufficient";
}

/**
 * Build a structured evidence packet from executed research results.
 * Never invents evidence — empty/degraded when no permitted results.
 */
export function buildEvidencePacket(
  input: BuildEvidencePacketInput,
): EvidencePacket {
  const createdAt = input.createdAt ?? new Date().toISOString();
  const documents: EvidenceDocument[] = [];
  const excerpts: EvidenceExcerpt[] = [];
  const seenUrls = new Set<string>();
  const supportingEvidence: string[] = [];
  const conflictingEvidence: string[] = [];
  const historicalContext: string[] = [];
  const unresolvedQuestions: string[] = [];
  const independenceNotes: string[] = [];
  const queriesExecuted: EvidencePacket["queriesExecuted"] = [];
  let contextChars = 0;
  const contextBudget = input.contextCharBudget ?? 48_000;
  let blockedCount = 0;

  const syndicateGroups = new Map<string, string[]>();

  for (const record of input.queryRecords) {
    queriesExecuted.push({
      id: record.query.id,
      text: record.query.text,
      objective: record.query.objective,
      resultCount: record.results.length,
    });

    for (const result of record.results) {
      const gate = gateRetrievalUrl(result.url);
      if (!gate.allowed) {
        blockedCount += 1;
        continue;
      }
      if (seenUrls.has(result.url)) continue;
      seenUrls.add(result.url);

      if (contextChars >= contextBudget) continue;

      const fixtureMeta = input.fixtureProvider?.lookupDocument(result.url);
      const sourceClass = classifySource(result, fixtureMeta);
      const group = independenceGroup(result, fixtureMeta);
      const syn =
        fixtureMeta?.syndicateFingerprint ??
        undefined;

      if (syn) {
        const list = syndicateGroups.get(syn) ?? [];
        list.push(result.url);
        syndicateGroups.set(syn, list);
      }

      const docId = `doc_${contentHash([result.url]).slice(0, 12)}`;
      const doc = EvidenceDocumentSchema.parse({
        id: docId,
        url: result.url,
        title: result.title,
        publisher: result.publisher ?? group,
        publishedAt: result.publishedAt,
        retrievedAt: result.retrievedAt,
        sourceClass,
        independenceGroup: group,
        syndicateFingerprint: syn,
        coverageMode: result.snippet.length > 800 ? "extended_excerpt" : "excerpt",
        contentFingerprint: result.contentFingerprint,
        provider: result.provider,
      });
      documents.push(doc);

      const snippet = result.snippet.trim();
      if (snippet) {
        const excerpt = EvidenceExcerptSchema.parse({
          id: `ex_${contentHash([docId, snippet]).slice(0, 12)}`,
          sourceDocumentId: docId,
          text: snippet.slice(0, 2000),
          location: "snippet",
          retrievedAt: result.retrievedAt,
        });
        excerpts.push(excerpt);
        contextChars += excerpt.text.length;

        if (isConflictOriented(record.query)) {
          conflictingEvidence.push(`${doc.publisher}: ${snippet.slice(0, 240)}`);
        } else if (isHistorical(record.query)) {
          historicalContext.push(`${doc.publisher}: ${snippet.slice(0, 240)}`);
        } else {
          supportingEvidence.push(`${doc.publisher}: ${snippet.slice(0, 240)}`);
        }
      }
    }
  }

  for (const [fp, urls] of syndicateGroups) {
    if (urls.length > 1) {
      independenceNotes.push(
        `Syndicate fingerprint ${fp} shared by ${urls.length} documents — not independent corroboration.`,
      );
    }
  }

  const independentGroups = new Set(
    documents
      .filter((d) => !d.syndicateFingerprint)
      .map((d) => d.independenceGroup ?? d.publisher),
  );
  // Count syndicated groups once
  for (const [fp] of syndicateGroups) {
    independentGroups.add(`syn:${fp}`);
  }

  const primarySourceCoverage = documents.some((d) => d.sourceClass === "primary");
  const independentSourceCount = independentGroups.size;
  const degraded = blockedCount > 0 && documents.length === 0;

  if (!primarySourceCoverage) {
    unresolvedQuestions.push("Primary-source document not retrieved.");
  }
  if (independentSourceCount < 2) {
    unresolvedQuestions.push(
      "Fewer than two independent source groups identified.",
    );
  }
  if (conflictingEvidence.length === 0 && input.plan.seekCounterevidence) {
    unresolvedQuestions.push(
      "No conflicting evidence located; disagreement may still exist.",
    );
  }

  const sufficiency = assessSufficiency({
    documents,
    primarySourceCoverage,
    independentSourceCount,
    hasConflictSignal: conflictingEvidence.length > 0,
    degraded,
  });

  let coverageLabel: EvidencePacket["coverageLabel"] = "discovery_only";
  if (documents.some((d) => d.provider === "fixture")) {
    coverageLabel =
      sufficiency === "sufficient" ? "fixture" : "partial_research";
  } else if (sufficiency === "sufficient") {
    coverageLabel = "fully_researched";
  } else if (documents.length > 0) {
    coverageLabel = "partial_research";
  } else if (degraded) {
    coverageLabel = "partial_research";
  }

  // Prefer fixture label when all providers are fixture
  if (
    documents.length > 0 &&
    documents.every((d) => d.provider === "fixture")
  ) {
    coverageLabel = "fixture";
  }

  return EvidencePacketSchema.parse({
    packetId: input.packetId,
    eventId: input.eventId,
    durableEventKey: input.durableEventKey,
    researchObjectives: input.plan.objectives,
    queriesExecuted,
    documents,
    excerpts,
    independenceNotes,
    supportingEvidence,
    conflictingEvidence,
    historicalContext,
    statistics: [],
    unresolvedQuestions,
    sufficiency,
    primarySourceCoverage,
    independentSourceCount,
    researchCostUsd: input.researchCostUsd,
    researchLatencyMs: input.researchLatencyMs,
    cacheHit: input.cacheHit ?? false,
    workflowVersion: input.plan.workflowVersion,
    createdAt,
    coverageLabel,
  });
}
