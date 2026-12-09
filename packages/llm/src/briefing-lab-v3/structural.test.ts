/**
 * STRUCTURAL tests for Lab V3 — mocked providers only; $0 offline.
 * These assert pipeline mechanics (diversity gate, retention, handoffs, gates).
 * They do NOT claim editorial quality. See editorial-eval.ollama.test.ts for
 * unpaid local-model editorial attempts (non-CI quality claims).
 */
import { describe, expect, it } from "vitest";
import {
  LabV3EvidenceDossierSchema,
  LabV3ResearchBriefSchema,
  type LabV3EvidenceDossier,
} from "@signal/domain";
import { FixtureResearchProvider } from "../research/providers/fixture.js";
import { MockContentExtractAdapter } from "../briefing-lab-v2/extract.js";
import { MockSemanticClaimAssessor } from "../briefing-lab-v2/semantic.js";
import type { LabV2AgentTurn } from "../briefing-lab-v2/agent.js";
import {
  assertDraftGroundedInDossier,
  buildFrozenDossierFromArtifact,
  buildLabV3EvidenceDossier,
  buildLabV3ResearchBrief,
  createScriptedV3Researcher,
  createStructuralJournalist,
  LabV3StageBudgetTracker,
  loadNvidiaArtifactFixtures,
  runLabV3Pipeline,
  runLabV3ResearchStage,
  lexicalDraftDiagnostics,
  verifyClaimsAgainstCitedEvidence,
  verifyHeadlineBodySemantically,
} from "./index.js";
import {
  BANKS_RELEASE_URL,
  REUTERS_CORR_URL,
  WARREN_OPENING_URL,
  WARREN_QUESTIONING_BODY,
  WARREN_QUESTIONING_URL,
  nvidiaCardAndSlate,
  nvidiaExtractFixtures,
  nvidiaFixtureDocuments,
} from "./fixtures.js";

function scriptedPost38LikeTurns(): LabV2AgentTurn[] {
  // Mirrors post38 shape: senate search → extract questioning → intake opening
  // (questioning may be dropped from packet) → early stop(hold) with remQ left.
  return [
    {
      tool: "propose_questions",
      args: {
        questions: [
          {
            id: "hearing_record",
            text: "What primary hearing record establishes Huang's smuggling remarks?",
            intent: "primary_document",
            successCriteria: "Senate page with attributable wording.",
            domainHints: ["senate.gov"],
            weight: 1,
          },
          {
            id: "diversion_evidence",
            text: "What independent reporting corroborates diversion or the hearing exchange?",
            intent: "independent_corroboration",
            successCriteria: "Non-senate independence group with concrete facts.",
            domainHints: ["reuters.com"],
            weight: 0.9,
          },
        ],
      },
    },
    {
      tool: "search_web",
      args: {
        query: "Huang Warren Senate smuggling nvidia",
        questionIds: ["hearing_record"],
        includeDomains: ["senate.gov", "congress.gov"],
        excludeDomains: [],
        maxResults: 5,
      },
    },
    {
      tool: "extract_content",
      args: {
        url: WARREN_QUESTIONING_URL,
        questionIds: ["hearing_record"],
        maxChars: 8000,
      },
    },
    {
      tool: "extract_content",
      args: {
        url: WARREN_OPENING_URL,
        questionIds: ["hearing_record"],
        maxChars: 8000,
      },
    },
    {
      tool: "rank_and_intake",
      args: {
        // Intentionally omit questioning URL from intake to mimic post38 drop.
        candidateIds: ["__ALL__"],
        slotPolicy: { reservePrimary: 1, reserveIndependent: 1, maxTotal: 2 },
      },
    },
    {
      tool: "stop",
      args: {
        decision: "hold",
        rationale: "post38-like early hold with open corr and remQ",
        unresolvedQuestionIds: ["hearing_record", "diversion_evidence"],
      },
    },
    // After diversity force-continue, allow a press search then stop again.
    {
      tool: "search_web",
      args: {
        query: "Huang nvidia smuggling independent corroboration",
        questionIds: ["diversion_evidence"],
        includeDomains: ["reuters.com", "apnews.com"],
        excludeDomains: ["senate.gov"],
        maxResults: 5,
      },
    },
    {
      tool: "extract_content",
      args: {
        url: REUTERS_CORR_URL,
        questionIds: ["diversion_evidence"],
        maxChars: 8000,
      },
    },
    {
      tool: "rank_and_intake",
      args: {
        candidateIds: ["__ALL__"],
        slotPolicy: { reservePrimary: 1, reserveIndependent: 2, maxTotal: 4 },
      },
    },
    {
      tool: "stop",
      args: {
        decision: "complete",
        rationale: "research frozen after diversity attempt",
        unresolvedQuestionIds: [],
      },
    },
  ];
}

function frozenPost38DossierPartial(): LabV3EvidenceDossier {
  return LabV3EvidenceDossierSchema.parse({
    storyId: nvidiaCardAndSlate().card.id,
    briefFingerprint: "post38fix",
    documents: [
      {
        id: "doc_opening",
        url: WARREN_OPENING_URL,
        title: "Warren Opening Statement at Jensen Huang Hearing",
        publisher: "Senate Banking Committee",
        sourceClass: "primary",
        independenceGroup: "banking.senate.gov",
        domainFamily: "us_senate",
        excerpt:
          "Opening statement for AI export-controls hearing with Nvidia CEO Jensen Huang before the Senate Banking Committee.",
        quotations: [],
        provenance: "packet_intake",
        questionIds: ["q_primary_document"],
      },
      {
        id: "doc_banks",
        url: BANKS_RELEASE_URL,
        title: "Sen. Banks Presses NVIDIA CEO",
        publisher: "Office of Sen. Banks",
        sourceClass: "primary",
        independenceGroup: "banks.senate.gov",
        domainFamily: "us_senate",
        excerpt:
          "Sen. Banks pressed Nvidia CEO Jensen Huang on AI export controls at a Senate hearing.",
        quotations: [],
        provenance: "packet_intake",
        questionIds: ["q_primary_document"],
      },
      {
        id: "doc_warren_questioning_retained",
        url: WARREN_QUESTIONING_URL,
        title: "Warren Questioning of NVIDIA CEO Jensen Huang",
        publisher: "Senate Banking Committee",
        sourceClass: "primary",
        independenceGroup: "banking.senate.gov",
        domainFamily: "us_senate",
        excerpt: WARREN_QUESTIONING_BODY,
        quotations: [
          "Huang stated he believes computers with Nvidia chips are being smuggled",
        ],
        provenance: "extracted_retained",
        questionIds: ["q_primary_document"],
      },
    ],
    unresolvedQuestions: [
      {
        id: "q_independent_corroboration",
        intent: "independent_corroboration",
        status: "open",
        text: "Independent corroboration still open",
      },
    ],
    contradictions: [],
    gaps: ["independent_corroboration:open"],
    usableEvidence: true,
    meaningfulSupportedEvidence: true,
    diversitySatisfied: false,
    domainFamilies: ["us_senate"],
    independenceGroups: ["banking.senate.gov", "banks.senate.gov"],
    researchNotes: ["post38_replay_fixture"],
  });
}

describe("Lab V3 STRUCTURAL — scope brief", () => {
  it("builds a durable research brief with diversity obligations", () => {
    const { card, slateItem } = nvidiaCardAndSlate();
    const brief = buildLabV3ResearchBrief({ card, slateItem });
    expect(brief.objectives.length).toBeGreaterThanOrEqual(3);
    expect(
      brief.objectives.some((o) => o.intent === "primary_document"),
    ).toBe(true);
    expect(
      brief.objectives.some((o) => o.intent === "independent_corroboration"),
    ).toBe(true);
    expect(brief.diversity.minDistinctDomainFamilies).toBe(2);
    expect(brief.stopRules.requireDiversityBeforeExit).toBe(true);
    expect(() => LabV3ResearchBriefSchema.parse(brief)).not.toThrow();
  });
});

describe("Lab V3 STRUCTURAL — diversity gate + retention (post38 replay)", () => {
  it("blocks premature research exit and retains extracted-but-dropped docs", async () => {
    const { card, slateItem } = nvidiaCardAndSlate();
    const brief = buildLabV3ResearchBrief({ card, slateItem });
    const provider = new FixtureResearchProvider({
      documents: nvidiaFixtureDocuments,
      costPerQueryUsd: 0,
    });
    const extract = new MockContentExtractAdapter(nvidiaExtractFixtures, {
      defaultCostUsd: 0,
    });
    const research = await runLabV3ResearchStage({
      card,
      slateItem,
      brief,
      provider,
      director: createScriptedV3Researcher(scriptedPost38LikeTurns()),
      extractAdapter: extract,
      allowPaidSearch: false,
      allowPaidExtract: false,
      maxQueries: 4,
      maxToolCalls: 10,
      maxExtracts: 3,
    });

    expect(research.forcedContinueCount).toBeGreaterThanOrEqual(1);
    expect(
      research.notes.some((n) => n.startsWith("research_exit_blocked:")),
    ).toBe(true);
    expect(research.diversityAttempted).toBe(true);

    const dossier = buildLabV3EvidenceDossier({
      brief,
      state: research.state,
      retainedExtracts: research.retainedExtracts,
      researchNotes: research.notes,
    });
    const retained = dossier.documents.filter(
      (d) => d.provenance === "extracted_retained",
    );
    // Warren questioning page must survive even if intake skipped it.
    const hasQuestioning =
      dossier.documents.some((d) => d.url.includes("warren-questioning")) ||
      retained.some((d) => d.url.includes("warren-questioning"));
    expect(hasQuestioning).toBe(true);
    expect(dossier.usableEvidence).toBe(true);
  });
});

describe("Lab V3 STRUCTURAL — evidence scenarios via frozen dossiers", () => {
  const { card, slateItem } = nvidiaCardAndSlate();
  const brief = buildLabV3ResearchBrief({ card, slateItem });
  const provider = new FixtureResearchProvider({ documents: [] });

  it("complete evidence: journalism runs and structural draft is grounded", async () => {
    const dossier = LabV3EvidenceDossierSchema.parse({
      ...frozenPost38DossierPartial(),
      documents: [
        ...frozenPost38DossierPartial().documents,
        {
          id: "doc_reuters",
          url: REUTERS_CORR_URL,
          title: "Independent Reuters corroboration",
          publisher: "Reuters",
          sourceClass: "secondary",
          independenceGroup: "reuters",
          domainFamily: "reuters",
          excerpt:
            "Reuters: Nvidia CEO Jensen Huang told a U.S. Senate hearing he believes computers with Nvidia chips are being smuggled.",
          quotations: [],
          provenance: "packet_intake",
          questionIds: ["q_independent_corroboration"],
        },
      ],
      diversitySatisfied: true,
      domainFamilies: ["us_senate", "reuters"],
      meaningfulSupportedEvidence: true,
      usableEvidence: true,
      gaps: [],
    });
    const result = await runLabV3Pipeline({
      card,
      slateItem,
      provider,
      director: createScriptedV3Researcher([
        {
          tool: "stop",
          args: { decision: "hold", rationale: "unused", unresolvedQuestionIds: [] },
        },
      ]),
      journalist: createStructuralJournalist(),
      semanticAssessor: new MockSemanticClaimAssessor(),
      dossierOverride: dossier,
      briefOverride: brief,
    });
    expect(result.stageTrace.some((s) => s.stage === "journalism" && s.ok)).toBe(
      true,
    );
    expect(result.draft).not.toBeNull();
    expect(assertDraftGroundedInDossier(result.draft!, dossier).ok).toBe(true);
    // Journalism is independent of researcher stop — override skipped research.
    expect(
      result.stageTrace.find((s) => s.stage === "research")?.notes,
    ).toContain("skipped:dossier_override");
  });

  it("incomplete-but-meaningful evidence: still attempts journalism", async () => {
    const dossier = frozenPost38DossierPartial();
    const result = await runLabV3Pipeline({
      card,
      slateItem,
      provider,
      director: createScriptedV3Researcher([]),
      journalist: createStructuralJournalist(),
      semanticAssessor: new MockSemanticClaimAssessor(),
      dossierOverride: dossier,
      briefOverride: brief,
    });
    const journalism = result.stageTrace.find((s) => s.stage === "journalism");
    expect(journalism).toBeDefined();
    expect(journalism!.notes).not.toContain(
      "skipped:no_meaningful_supported_evidence",
    );
    expect(result.draft?.narrowedScope || result.draft?.headlineRewritten).toBe(
      true,
    );
  });

  it("contradictory evidence: dossier carries contradictions; draft remains grounded", async () => {
    const dossier = LabV3EvidenceDossierSchema.parse({
      ...frozenPost38DossierPartial(),
      contradictions: [
        "Opening materials emphasize export-control risk; no regulatory finding of diversion is present.",
      ],
      meaningfulSupportedEvidence: true,
    });
    const result = await runLabV3Pipeline({
      card,
      slateItem,
      provider,
      director: createScriptedV3Researcher([]),
      journalist: createStructuralJournalist(),
      semanticAssessor: new MockSemanticClaimAssessor(),
      dossierOverride: dossier,
      briefOverride: brief,
    });
    expect(result.dossier?.contradictions.length).toBeGreaterThan(0);
    expect(result.draft).not.toBeNull();
    expect(
      assertDraftGroundedInDossier(result.draft!, result.dossier!).ok,
    ).toBe(true);
  });

  it("insufficient evidence: skips journalism and HOLDs", async () => {
    const dossier = LabV3EvidenceDossierSchema.parse({
      storyId: card.id,
      briefFingerprint: "empty",
      documents: [],
      unresolvedQuestions: [],
      contradictions: [],
      gaps: ["no_docs"],
      usableEvidence: false,
      meaningfulSupportedEvidence: false,
      diversitySatisfied: false,
      domainFamilies: [],
      independenceGroups: [],
      researchNotes: [],
    });
    const result = await runLabV3Pipeline({
      card,
      slateItem,
      provider,
      director: createScriptedV3Researcher([]),
      journalist: createStructuralJournalist(),
      semanticAssessor: new MockSemanticClaimAssessor(),
      dossierOverride: dossier,
      briefOverride: brief,
    });
    expect(result.held).toBe(true);
    expect(result.draft).toBeNull();
    expect(
      result.stageTrace.find((s) => s.stage === "journalism")?.notes,
    ).toContain("skipped:no_meaningful_supported_evidence");
  });

  it("rejects consequential claims that use uncertainty as evidence", () => {
    const dossier = frozenPost38DossierPartial();
    const grounded = assertDraftGroundedInDossier(
      {
        headline: "Uncertain claim",
        headlineRewritten: true,
        body: "Something happened according to unnamed certainty. Second sentence confirms structure.",
        uncertaintyNotes: ["everything uncertain"],
        claims: [
          {
            id: "c_bad",
            text: "Consequential claim",
            consequential: true,
            sourceIds: ["not_in_dossier"],
            uncertain: true,
          },
        ],
        narrowedScope: true,
      },
      dossier,
    );
    expect(grounded.ok).toBe(false);
    expect(grounded.errors.some((e) => e.startsWith("claim_unknown_source"))).toBe(
      true,
    );
  });

  it("semantically verifies headline/body/claims; lexical is diagnostic only", async () => {
    const dossier = LabV3EvidenceDossierSchema.parse({
      ...frozenPost38DossierPartial(),
      documents: [
        ...frozenPost38DossierPartial().documents,
        {
          id: "doc_reuters",
          url: REUTERS_CORR_URL,
          title: "Independent Reuters corroboration",
          publisher: "Reuters",
          sourceClass: "secondary",
          independenceGroup: "reuters",
          domainFamily: "reuters",
          excerpt:
            "Reuters: Nvidia CEO Jensen Huang told a U.S. Senate hearing he believes computers with Nvidia chips are being smuggled.",
          quotations: [],
          provenance: "packet_intake",
          questionIds: ["q_independent_corroboration"],
        },
      ],
    });
    const excerpt =
      "Reuters: Nvidia CEO Jensen Huang told a U.S. Senate hearing he believes computers with Nvidia chips are being smuggled.";
    const okDraft = {
      headline: excerpt.slice(0, 96),
      headlineRewritten: true,
      body: `${excerpt} Senate Banking materials identify the hearing venue and retain related primary records.`,
      uncertaintyNotes: ["Hearing calendar date not established in dossier"],
      claims: [
        {
          id: "c1",
          text: excerpt,
          consequential: true,
          sourceIds: ["doc_reuters"],
          uncertain: false,
        },
      ],
      narrowedScope: true,
    };
    const assessor = new MockSemanticClaimAssessor();
    const claims = await verifyClaimsAgainstCitedEvidence({
      draft: okDraft,
      dossier,
      assessor,
    });
    expect(claims.ok).toBe(true);
    const hb = await verifyHeadlineBodySemantically({
      draft: okDraft,
      dossier,
      assessor,
    });
    expect(hb.ok).toBe(true);
    expect(hb.headlineSupported).toBe(true);
    expect(hb.bodySupported).toBe(true);

    const lexical = lexicalDraftDiagnostics(okDraft, dossier);
    expect(lexical.notes.some((n) => n.startsWith("lexical_diag:"))).toBe(true);

    const snippetOnly = LabV3EvidenceDossierSchema.parse({
      ...dossier,
      documents: [
        {
          id: "doc_snip",
          url: "https://example.com/cand",
          title: "Candidate only",
          publisher: "Web",
          sourceClass: "secondary",
          independenceGroup: "web",
          domainFamily: "other",
          excerpt: "Huang smuggling chips Senate hearing Nvidia",
          quotations: [],
          provenance: "candidate_snippet",
          questionIds: [],
        },
      ],
    });
    const bypass = await verifyClaimsAgainstCitedEvidence({
      draft: {
        headline: "Huang smuggling chips Senate hearing Nvidia",
        headlineRewritten: true,
        body: "Huang smuggling chips Senate hearing Nvidia candidate text only.",
        uncertaintyNotes: ["guess"],
        claims: [
          {
            id: "c_snip",
            text: "Huang smuggling chips",
            consequential: true,
            sourceIds: ["doc_snip"],
            uncertain: false,
          },
        ],
        narrowedScope: true,
      },
      dossier: snippetOnly,
      assessor,
    });
    expect(bypass.ok).toBe(false);
    expect(bypass.errors.some((e) => e.startsWith("claim_snippet_only"))).toBe(
      true,
    );
  });
});

describe("Lab V3 STRUCTURAL — frozen post37/post38 artifact replay", () => {
  it("loads sanitized excerpts from frozen artifact JSON", () => {
    const art = loadNvidiaArtifactFixtures();
    expect(art.storyId).toBe(nvidiaCardAndSlate().card.id);
    expect(art.post37.documents.length).toBeGreaterThanOrEqual(3);
    expect(art.post38.extractedRetained.length).toBeGreaterThanOrEqual(1);
    expect(
      art.post38.extractedRetained.some((d) =>
        d.url.includes("warren-questioning"),
      ),
    ).toBe(true);
    expect(art.source).toMatch(/lab-out-v2-single-6460-post3[78]/);
  });

  it("builds dossiers from post37 and post38 artifact checkpoints", async () => {
    const post37 = buildFrozenDossierFromArtifact("post37");
    const post38 = buildFrozenDossierFromArtifact("post38");
    expect(post37.documents.length).toBeGreaterThanOrEqual(3);
    expect(post38.documents.some((d) => d.url.includes("warren-questioning"))).toBe(
      true,
    );
    expect(post37.usableEvidence).toBe(true);

    const { card, slateItem } = nvidiaCardAndSlate();
    const brief = buildLabV3ResearchBrief({ card, slateItem });
    const result = await runLabV3Pipeline({
      card,
      slateItem,
      provider: new FixtureResearchProvider({ documents: [] }),
      director: createScriptedV3Researcher([]),
      journalist: createStructuralJournalist(),
      semanticAssessor: new MockSemanticClaimAssessor(),
      dossierOverride: post38,
      briefOverride: brief,
    });
    expect(result.stageTrace.some((s) => s.stage === "journalism")).toBe(true);
    expect(result.dossier?.documents.some((d) => d.excerpt.length > 80)).toBe(
      true,
    );
  });
});

describe("Lab V3 STRUCTURAL — stage budget reservations", () => {
  it("tracks spent separately from reserved and exhausts query budget", () => {
    const tracker = new LabV3StageBudgetTracker({
      scope: {
        maxToolCalls: 0,
        maxQueries: 0,
        maxExtracts: 0,
        maxDurationMs: 60_000,
        maxInferenceUsd: 0,
        reservedUsd: 0.01,
      },
      research: {
        maxToolCalls: 4,
        maxQueries: 1,
        maxExtracts: 1,
        maxDurationMs: 60_000,
        maxInferenceUsd: 0.05,
        reservedUsd: 0.1,
      },
      dossier: {
        maxToolCalls: 0,
        maxQueries: 0,
        maxExtracts: 0,
        maxDurationMs: 5_000,
        maxInferenceUsd: 0,
        reservedUsd: 0.01,
      },
      journalism: {
        maxToolCalls: 1,
        maxQueries: 0,
        maxExtracts: 0,
        maxDurationMs: 30_000,
        maxInferenceUsd: 0.05,
        reservedUsd: 0.08,
      },
      verification: {
        maxToolCalls: 1,
        maxQueries: 0,
        maxExtracts: 0,
        maxDurationMs: 30_000,
        maxInferenceUsd: 0.05,
        reservedUsd: 0.05,
      },
      edition: {
        maxToolCalls: 1,
        maxQueries: 0,
        maxExtracts: 0,
        maxDurationMs: 30_000,
        maxInferenceUsd: 0.02,
        reservedUsd: 0.05,
      },
    });
    tracker.start("research");
    expect(
      tracker.assertAllow("research", "search", { toolCall: true, query: true }),
    ).toBeNull();
    tracker.record("research", {
      kind: "search",
      usd: 0.01,
      toolCall: true,
      query: true,
    });
    expect(
      tracker.assertAllow("research", "search", { toolCall: true, query: true }),
    ).toMatch(/queries_exhausted/);
    tracker.record("research", { kind: "inference", usd: 0.02 });
    const snap = tracker.snapshot("research");
    expect(snap.spentUsd).toBe(0.03);
    expect(snap.reservedUsd).toBe(0.1);
    expect(snap.spentUsd).not.toBe(snap.reservedUsd);
    const totals = tracker.totals();
    expect(totals.reservedUsd).toBeGreaterThan(totals.spentUsd);
    expect(totals.spentUsd).toBe(0.03);
  });
});

describe("Lab V3 STRUCTURAL — V1/V2 coexistence contract", () => {
  it("exports researchEngine enum including v3 without removing v1/v2", async () => {
    const { LabResearchEngineSchema } = await import("@signal/domain");
    expect(LabResearchEngineSchema.options).toEqual(["v1", "v2", "v3"]);
  });
});
