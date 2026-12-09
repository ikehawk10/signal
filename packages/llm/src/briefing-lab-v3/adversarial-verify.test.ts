/**
 * Adversarial STRUCTURAL integration tests for V3 verification gates.
 * Mocked providers only — no paid calls.
 */
import { describe, expect, it } from "vitest";
import { LabV3EvidenceDossierSchema } from "@signal/domain";
import { FixtureResearchProvider } from "../research/providers/fixture.js";
import { MockSemanticClaimAssessor } from "../briefing-lab-v2/semantic.js";
import {
  createScriptedV3Researcher,
  createStructuralJournalist,
  LabV3StageBudgetTracker,
  runLabV3Pipeline,
  buildLabV3ResearchBrief,
} from "./index.js";
import {
  REUTERS_CORR_URL,
  WARREN_QUESTIONING_BODY,
  WARREN_QUESTIONING_URL,
  nvidiaCardAndSlate,
} from "./fixtures.js";
import { LAB_V3_DEFAULT_STAGE_BUDGETS } from "@signal/domain";

function richDossier() {
  return LabV3EvidenceDossierSchema.parse({
    storyId: nvidiaCardAndSlate().card.id,
    briefFingerprint: "adversarial",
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
        excerpt:
          "Reuters: Nvidia CEO Jensen Huang told a U.S. Senate hearing he believes computers with Nvidia chips are being smuggled.",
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
    researchNotes: ["adversarial_fixture"],
  });
}

function basePipelineInput(overrides: {
  journalist?: ReturnType<typeof createStructuralJournalist>;
  semanticAssessor?: MockSemanticClaimAssessor;
  stageBudgets?: LabV3StageBudgetTracker;
  dossier?: ReturnType<typeof richDossier>;
}) {
  const { card, slateItem } = nvidiaCardAndSlate();
  const brief = buildLabV3ResearchBrief({ card, slateItem });
  return {
    card,
    slateItem,
    provider: new FixtureResearchProvider({ documents: [] }),
    director: createScriptedV3Researcher([]),
    journalist: overrides.journalist ?? createStructuralJournalist(),
    semanticAssessor:
      overrides.semanticAssessor ?? new MockSemanticClaimAssessor(),
    dossierOverride: overrides.dossier ?? richDossier(),
    briefOverride: brief,
    stageBudgets: overrides.stageBudgets,
  };
}

describe("Lab V3 adversarial verification gates", () => {
  it("holds fabricated consequential claims (claim-evidence semantic independent of narrative)", async () => {
    const assessor = new MockSemanticClaimAssessor((text) =>
      /alien mothership|fabricated/i.test(text) ? "insufficient" : null,
    );
    const journalist = async () => ({
      headline:
        "Warren Questioning of NVIDIA CEO Jensen Huang",
      headlineRewritten: true,
      body: `${WARREN_QUESTIONING_BODY} According to doc_warren_q, Huang stated he believes computers with Nvidia chips are being smuggled.`,
      uncertaintyNotes: [],
      claims: [
        {
          id: "c_fab",
          text: "An alien mothership confirmed fabricated diversion of Nvidia chips to Mars.",
          consequential: true,
          sourceIds: ["doc_warren_q"],
          uncertain: false,
        },
      ],
      narrowedScope: true,
    });
    const result = await runLabV3Pipeline(
      basePipelineInput({ journalist, semanticAssessor: assessor }),
    );
    expect(result.held).toBe(true);
    expect(result.story.holdReason ?? "").toMatch(
      /claim_evidence|semantic_insufficient|verification_failed/i,
    );
    // Must not auto-upgrade after any narrative path.
    const ledgerNote = result.stageTrace
      .find((s) => s.stage === "verification")
      ?.notes.join("|");
    expect(ledgerNote).toMatch(/claim_evidence|claim_semantic/);
  });

  it("holds reversed-meaning claims as contradicted", async () => {
    const assessor = new MockSemanticClaimAssessor((text) =>
      /never said|denied believing/i.test(text) ? "contradicted" : null,
    );
    const journalist = async () => ({
      headline: "Warren Questioning of NVIDIA CEO Jensen Huang",
      headlineRewritten: true,
      body: `${WARREN_QUESTIONING_BODY} Huang denied believing chips are being smuggled.`,
      uncertaintyNotes: [],
      claims: [
        {
          id: "c_rev",
          text: "Huang never said he believes computers with Nvidia chips are being smuggled.",
          consequential: true,
          sourceIds: ["doc_warren_q"],
          uncertain: false,
        },
      ],
      narrowedScope: true,
    });
    const result = await runLabV3Pipeline(
      basePipelineInput({ journalist, semanticAssessor: assessor }),
    );
    expect(result.held).toBe(true);
    expect(result.story.holdReason ?? "").toMatch(
      /contradict|claim_semantic_contradicted|verification_failed/i,
    );
  });

  it("holds overstated certainty vs belief wording", async () => {
    const assessor = new MockSemanticClaimAssessor((text) =>
      /\bconfirmed\b/i.test(text) && !/believe/i.test(text)
        ? "insufficient"
        : null,
    );
    const journalist = async () => ({
      headline: "Warren Questioning of NVIDIA CEO Jensen Huang",
      headlineRewritten: true,
      body: `${WARREN_QUESTIONING_BODY} Regulators confirmed chip diversion.`,
      uncertaintyNotes: [],
      claims: [
        {
          id: "c_over",
          text: "Regulators confirmed that Nvidia chips are being smuggled into China.",
          consequential: true,
          sourceIds: ["doc_warren_q"],
          uncertain: false,
        },
      ],
      narrowedScope: true,
    });
    const result = await runLabV3Pipeline(
      basePipelineInput({ journalist, semanticAssessor: assessor }),
    );
    expect(result.held).toBe(true);
    expect(result.story.holdReason ?? "").toMatch(
      /insufficient|claim_evidence|verification_failed/i,
    );
  });

  it("does not treat irrelevant primary citation as authoritative_primary", async () => {
    const assessor = new MockSemanticClaimAssessor((text) =>
      /weather in omaha/i.test(text) ? "insufficient" : null,
    );
    const journalist = async () => ({
      headline: "Warren Questioning of NVIDIA CEO Jensen Huang",
      headlineRewritten: true,
      body: `${WARREN_QUESTIONING_BODY} Weather in Omaha was sunny during the hearing.`,
      uncertaintyNotes: [],
      claims: [
        {
          id: "c_irr",
          text: "Weather in Omaha was sunny during the hearing according to primary records.",
          consequential: true,
          sourceIds: ["doc_warren_q"],
          uncertain: false,
        },
      ],
      narrowedScope: true,
    });
    const result = await runLabV3Pipeline(
      basePipelineInput({ journalist, semanticAssessor: assessor }),
    );
    expect(result.held).toBe(true);
    // primaryQuestionAnswered must not be hardcoded true on failure path notes
    const notes =
      result.stageTrace.find((s) => s.stage === "verification")?.notes ?? [];
    expect(notes.some((n) => n === "primaryQuestionAnswered=true")).toBe(false);
    expect(result.story.holdReason ?? "").toMatch(
      /claim_evidence|insufficient|verification_failed/i,
    );
  });

  it("fails closed when verification estimate exceeds remaining stage inference budget", async () => {
    const stageBudgets = new LabV3StageBudgetTracker({
      ...LAB_V3_DEFAULT_STAGE_BUDGETS,
      journalism: {
        ...LAB_V3_DEFAULT_STAGE_BUDGETS.journalism,
        maxInferenceUsd: 0.05,
        reservedUsd: 0.05,
      },
      verification: {
        ...LAB_V3_DEFAULT_STAGE_BUDGETS.verification,
        maxInferenceUsd: 0,
        reservedUsd: 0.03,
        maxToolCalls: 1,
        maxDurationMs: 20_000,
        maxQueries: 0,
        maxExtracts: 0,
      },
    });
    const result = await runLabV3Pipeline(
      basePipelineInput({ stageBudgets }),
    );
    expect(result.held).toBe(true);
    expect(result.story.holdReason ?? "").toMatch(
      /verification_budget_exhausted|inference/i,
    );
    const verify = result.stageTrace.find((s) => s.stage === "verification");
    expect(verify?.ok).toBe(false);
    expect(verify?.notes.join("|")).toMatch(/budget_blocked|inference/);
  });

  it("fails closed when journalism estimate exceeds remaining stage inference budget", async () => {
    const stageBudgets = new LabV3StageBudgetTracker({
      ...LAB_V3_DEFAULT_STAGE_BUDGETS,
      journalism: {
        ...LAB_V3_DEFAULT_STAGE_BUDGETS.journalism,
        maxInferenceUsd: 0,
        reservedUsd: 0.05,
        maxToolCalls: 0,
        maxDurationMs: 30_000,
        maxQueries: 0,
        maxExtracts: 0,
      },
    });
    const result = await runLabV3Pipeline(
      basePipelineInput({ stageBudgets }),
    );
    expect(result.held).toBe(true);
    expect(result.story.holdReason ?? "").toMatch(
      /journalism_budget_exhausted|inference/i,
    );
  });

  it("blocks research director when stage inference budget is exhausted before the call", async () => {
    const { card, slateItem } = nvidiaCardAndSlate();
    const brief = buildLabV3ResearchBrief({ card, slateItem });
    const stageBudgets = new LabV3StageBudgetTracker({
      ...LAB_V3_DEFAULT_STAGE_BUDGETS,
      research: {
        ...LAB_V3_DEFAULT_STAGE_BUDGETS.research,
        maxInferenceUsd: 0,
        maxToolCalls: 4,
        maxQueries: 2,
        maxExtracts: 1,
        maxDurationMs: 60_000,
        reservedUsd: 0,
      },
    });
    const { runLabV3ResearchStage, createScriptedV3Researcher } = await import(
      "./index.js"
    );
    const { FixtureResearchProvider } = await import(
      "../research/providers/fixture.js"
    );
    const research = await runLabV3ResearchStage({
      card,
      slateItem,
      brief,
      provider: new FixtureResearchProvider({ documents: [] }),
      director: createScriptedV3Researcher([
        {
          tool: "stop",
          args: {
            decision: "hold",
            rationale: "should not run — budget blocked first",
            unresolvedQuestionIds: [],
          },
        },
      ]),
      stageBudgets,
      maxQueries: 2,
      maxExtracts: 1,
      maxToolCalls: 4,
    });
    expect(
      research.notes.some((n) =>
        n.includes("research_director_budget_blocked"),
      ),
    ).toBe(true);
  });
});
