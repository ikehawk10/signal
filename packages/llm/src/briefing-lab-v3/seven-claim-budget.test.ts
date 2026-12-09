/**
 * Unpaid representative 7-claim V3 integration under intended experiment config.
 * Simulated usage only — no paid OpenAI/Tavily calls. Combined ceiling $0.50.
 */
import { describe, expect, it, beforeEach } from "vitest";
import {
  LAB_V3_DEFAULT_STAGE_BUDGETS,
  LabV3EvidenceDossierSchema,
} from "@signal/domain";
import { LabCombinedBudget } from "../briefing-lab-budget.js";
import {
  MockSemanticClaimAssessor,
  buildSemanticAssessRequest,
  type SemanticClaimAssessor,
} from "../briefing-lab-v2/semantic.js";
import {
  getUsageTotals,
  recordSimulatedInferenceForTests,
  resetCostLedgerForTests,
} from "../provider.js";
import { FixtureResearchProvider } from "../research/providers/fixture.js";
import {
  createScriptedV3Researcher,
  LabV3StageBudgetTracker,
  runLabV3Pipeline,
  buildLabV3ResearchBrief,
} from "./index.js";
import {
  REUTERS_CORR_BODY,
  REUTERS_CORR_URL,
  WARREN_QUESTIONING_BODY,
  WARREN_QUESTIONING_URL,
  nvidiaCardAndSlate,
} from "./fixtures.js";

const COMBINED_CEILING_USD = 0.5;

/** Actual settle fraction vs conservative reserve (bounded output << numPredict). */
const ACTUAL_VS_RESERVE = 0.4;

function sevenClaimDossier() {
  return LabV3EvidenceDossierSchema.parse({
    storyId: nvidiaCardAndSlate().card.id,
    briefFingerprint: "seven_claim_budget",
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
        quotations: [
          "Huang stated he believes computers with Nvidia chips are being smuggled",
        ],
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
        excerpt: REUTERS_CORR_BODY,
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
    researchNotes: ["seven_claim_fixture"],
  });
}

/** Verbatim ≥48-char spans so MockSemanticClaimAssessor returns supported. */
function sevenClaims() {
  const warrenSpans = [
    "Senator Warren asked Jensen Huang whether computers with Nvidia chips are being smuggled",
    "Huang stated he believes computers with Nvidia chips are being smuggled, while denying proof that a named customer diverted chips to China",
    "The exchange concerned prior public remarks and export-control enforcement risk",
    "This sanitized fixture retains the questioning page that post38 extracted but dropped from packet intake",
    "Warren Questioning of NVIDIA CEO Jensen Huang — Senate Banking Committee",
  ];
  const reutersSpans = [
    "Reuters: Nvidia CEO Jensen Huang told a U.S. Senate hearing he believes computers with Nvidia chips are being smuggled",
    "Independent wire coverage corroborates the hearing topic and Huang's attributed belief statement",
  ];
  const texts = [...warrenSpans, ...reutersSpans].slice(0, 7);
  return texts.map((text, i) => ({
    id: `c${i + 1}`,
    text,
    consequential: true as const,
    sourceIds: ["doc_warren_q", "doc_reuters"],
    uncertain: false,
  }));
}

function buildSevenClaimDraft() {
  const claims = sevenClaims();
  // Repeat dossier-supported spans so body chunks remain mock-supported end-to-end.
  const bodyCore = [
    WARREN_QUESTIONING_BODY,
    REUTERS_CORR_BODY,
    claims.map((c) => c.text).join(". ") + ".",
  ].join(" ");
  const body = `${bodyCore} ${bodyCore} ${bodyCore}`;
  return {
    headline: "Warren Questioning of NVIDIA CEO Jensen Huang",
    headlineRewritten: true,
    body,
    uncertaintyNotes: [],
    claims,
    narrowedScope: true,
  };
}

function usageRecordingAssessor(
  combined: LabCombinedBudget,
): SemanticClaimAssessor & { providerInvocations: number } {
  // Force supported outcomes so this test isolates budget/completion mechanics
  // without weakening production editorial gates (still exercised elsewhere).
  const inner = new MockSemanticClaimAssessor(() => "supported");
  let providerInvocations = 0;
  return {
    get providerInvocations() {
      return providerInvocations;
    },
    async assess(input) {
      providerInvocations += 1;
      const req = buildSemanticAssessRequest(input);
      const est = combined.estimateInferenceReserve(req);
      recordSimulatedInferenceForTests({
        operation: "lab_v3_semantic_verify",
        estimatedCostUsd: Number((est * ACTUAL_VS_RESERVE).toFixed(6)),
        inputTokensEst: Math.ceil((req.system.length + req.user.length) / 4),
        outputTokensEst: 120,
      });
      return inner.assess(input);
    },
  };
}

describe("Lab V3 seven-claim unpaid budget integration", () => {
  beforeEach(() => {
    resetCostLedgerForTests();
  });

  it("default verification capacity covers projected 26 assesses / $0.104", () => {
    const v = LAB_V3_DEFAULT_STAGE_BUDGETS.verification;
    expect(v.maxInferenceUsd).toBeGreaterThanOrEqual(0.104);
    expect(v.maxToolCalls).toBeGreaterThanOrEqual(26);
    expect(v.maxDurationMs).toBeGreaterThanOrEqual(60_000);
    const maxInfSum = Object.values(LAB_V3_DEFAULT_STAGE_BUDGETS).reduce(
      (a, b) => a + b.maxInferenceUsd,
      0,
    );
    expect(maxInfSum).toBeLessThanOrEqual(COMBINED_CEILING_USD);
  });

  it("completes a representative 7-claim article under the $0.50 combined ceiling", async () => {
    const combined = new LabCombinedBudget(COMBINED_CEILING_USD);
    const stageBudgets = new LabV3StageBudgetTracker();
    const { card, slateItem } = nvidiaCardAndSlate();
    const brief = buildLabV3ResearchBrief({ card, slateItem });
    const draft = buildSevenClaimDraft();
    const assessor = usageRecordingAssessor(combined);

    // Representative research retrieval (skipped via dossier override).
    combined.recordSearchSpend(0.04);

    // Representative research director turns (6 × mid-tier).
    for (let i = 0; i < 6; i++) {
      recordSimulatedInferenceForTests({
        operation: `lab_v3_director_turn_${i}`,
        estimatedCostUsd: 0.012,
        inputTokensEst: 2_000,
        outputTokensEst: 400,
      });
    }

    const journalist = async () => {
      recordSimulatedInferenceForTests({
        operation: "lab_v3_journalist",
        estimatedCostUsd: 0.025,
        inputTokensEst: 3_000,
        outputTokensEst: 800,
      });
      return draft;
    };

    // Edition review reserved capacity (not a separate pipeline LLM here).
    recordSimulatedInferenceForTests({
      operation: "lab_v3_edition_review",
      estimatedCostUsd: 0.015,
      inputTokensEst: 1_500,
      outputTokensEst: 300,
    });

    const result = await runLabV3Pipeline({
      card,
      slateItem,
      provider: new FixtureResearchProvider({ documents: [] }),
      director: createScriptedV3Researcher([]),
      journalist,
      semanticAssessor: assessor,
      dossierOverride: sevenClaimDossier(),
      briefOverride: brief,
      stageBudgets,
      combinedBudget: combined,
    });

    const verifyTrace = result.stageTrace.find((s) => s.stage === "verification");
    expect(verifyTrace).toBeDefined();
    expect(result.diagnostics.notes.join(" ")).not.toMatch(
      /verification_budget_exhausted|v3_assessor_budget_blocked/i,
    );

    // 7 claim-evidence + 1 narrative + headline/body chunks (≥4) + 14 corroboration.
    expect(assessor.providerInvocations).toBeGreaterThanOrEqual(26);
    expect(assessor.providerInvocations).toBeLessThanOrEqual(40);

    const inferenceActual = combined.inferenceActualUsd();
    const searchActual = combined.searchActualUsd();
    const economicTotal = Number((inferenceActual + searchActual).toFixed(6));
    expect(economicTotal).toBeLessThanOrEqual(COMBINED_CEILING_USD);
    expect(combined.remainingUsd()).toBeGreaterThanOrEqual(0);
    expect(combined.reservedUsdTotal()).toBe(0);

    const verifySpent = stageBudgets.snapshot("verification").inferenceUsd;
    expect(verifySpent).toBeGreaterThan(0.05);
    expect(verifySpent).toBeLessThanOrEqual(
      LAB_V3_DEFAULT_STAGE_BUDGETS.verification.maxInferenceUsd,
    );
    expect(stageBudgets.snapshot("verification").toolCalls).toBe(
      assessor.providerInvocations,
    );

    // Intended experiment model path still under ceiling with realistic simulated usage.
    expect(getUsageTotals().spentUsd).toBeGreaterThan(0.15);
    expect(economicTotal).toBeLessThan(0.45);
    expect(result.held).toBe(false);
    expect(verifyTrace!.ok).toBe(true);
    expect(result.story.evidenceStatus).toBe("verified");
  });
});
