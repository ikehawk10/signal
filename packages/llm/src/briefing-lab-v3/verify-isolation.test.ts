/**
 * Regression tests for claim-isolated semantic assessment, full-body verify,
 * corroboration via independently supported sources, and fail-closed ID matching.
 * Exercises actual assessor request construction — not only mock verdict overrides.
 */
import { describe, expect, it } from "vitest";
import {
  EvidencePacketSchema,
  LabV3EvidenceDossierSchema,
} from "@signal/domain";
import {
  MockSemanticClaimAssessor,
  assessNarrativeLedgerCoverage,
  type SemanticClaimAssessor,
  type SemanticClaimAssessment,
} from "../briefing-lab-v2/semantic.js";
import {
  assessCorroborationFromIndependentSources,
  chunkTextForSemanticVerify,
  verifyClaimsAgainstCitedEvidence,
  verifyHeadlineBodySemantically,
} from "./index.js";
import {
  REUTERS_CORR_URL,
  WARREN_QUESTIONING_BODY,
  WARREN_QUESTIONING_URL,
  nvidiaCardAndSlate,
} from "./fixtures.js";

const REUTERS_EXCERPT =
  "Reuters: Nvidia CEO Jensen Huang told a U.S. Senate hearing he believes computers with Nvidia chips are being smuggled.";

function dossierWithWarrenAndReuters() {
  return LabV3EvidenceDossierSchema.parse({
    storyId: nvidiaCardAndSlate().card.id,
    briefFingerprint: "isolation",
    documents: [
      {
        id: "doc_warren_q",
        url: WARREN_QUESTIONING_URL,
        title: "Warren Questioning of NVIDIA CEO Jensen Huang",
        publisher: "Senate Banking Committee",
        sourceClass: "primary",
        independenceGroup: "banking.senate.gov",
        domainFamily: "us_senate",
        excerpt: WARREN_QUESTIONING_BODY,
        quotations: [],
        provenance: "extracted_retained",
        questionIds: ["q_primary_document"],
      },
      {
        id: "doc_reuters",
        url: REUTERS_CORR_URL,
        title: "Independent Reuters corroboration",
        publisher: "Reuters",
        sourceClass: "secondary",
        independenceGroup: "reuters",
        domainFamily: "reuters",
        excerpt: REUTERS_EXCERPT,
        quotations: [],
        provenance: "packet_intake",
        questionIds: ["q_independent_corroboration"],
      },
      {
        id: "doc_irrelevant_primary",
        url: "https://www.banking.senate.gov/newsroom/minority/unrelated-calendar-notice",
        title: "Committee calendar notice",
        publisher: "Senate Banking Committee",
        sourceClass: "primary",
        independenceGroup: "banking.senate.gov",
        domainFamily: "us_senate",
        excerpt:
          "The committee will meet next Tuesday to discuss the legislative calendar and markup schedule only.",
        quotations: [],
        provenance: "packet_intake",
        questionIds: [],
      },
    ],
    unresolvedQuestions: [],
    contradictions: [],
    gaps: [],
    usableEvidence: true,
    meaningfulSupportedEvidence: true,
    diversitySatisfied: true,
    domainFamilies: ["us_senate", "reuters"],
    independenceGroups: ["banking.senate.gov", "reuters"],
    researchNotes: [],
  });
}

function packetFromDossier(dossier: ReturnType<typeof dossierWithWarrenAndReuters>) {
  const now = new Date().toISOString();
  return EvidencePacketSchema.parse({
    packetId: "pkt_isolation",
    eventId: dossier.storyId,
    createdAt: now,
    sufficiency: "partial",
    coverageLabel: "partial_research",
    primarySourceCoverage: true,
    independentSourceCount: 2,
    supportingEvidence: [],
    conflictingEvidence: [],
    unresolvedQuestions: [],
    documents: dossier.documents.map((d) => ({
      id: d.id,
      url: d.url,
      title: d.title,
      publisher: d.publisher,
      retrievedAt: now,
      sourceClass: d.sourceClass as "primary" | "secondary",
      independenceGroup: d.independenceGroup,
      coverageMode: "extended_excerpt" as const,
    })),
    excerpts: dossier.documents.map((d, i) => ({
      id: `ex_${i}`,
      sourceDocumentId: d.id,
      text: d.excerpt,
      retrievedAt: now,
    })),
  });
}

/** Records every assess() request for construction assertions. */
class RecordingAssessor implements SemanticClaimAssessor {
  readonly requests: Array<{
    claims: Array<{ id: string; text: string; sourceIds: string[] }>;
    excerpts: Array<{ sourceDocumentId: string; text: string }>;
  }> = [];
  constructor(private readonly inner: SemanticClaimAssessor) {}
  async assess(input: {
    claims: Array<{ id: string; text: string; sourceIds: string[] }>;
    excerpts: Array<{ sourceDocumentId: string; text: string }>;
  }): Promise<SemanticClaimAssessment[]> {
    this.requests.push({
      claims: input.claims.map((c) => ({
        id: c.id,
        text: c.text,
        sourceIds: [...c.sourceIds],
      })),
      excerpts: input.excerpts.map((e) => ({
        sourceDocumentId: e.sourceDocumentId,
        text: e.text,
      })),
    });
    return this.inner.assess(input);
  }
}

describe("Lab V3 claim-isolated semantic assessment", () => {
  it("rejects a true claim with incorrect citation when support exists elsewhere", async () => {
    const dossier = dossierWithWarrenAndReuters();
    const recorder = new RecordingAssessor(new MockSemanticClaimAssessor());
    const draft = {
      headline: REUTERS_EXCERPT.slice(0, 80),
      headlineRewritten: true,
      body: REUTERS_EXCERPT,
      uncertaintyNotes: [],
      claims: [
        {
          id: "c_wrong_cite",
          text: REUTERS_EXCERPT,
          consequential: true,
          // Wrong citation: warren page does not carry the Reuters wire wording.
          sourceIds: ["doc_warren_q"],
          uncertain: false,
        },
      ],
      narrowedScope: true,
    };

    const result = await verifyClaimsAgainstCitedEvidence({
      draft,
      dossier,
      assessor: recorder,
    });

    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes("c_wrong_cite"))).toBe(true);

    // Request construction: only the cited (wrong) doc is provided — not reuters.
    expect(result.assessRequests).toHaveLength(1);
    const req = result.assessRequests[0]!;
    expect(req.claims[0]!.sourceIds).toEqual(["doc_warren_q"]);
    expect(req.excerpts.map((e) => e.sourceDocumentId)).toEqual([
      "doc_warren_q",
    ]);
    expect(
      req.excerpts.some((e) => e.sourceDocumentId === "doc_reuters"),
    ).toBe(false);

    // Same claim correctly cited must pass.
    const ok = await verifyClaimsAgainstCitedEvidence({
      draft: {
        ...draft,
        claims: [
          {
            id: "c_right_cite",
            text: REUTERS_EXCERPT,
            consequential: true,
            sourceIds: ["doc_reuters"],
            uncertain: false,
          },
        ],
      },
      dossier,
      assessor: new MockSemanticClaimAssessor(),
    });
    expect(ok.ok).toBe(true);
  });

  it("establishes corroboration only from independently supported sources", async () => {
    const dossier = dossierWithWarrenAndReuters();
    const packet = packetFromDossier(dossier);
    const assessor = new MockSemanticClaimAssessor();

    // Cite reuters (supports) + irrelevant primary (does not) — must not count as multi_independent.
    const weak = await assessCorroborationFromIndependentSources({
      claim: {
        id: "c1",
        text: REUTERS_EXCERPT,
        sourceIds: ["doc_reuters", "doc_irrelevant_primary"],
        consequential: true,
      },
      dossier,
      packet,
      assessor,
    });
    expect(weak.supportingSourceIds).toEqual(["doc_reuters"]);
    expect(weak.mode).not.toBe("multi_independent");

    // Cite warren belief span + reuters wire — both independently support a shared belief claim.
    const belief =
      "Huang stated he believes computers with Nvidia chips are being smuggled";
    const strong = await assessCorroborationFromIndependentSources({
      claim: {
        id: "c2",
        text: belief,
        sourceIds: ["doc_warren_q", "doc_reuters"],
        consequential: true,
      },
      dossier,
      packet,
      assessor,
    });
    expect(strong.supportingSourceIds.length).toBeGreaterThanOrEqual(1);
    // reuters excerpt contains "believes computers with Nvidia chips are being smuggled"
    // warren contains the belief quotation — both should support the shorter belief claim.
    if (strong.supportingSourceIds.length >= 2) {
      expect(strong.mode).toBe("multi_independent");
      expect(strong.independentGroupIds.length).toBeGreaterThanOrEqual(2);
    } else {
      // At least corroboration must not invent multi_independent from citation count alone.
      expect(strong.mode).not.toBe("multi_independent");
    }
  });

  it("verifies the entire body without silent 1200-char truncation", async () => {
    const dossier = dossierWithWarrenAndReuters();
    const filler = `${REUTERS_EXCERPT} `;
    // Build a body > 1200 chars that stays supported, then append an unsupported tail.
    let supportedPrefix = "";
    while (supportedPrefix.length < 1300) {
      supportedPrefix += filler;
    }
    const unsupportedTail =
      "Completely fabricated closing assertion: alien regulators confirmed Mars diversion of every Nvidia wafer yesterday.";
    const body = `${supportedPrefix.trim()} ${unsupportedTail}`;
    expect(body.length).toBeGreaterThan(1200);

    const chunks = chunkTextForSemanticVerify(body);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.some((c) => /alien regulators/i.test(c))).toBe(true);
    // Full article coverage: joined chunks preserve the tail (no silent drop).
    expect(chunks.join(" ")).toMatch(/alien regulators/i);

    const recorder = new RecordingAssessor(
      new MockSemanticClaimAssessor((text) =>
        /alien regulators/i.test(text) ? "insufficient" : null,
      ),
    );
    const result = await verifyHeadlineBodySemantically({
      draft: {
        headline: REUTERS_EXCERPT.slice(0, 72),
        headlineRewritten: true,
        body,
        uncertaintyNotes: [],
        claims: [
          {
            id: "c1",
            text: REUTERS_EXCERPT,
            consequential: true,
            sourceIds: ["doc_reuters"],
            uncertain: false,
          },
        ],
        narrowedScope: true,
      },
      dossier,
      assessor: recorder,
    });

    expect(result.bodyChunkCount).toBe(chunks.length);
    expect(result.ok).toBe(false);
    expect(
      result.errors.some((e) => /body_chunk_.*semantic_/.test(e)),
    ).toBe(true);
    // Provider request construction must include a body-chunk call with the tail.
    const bodyReqs = recorder.requests.filter((r) =>
      r.claims[0]?.id.startsWith("__body_chunk_"),
    );
    expect(bodyReqs.length).toBe(chunks.length);
    expect(
      bodyReqs.some((r) => /alien regulators/i.test(r.claims[0]?.text ?? "")),
    ).toBe(true);
  });

  it("fails closed when narrative assessment IDs are missing (no positional fallback)", async () => {
    const positionalLiar: SemanticClaimAssessor = {
      async assess(input) {
        // Return supported outcomes but with WRONG claimIds — positional match must not apply.
        return input.claims.map((c, i) => ({
          claimId: `wrong_id_${i}`,
          claimText: c.text,
          outcome: "supported" as const,
          lexicalOk: true,
          rationale: "mislabeled_on_purpose",
          method: "mock_semantic" as const,
        }));
      },
    };

    const coverage = await assessNarrativeLedgerCoverage({
      body: "Huang stated he believes computers with Nvidia chips are being smuggled according to the hearing record.",
      claimLedger: [
        {
          text: "Huang stated he believes computers with Nvidia chips are being smuggled",
          consequential: true,
        },
      ],
      assessor: positionalLiar,
      requireAssessor: true,
    });

    expect(coverage.covered).toBe(false);
    expect(coverage.unsupported.length + coverage.missing.length).toBeGreaterThan(
      0,
    );
  });
});
