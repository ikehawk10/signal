import {
  EvidenceDocumentSchema,
  EvidenceExcerptSchema,
  EvidencePacketSchema,
  assessSourceIndependence,
  contentHash,
  gateRetrievalUrl,
  type EvidenceDocument,
  type EvidenceExcerpt,
  type EvidencePacket,
  type EvidenceSufficiency,
  type ResearchPlan,
  type ResearchQuery,
  type ResearchResult,
  type SourceClass,
} from "@signal/domain";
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
  /** Explicit degraded research path (disabled provider, budget, etc.). */
  forceDegraded?: boolean;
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

function isConflictOrientedQuery(query: ResearchQuery): boolean {
  return /conflict|disput|deny|contradict|critic|skeptic|counter|rebut/i.test(
    `${query.objective} ${query.text}`,
  );
}

function isHistoricalQuery(query: ResearchQuery): boolean {
  return /historical|previous|context|prior/i.test(
    `${query.objective} ${query.text}`,
  );
}

/**
 * Require textual markers of disagreement — query intent alone is insufficient.
 */
const DISAGREEMENT_MARKERS =
  /\b(deny|denies|denied|dispute|disputes|disputed|contradict|contradicts|contradicted|rebut|rebuts|refute|refutes|false|incorrect|misleading|skeptic|skepticism|however|nevertheless|critics?\s+say|on\s+the\s+other\s+hand|disagree|disagrees|disagreement|warning\s+it\s+risks|others\s+warned|split\s+on)\b/i;

export function excerptShowsDisagreement(text: string): boolean {
  return DISAGREEMENT_MARKERS.test(text);
}

/**
 * Coverage completeness ≠ factual verification.
 * Retrieval alone never yields "sufficient" — max "partial" until claim verification.
 * Document count / publisher diversity alone do not imply evidentiary support.
 */
export function assessSufficiency(input: {
  documents: EvidenceDocument[];
  excerpts: EvidenceExcerpt[];
  primarySourceCoverage: boolean;
  independentNonSyndicateCount: number;
  degraded: boolean;
}): EvidenceSufficiency {
  if (input.degraded && input.documents.length === 0) return "degraded";
  if (input.documents.length === 0) return "insufficient";

  const hasSubstance = input.excerpts.some((e) => e.text.trim().length >= 40);
  const coverageComplete =
    input.primarySourceCoverage &&
    input.independentNonSyndicateCount >= 2 &&
    hasSubstance &&
    input.documents.length >= 2;

  // Conservative: coverage-complete retrieval is still only "partial" —
  // factual verification is Agent 4/5 claim-verification territory.
  if (coverageComplete || input.documents.length >= 1) {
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
  let counterevidenceQueries = 0;

  const syndicateGroups = new Map<string, string[]>();

  for (const record of input.queryRecords) {
    queriesExecuted.push({
      id: record.query.id,
      text: record.query.text,
      objective: record.query.objective,
      resultCount: record.results.length,
    });
    if (isConflictOrientedQuery(record.query)) counterevidenceQueries += 1;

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
      const syn = fixtureMeta?.syndicateFingerprint ?? undefined;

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

        const line = `${doc.publisher}: ${snippet.slice(0, 240)}`;
        // Preserve objective via queriesExecuted; only mark conflicting when
        // the excerpt itself shows disagreement — not merely because the
        // query sought counterevidence.
        if (excerptShowsDisagreement(snippet)) {
          conflictingEvidence.push(line);
        } else if (isHistoricalQuery(record.query)) {
          historicalContext.push(line);
        } else {
          supportingEvidence.push(line);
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

  independenceNotes.push(
    "Publisher count reflects coverage diversity, not verified factual corroboration.",
  );

  // Collapse syndicated / near-duplicate / same-publisher rows — hostname
  // diversity alone previously inflated independentSourceCount.
  const independence = assessSourceIndependence(
    documents.map((d) => ({
      publisher: d.publisher,
      url: d.url,
      title: d.title,
      snippet: excerpts.find((e) => e.sourceDocumentId === d.id)?.text,
      syndicateFingerprint: d.syndicateFingerprint,
      contentFingerprint: d.contentFingerprint,
    })),
  );
  independenceNotes.push(...independence.notes);

  const primarySourceCoverage = documents.some((d) => d.sourceClass === "primary");
  const independentSourceCount = independence.independentCount;
  const degraded =
    Boolean(input.forceDegraded) ||
    (blockedCount > 0 && documents.length === 0);

  if (!primarySourceCoverage && documents.length > 0) {
    unresolvedQuestions.push("Primary-source document not retrieved.");
  }
  if (independentSourceCount < 2 && documents.length > 0) {
    unresolvedQuestions.push(
      "Fewer than two independent source groups identified.",
    );
  }
  if (
    counterevidenceQueries > 0 &&
    conflictingEvidence.length === 0 &&
    input.plan.seekCounterevidence
  ) {
    unresolvedQuestions.push(
      "Counterevidence queries ran but no textual disagreement markers were found; disagreement may still exist.",
    );
  }
  if (documents.length > 0) {
    unresolvedQuestions.push(
      "Coverage completeness is not factual verification — claims require claim-verification workflow.",
    );
  }

  const sufficiency = assessSufficiency({
    documents,
    excerpts,
    primarySourceCoverage,
    independentNonSyndicateCount: independentSourceCount,
    degraded,
  });

  let coverageLabel: EvidencePacket["coverageLabel"] = "discovery_only";
  const allFixture =
    documents.length > 0 &&
    documents.every((d) => d.provider === "fixture");

  if (allFixture) {
    coverageLabel = "fixture";
  } else if (documents.length > 0) {
    // Never fully_researched from retrieval alone — needs evidence-quality /
    // verification beyond publisher counts.
    coverageLabel = "partial_research";
  } else if (degraded) {
    coverageLabel = "discovery_only";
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
