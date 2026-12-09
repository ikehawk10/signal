/**
 * Budget-aware semantic assessor — every assess() reserves/settles/records.
 * Regression: multi-call verify consumes stage budget; next call blocked
 * before the underlying provider is invoked.
 */
import { describe, expect, it } from "vitest";
import { LAB_V3_DEFAULT_STAGE_BUDGETS } from "@signal/domain";
import {
  MockSemanticClaimAssessor,
  type SemanticClaimAssessor,
  type SemanticClaimAssessment,
} from "../briefing-lab-v2/semantic.js";
import { createBudgetAwareSemanticAssessor } from "./budget-aware-assessor.js";
import { LabV3StageBudgetTracker } from "./stage-budget.js";
import {
  assessCorroborationFromIndependentSources,
  verifyClaimsAgainstCitedEvidence,
} from "./verify.js";
import { LabV3EvidenceDossierSchema, EvidencePacketSchema } from "@signal/domain";
import {
  REUTERS_CORR_URL,
  WARREN_QUESTIONING_BODY,
  WARREN_QUESTIONING_URL,
  nvidiaCardAndSlate,
} from "./fixtures.js";

const REUTERS_EXCERPT =
  "Reuters: Nvidia CEO Jensen Huang told a U.S. Senate hearing he believes computers with Nvidia chips are being smuggled.";

class CountingAssessor implements SemanticClaimAssessor {
  providerInvocations = 0;
  constructor(private readonly inner: SemanticClaimAssessor) {}
  async assess(input: {
    claims: Array<{ id: string; text: string; sourceIds: string[] }>;
    excerpts: Array<{ sourceDocumentId: string; text: string }>;
  }): Promise<SemanticClaimAssessment[]> {
    this.providerInvocations += 1;
    return this.inner.assess(input);
  }
}

function miniDossier() {
  return LabV3EvidenceDossierSchema.parse({
    storyId: nvidiaCardAndSlate().card.id,
    briefFingerprint: "budget",
    documents: [
      {
        id: "doc_warren_q",
        url: WARREN_QUESTIONING_URL,
        title: "Warren Questioning",
        publisher: "Senate",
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
        title: "Reuters",
        publisher: "Reuters",
        sourceClass: "secondary",
        independenceGroup: "reuters",
        domainFamily: "reuters",
        excerpt: REUTERS_EXCERPT,
        quotations: [],
        provenance: "packet_intake",
        questionIds: ["q_independent_corroboration"],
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

describe("Lab V3 budget-aware semantic assessor", () => {
  it("blocks the next assess() before provider invocation after budget is consumed", async () => {
    const perCall = 0.001;
    const stageBudgets = new LabV3StageBudgetTracker({
      ...LAB_V3_DEFAULT_STAGE_BUDGETS,
      verification: {
        ...LAB_V3_DEFAULT_STAGE_BUDGETS.verification,
        maxInferenceUsd: perCall * 3,
        reservedUsd: 0.03,
        maxToolCalls: 20,
        maxDurationMs: 60_000,
        maxQueries: 0,
        maxExtracts: 0,
      },
    });
    const counting = new CountingAssessor(new MockSemanticClaimAssessor());
    const budgeted = createBudgetAwareSemanticAssessor({
      inner: counting,
      stage: "verification",
      stageBudgets,
      labelPrefix: "test_verify",
      offlineEstimateUsd: perCall,
    });

    const payload = {
      claims: [
        {
          id: "c1",
          text: REUTERS_EXCERPT,
          sourceIds: ["doc_reuters"],
        },
      ],
      excerpts: [
        { sourceDocumentId: "doc_reuters", text: REUTERS_EXCERPT },
      ],
    };

    await budgeted.assess(payload);
    await budgeted.assess(payload);
    await budgeted.assess(payload);
    expect(counting.providerInvocations).toBe(3);
    expect(budgeted.stats.callsCompleted).toBe(3);

    await expect(budgeted.assess(payload)).rejects.toThrow(
      /v3_assessor_budget_blocked/,
    );
    // Critical: provider must NOT have been invoked for the blocked call.
    expect(counting.providerInvocations).toBe(3);
    expect(budgeted.stats.callsBlocked).toBe(1);
    expect(budgeted.blocked).toBe(true);
  });

  it("applies the same per-call budget gate through claim-evidence + corroboration", async () => {
    const perCall = 0.001;
    // claim-evidence (1) + corroboration per source (2) = 3 calls; 4th would block.
    const stageBudgets = new LabV3StageBudgetTracker({
      ...LAB_V3_DEFAULT_STAGE_BUDGETS,
      verification: {
        ...LAB_V3_DEFAULT_STAGE_BUDGETS.verification,
        maxInferenceUsd: perCall * 3,
        reservedUsd: 0.03,
        maxToolCalls: 20,
        maxDurationMs: 60_000,
        maxQueries: 0,
        maxExtracts: 0,
      },
    });
    const counting = new CountingAssessor(new MockSemanticClaimAssessor());
    const budgeted = createBudgetAwareSemanticAssessor({
      inner: counting,
      stage: "verification",
      stageBudgets,
      labelPrefix: "test_corr",
      offlineEstimateUsd: perCall,
    });
    const dossier = miniDossier();
    const now = new Date().toISOString();
    const packet = EvidencePacketSchema.parse({
      packetId: "pkt",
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

    const draft = {
      headline: REUTERS_EXCERPT.slice(0, 64),
      headlineRewritten: true,
      body: REUTERS_EXCERPT,
      uncertaintyNotes: [],
      claims: [
        {
          id: "c1",
          text: REUTERS_EXCERPT,
          consequential: true,
          sourceIds: ["doc_reuters", "doc_warren_q"],
          uncertain: false,
        },
      ],
      narrowedScope: true,
    };

    await verifyClaimsAgainstCitedEvidence({
      draft,
      dossier,
      assessor: budgeted,
    });
    expect(counting.providerInvocations).toBe(1);

    await assessCorroborationFromIndependentSources({
      claim: {
        id: "c1",
        text: REUTERS_EXCERPT,
        sourceIds: ["doc_reuters", "doc_warren_q"],
        consequential: true,
      },
      dossier,
      packet,
      assessor: budgeted,
    });
    // 1 claim-evidence + 2 per-source corroboration = 3
    expect(counting.providerInvocations).toBe(3);

    // Next corroboration-style call must be blocked before provider.
    await expect(
      budgeted.assess({
        claims: [
          {
            id: "c1__extra",
            text: REUTERS_EXCERPT,
            sourceIds: ["doc_reuters"],
          },
        ],
        excerpts: [
          { sourceDocumentId: "doc_reuters", text: REUTERS_EXCERPT },
        ],
      }),
    ).rejects.toThrow(/v3_assessor_budget_blocked/);
    expect(counting.providerInvocations).toBe(3);
  });

  it("reconciles usage-ledger spend when the underlying provider throws", async () => {
    const { LabCombinedBudget } = await import("../briefing-lab-budget.js");
    const {
      resetCostLedgerForTests,
      recordSimulatedInferenceForTests,
      getUsageTotals,
    } = await import("../provider.js");
    const { buildSemanticAssessRequest } = await import(
      "../briefing-lab-v2/semantic.js"
    );
    resetCostLedgerForTests();

    const combined = new LabCombinedBudget(0.5);
    const stageBudgets = new LabV3StageBudgetTracker();
    stageBudgets.start("verification");

    const payload = {
      claims: [
        {
          id: "c_throw",
          text: REUTERS_EXCERPT,
          sourceIds: ["doc_reuters"],
        },
      ],
      excerpts: [
        { sourceDocumentId: "doc_reuters", text: REUTERS_EXCERPT },
      ],
    };
    const req = buildSemanticAssessRequest(payload);
    const reservedEst = combined.estimateInferenceReserve(req);
    expect(reservedEst).toBeGreaterThan(0.001);

    const throwing: SemanticClaimAssessor = {
      async assess() {
        recordSimulatedInferenceForTests({
          operation: "lab_v3_semantic_verify_throw",
          estimatedCostUsd: Number((reservedEst * 0.4).toFixed(6)),
          inputTokensEst: 400,
          outputTokensEst: 120,
        });
        throw new Error("provider_boom");
      },
    };

    const budgeted = createBudgetAwareSemanticAssessor({
      inner: throwing,
      stage: "verification",
      stageBudgets,
      combinedBudget: combined,
      labelPrefix: "throw_verify",
    });

    const before = getUsageTotals().spentUsd;
    await expect(budgeted.assess(payload)).rejects.toThrow(/provider_boom/);
    const after = getUsageTotals().spentUsd;
    expect(after).toBeGreaterThan(before);
    expect(budgeted.stats.callsThrown).toBe(1);
    expect(budgeted.stats.actualUsdTotal).toBeCloseTo(after - before, 6);
    expect(stageBudgets.snapshot("verification").inferenceUsd).toBeCloseTo(
      after - before,
      6,
    );
    // Reservation must be released even on throw.
    expect(combined.reservedUsdTotal()).toBe(0);
  });

  it("sizes combined reserves from serialized request content, not claim-count stubs", async () => {
    const { LabCombinedBudget } = await import("../briefing-lab-budget.js");
    const { resetCostLedgerForTests } = await import("../provider.js");
    const { buildSemanticAssessRequest } = await import(
      "../briefing-lab-v2/semantic.js"
    );
    resetCostLedgerForTests();
    const combined = new LabCombinedBudget(0.5);
    const payload = {
      claims: [
        {
          id: "c1",
          text: `${REUTERS_EXCERPT} ${WARREN_QUESTIONING_BODY}`,
          sourceIds: ["doc_reuters", "doc_warren_q"],
        },
      ],
      excerpts: [
        {
          sourceDocumentId: "doc_reuters",
          text: REUTERS_EXCERPT.repeat(3),
        },
        {
          sourceDocumentId: "doc_warren_q",
          text: WARREN_QUESTIONING_BODY,
        },
      ],
    };
    const full = combined.estimateInferenceReserve(
      buildSemanticAssessRequest(payload),
    );
    const abbreviated = combined.estimateInferenceReserve({
      system: "lab_v3_semantic_assess",
      user: JSON.stringify({
        claimCount: payload.claims.length,
        excerptCount: payload.excerpts.length,
        claimIds: payload.claims.map((c) => c.id),
      }),
      numPredict: 800,
    });
    expect(full).toBeGreaterThan(abbreviated);
  });
});
