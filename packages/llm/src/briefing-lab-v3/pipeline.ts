/**
 * Lab V3 staged pipeline orchestrator (deterministic stage order).
 * Scope → Research → Dossier → Journalism → Verification → (Edition by Lab host)
 */
import {
  LabStorySchema,
  LAB_V3_DEFAULT_STAGE_BUDGETS,
  ClaimLedgerEntrySchema,
  EvidencePacketSchema,
  computeLabV2VerificationLabels,
  bodyPassesCompletenessGate,
  planLabV2Budget,
  type ClaimLedgerEntry,
  type EvidencePacket,
  type LabCandidateCard,
  type LabSlateItem,
  type LabStory,
  type LabV2BudgetPlan,
  type LabV3EvidenceDossier,
  type LabV3ResearchBrief,
  type LabV3StageTrace,
  type LabV3StoryDraft,
  type ResearchProvider,
} from "@signal/domain";
import type { LabV2AgentDirector } from "../briefing-lab-v2/agent.js";
import type { ContentExtractPort } from "../briefing-lab-v2/extract.js";
import {
  assessNarrativeLedgerCoverage,
  type SemanticClaimAssessor,
} from "../briefing-lab-v2/semantic.js";
import type { LabCombinedBudget } from "../briefing-lab-budget.js";
import type { SignalSpan, SignalTracer } from "../langsmith/tracer.js";
import { LANGSMITH_SPAN, withSpan } from "../langsmith/instrumentation.js";
import { buildLabV3ResearchBrief } from "./scope.js";
import { runLabV3ResearchStage } from "./research-stage.js";
import { buildLabV3EvidenceDossier } from "./dossier.js";
import {
  assertDraftGroundedInDossier,
  type LabV3Journalist,
} from "./journalist.js";
import { verifyDraftAgainstCitedEvidence } from "./verify.js";
import { LabV3StageBudgetTracker } from "./stage-budget.js";
import { LAB_V3_PIPELINE_VERSION, LAB_V3_PROMPT_VERSION } from "./constants.js";

export type LabV3PipelineResult = {
  story: LabStory;
  held: boolean;
  packet: EvidencePacket | null;
  brief: LabV3ResearchBrief;
  dossier: LabV3EvidenceDossier | null;
  draft: LabV3StoryDraft | null;
  stageTrace: LabV3StageTrace[];
  diagnostics: {
    pipelineVersion: string;
    promptVersion: string;
    researchEngine: "v3";
    costs: {
      searchCostUsd: number;
      extractCostUsd: number;
      agentInferenceUsd: number;
      /** Reserved fences — not actual spending. */
      reservedUsd: number;
      spentUsd: number;
    };
    notes: string[];
  };
  budgetPlan: LabV2BudgetPlan;
};

export type RunLabV3PipelineInput = {
  card: LabCandidateCard;
  slateItem: LabSlateItem;
  provider: ResearchProvider;
  director: LabV2AgentDirector;
  /** Required — caller must inject structural (tests) or LLM journalist. */
  journalist: LabV3Journalist;
  extractAdapter?: ContentExtractPort;
  /** Required — caller must inject mock (tests) or LLM assessor. */
  semanticAssessor: SemanticClaimAssessor;
  allowPaidSearch?: boolean;
  allowPaidExtract?: boolean;
  totalCeilingUsd?: number;
  storyCountForBudget?: number;
  combinedBudget?: LabCombinedBudget;
  tracer?: SignalTracer;
  parentSpan?: SignalSpan;
  briefOverride?: LabV3ResearchBrief;
  dossierOverride?: LabV3EvidenceDossier;
  stageBudgets?: LabV3StageBudgetTracker;
};

function heldStory(
  input: RunLabV3PipelineInput,
  reason: string,
  extras?: Partial<LabStory>,
): LabStory {
  return LabStorySchema.parse({
    id: input.card.id,
    rank: input.slateItem.rank,
    headline: input.card.title,
    facts: "",
    interpretation: "",
    uncertainty: "",
    implications: "",
    body: `This story was held and not published. Reason: ${reason}`.slice(
      0,
      500,
    ),
    uncertaintyNotes: [reason],
    theme: input.slateItem.theme,
    groupId: input.slateItem.groupId,
    whyIncluded: input.slateItem.whySelected,
    sourcesUsed: [],
    factualClaims: [],
    citations: [],
    evidenceStatus: "held",
    accuracyGate: "fail",
    accuracyGateReasons: ["HELD", reason.slice(0, 160)],
    holdReason: reason.slice(0, 240),
    researchEngine: "v3",
    verificationLabels: {
      grounded: false,
      primary_backed: false,
      corroborated: false,
      verified: false,
      held: true,
    },
    ...extras,
  });
}

export async function runLabV3Pipeline(
  input: RunLabV3PipelineInput,
): Promise<LabV3PipelineResult> {
  const budgetPlan = planLabV2Budget({
    totalCeilingUsd: input.totalCeilingUsd ?? 0.5,
    storyCount: input.storyCountForBudget ?? 1,
    narrativePerStoryUsd: LAB_V3_DEFAULT_STAGE_BUDGETS.journalism.reservedUsd,
    verificationPerStoryUsd:
      LAB_V3_DEFAULT_STAGE_BUDGETS.verification.reservedUsd,
    editionReviewUsd: LAB_V3_DEFAULT_STAGE_BUDGETS.edition.reservedUsd,
  });
  const stageBudgets = input.stageBudgets ?? new LabV3StageBudgetTracker();
  const stageTrace: LabV3StageTrace[] = [];
  const notes: string[] = [];
  const journalist = input.journalist;
  const assessor = input.semanticAssessor;

  const root = input.parentSpan;
  const runStage = async <T,>(
    name: string,
    fn: () => Promise<T>,
  ): Promise<T> => {
    if (!root) return fn();
    return withSpan(
      root,
      {
        name,
        runType: "chain",
        inputs: { storyId: input.card.id, engine: "v3" },
        tags: ["v3", "stage"],
        metadata: {
          LANGSMITH_ALLOW_MODEL_IO: "false",
          LANGSMITH_ALLOW_SOURCE_CONTENT: "false",
          pipelineVersion: LAB_V3_PIPELINE_VERSION,
        },
      },
      fn,
    );
  };

  // ——— SCOPE ———
  stageBudgets.start("scope");
  const t0 = Date.now();
  const brief =
    input.briefOverride ??
    (await runStage(LANGSMITH_SPAN.proposeQuestions, async () =>
      buildLabV3ResearchBrief({
        card: input.card,
        slateItem: input.slateItem,
      }),
    ));
  // Scope is deterministic by default — reserved fence only, $0 actual.
  stageTrace.push({
    stage: "scope",
    ok: true,
    durationMs: Date.now() - t0,
    notes: [
      `objectives=${brief.objectives.length}`,
      `reservedUsd=${LAB_V3_DEFAULT_STAGE_BUDGETS.scope.reservedUsd}`,
      "spentUsd=0",
    ],
    spentUsd: 0,
  });

  let dossier: LabV3EvidenceDossier | null = input.dossierOverride ?? null;
  let searchCostUsd = 0;
  let extractCostUsd = 0;
  let agentInferenceUsd = 0;

  // ——— RESEARCH (+ dossier compress) ———
  if (!dossier) {
    const t1 = Date.now();
    const research = await runStage(
      LANGSMITH_SPAN.investigativeAgent,
      async () =>
        runLabV3ResearchStage({
          card: input.card,
          slateItem: input.slateItem,
          brief,
          provider: input.provider,
          director: input.director,
          extractAdapter: input.extractAdapter,
          allowPaidSearch: input.allowPaidSearch,
          allowPaidExtract: input.allowPaidExtract,
          investigativeHeadroomUsd: budgetPlan.investigativeHeadroomUsd,
          combinedBudget: input.combinedBudget,
          stageBudgets,
          onInferenceSpend: (usd) => {
            agentInferenceUsd = Number(
              (agentInferenceUsd + usd).toFixed(6),
            );
          },
        }),
    );
    notes.push(...research.notes);
    searchCostUsd = research.stageSpend.searchUsd || research.state.costs.searchCostUsd;
    extractCostUsd =
      research.stageSpend.extractUsd || research.state.costs.extractCostUsd;
    agentInferenceUsd = Number(
      (
        agentInferenceUsd +
        research.stageSpend.inferenceUsd +
        research.state.costs.agentInferenceUsd
      ).toFixed(6),
    );
    stageTrace.push({
      stage: "research",
      ok: true,
      durationMs: Date.now() - t1,
      notes: [
        `forcedContinue=${research.forcedContinueCount}`,
        `diversityAttempted=${research.diversityAttempted}`,
        `diversitySatisfied=${research.diversitySatisfied}`,
        `corroborationSatisfied=${research.corroborationSatisfied}`,
        `spentUsd=${research.stageSpend.spentUsd}`,
        `reservedUsd=${research.stageSpend.reservedUsd}`,
        ...research.toolTraceSummaries.slice(0, 12),
      ],
      spentUsd: research.stageSpend.spentUsd,
    });

    const t2 = Date.now();
    stageBudgets.start("dossier");
    dossier = buildLabV3EvidenceDossier({
      brief,
      state: research.state,
      retainedExtracts: research.retainedExtracts,
      researchNotes: research.notes,
      unresolvedReasons: research.unresolvedReasons,
    });
    stageTrace.push({
      stage: "dossier",
      ok: true,
      durationMs: Date.now() - t2,
      notes: [
        `docs=${dossier.documents.length}`,
        `retained_extract_provenance=${dossier.documents.filter((d) => d.provenance === "extracted_retained").length}`,
        `usable=${dossier.usableEvidence}`,
        `meaningful=${dossier.meaningfulSupportedEvidence}`,
        `contradictions=${dossier.contradictions.length}`,
        "spentUsd=0",
        `reservedUsd=${LAB_V3_DEFAULT_STAGE_BUDGETS.dossier.reservedUsd}`,
      ],
      spentUsd: 0,
    });
  } else {
    stageTrace.push({
      stage: "research",
      ok: true,
      durationMs: 0,
      notes: ["skipped:dossier_override"],
      spentUsd: 0,
    });
    stageTrace.push({
      stage: "dossier",
      ok: true,
      durationMs: 0,
      notes: ["injected_override"],
      spentUsd: 0,
    });
  }

  // ——— JOURNALISM ———
  let draft: LabV3StoryDraft | null = null;
  const t3 = Date.now();
  stageBudgets.start("journalism");
  if (!dossier.meaningfulSupportedEvidence) {
    stageTrace.push({
      stage: "journalism",
      ok: false,
      durationMs: Date.now() - t3,
      notes: ["skipped:no_meaningful_supported_evidence"],
      spentUsd: 0,
    });
    const totals = stageBudgets.totals();
    return {
      story: heldStory(input, "v3_hold:insufficient_evidence_for_journalism"),
      held: true,
      packet: null,
      brief,
      dossier,
      draft: null,
      stageTrace,
      diagnostics: {
        pipelineVersion: LAB_V3_PIPELINE_VERSION,
        promptVersion: LAB_V3_PROMPT_VERSION,
        researchEngine: "v3",
        costs: {
          searchCostUsd,
          extractCostUsd,
          agentInferenceUsd,
          reservedUsd: totals.reservedUsd,
          spentUsd: totals.spentUsd,
        },
        notes,
      },
      budgetPlan,
    };
  }

  try {
    draft = await runStage(LANGSMITH_SPAN.writeNarrative, async () =>
      journalist({ brief, dossier: dossier! }),
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    stageTrace.push({
      stage: "journalism",
      ok: false,
      durationMs: Date.now() - t3,
      notes: [`journalist_error:${message}`],
      spentUsd: stageBudgets.snapshot("journalism").spentUsd,
    });
    const totals = stageBudgets.totals();
    return {
      story: heldStory(input, `v3_hold:journalist_failed:${message}`),
      held: true,
      packet: null,
      brief,
      dossier,
      draft: null,
      stageTrace,
      diagnostics: {
        pipelineVersion: LAB_V3_PIPELINE_VERSION,
        promptVersion: LAB_V3_PROMPT_VERSION,
        researchEngine: "v3",
        costs: {
          searchCostUsd,
          extractCostUsd,
          agentInferenceUsd,
          reservedUsd: totals.reservedUsd,
          spentUsd: totals.spentUsd,
        },
        notes: [...notes, message],
      },
      budgetPlan,
    };
  }

  const grounded = assertDraftGroundedInDossier(draft, dossier);
  const evidenceVerify = verifyDraftAgainstCitedEvidence(draft, dossier);
  if (!grounded.ok || !evidenceVerify.ok) {
    const errs = [...grounded.errors, ...evidenceVerify.errors];
    stageTrace.push({
      stage: "journalism",
      ok: false,
      durationMs: Date.now() - t3,
      notes: errs,
      spentUsd: stageBudgets.snapshot("journalism").spentUsd,
    });
    const totals = stageBudgets.totals();
    return {
      story: heldStory(
        input,
        `v3_hold:draft_not_grounded:${errs.join("|")}`,
      ),
      held: true,
      packet: null,
      brief,
      dossier,
      draft,
      stageTrace,
      diagnostics: {
        pipelineVersion: LAB_V3_PIPELINE_VERSION,
        promptVersion: LAB_V3_PROMPT_VERSION,
        researchEngine: "v3",
        costs: {
          searchCostUsd,
          extractCostUsd,
          agentInferenceUsd,
          reservedUsd: totals.reservedUsd,
          spentUsd: totals.spentUsd,
        },
        notes: [...notes, ...errs],
      },
      budgetPlan,
    };
  }
  stageTrace.push({
    stage: "journalism",
    ok: true,
    durationMs: Date.now() - t3,
    notes: [
      `headlineRewritten=${draft.headlineRewritten}`,
      `narrowedScope=${draft.narrowedScope}`,
      `claims=${draft.claims.length}`,
      `headlineSupported=${evidenceVerify.headlineSupported}`,
      `bodySupported=${evidenceVerify.bodySupported}`,
      `spentUsd=${stageBudgets.snapshot("journalism").spentUsd}`,
      `reservedUsd=${LAB_V3_DEFAULT_STAGE_BUDGETS.journalism.reservedUsd}`,
    ],
    spentUsd: stageBudgets.snapshot("journalism").spentUsd,
  });

  // ——— VERIFICATION ———
  const t4 = Date.now();
  stageBudgets.start("verification");
  const nowIso = new Date().toISOString();
  const claimLedger: ClaimLedgerEntry[] = draft.claims.map((c) =>
    ClaimLedgerEntrySchema.parse({
      id: c.id,
      text: c.text,
      epistemic: "attribution",
      consequential: c.consequential,
      sourceIds: c.sourceIds,
      corroboration: {
        mode: "none",
        independentGroupIds: [],
        primaryDocIds: c.sourceIds.filter((sid) =>
          dossier.documents.some(
            (d) => d.id === sid && d.sourceClass === "primary",
          ),
        ),
      },
      verification: {
        lexicalOk: true,
        semanticOk: null,
        class: "unsupported",
        disposition: "flag",
      },
    }),
  );

  const packet = EvidencePacketSchema.parse({
    packetId: `labv3:${input.card.id}:${dossier.briefFingerprint}`,
    eventId: input.card.id,
    createdAt: nowIso,
    sufficiency: dossier.usableEvidence ? "partial" : "insufficient",
    coverageLabel: "partial_research",
    primarySourceCoverage: dossier.documents.some(
      (d) => d.sourceClass === "primary",
    ),
    independentSourceCount: dossier.independenceGroups.length,
    supportingEvidence: dossier.documents
      .filter(
        (d) =>
          d.provenance === "packet_intake" ||
          d.provenance === "extracted_retained",
      )
      .map((d) => d.excerpt.slice(0, 240))
      .filter(Boolean)
      .slice(0, 6),
    conflictingEvidence: dossier.contradictions,
    unresolvedQuestions: dossier.gaps,
    documents: dossier.documents
      .filter((d) => d.provenance !== "candidate_snippet")
      .map((d) => ({
        id: d.id,
        url: d.url,
        title: d.title,
        publisher: d.publisher,
        retrievedAt: nowIso,
        sourceClass: (["primary", "secondary", "wire", "opinion", "dataset"].includes(
          d.sourceClass,
        )
          ? d.sourceClass
          : "unknown") as
          | "primary"
          | "secondary"
          | "wire"
          | "opinion"
          | "dataset"
          | "unknown",
        independenceGroup: d.independenceGroup,
        coverageMode: "extended_excerpt" as const,
      })),
    excerpts: dossier.documents
      .filter(
        (d) =>
          d.excerpt.trim().length > 0 &&
          d.provenance !== "candidate_snippet",
      )
      .map((d, i) => ({
        id: `ex_${i}_${d.id}`,
        sourceDocumentId: d.id,
        text: d.excerpt.slice(0, 2000),
        retrievedAt: nowIso,
      })),
  });

  const coverage = await runStage(LANGSMITH_SPAN.verifyClaims, async () =>
    assessNarrativeLedgerCoverage({
      body: `${draft!.headline}\n\n${draft!.body}`,
      claimLedger,
      assessor,
      requireAssessor: Boolean(input.allowPaidSearch),
    }),
  );

  if (!coverage.covered) {
    const parts = [
      ...coverage.contradicted.map((m) => `contradicted:${m.slice(0, 48)}`),
      ...coverage.missing.map((m) => `missing:${m.slice(0, 48)}`),
      ...coverage.unsupported.map((m) => `unsupported:${m.slice(0, 48)}`),
    ];
    stageTrace.push({
      stage: "verification",
      ok: false,
      durationMs: Date.now() - t4,
      notes: parts,
      spentUsd: stageBudgets.snapshot("verification").spentUsd,
    });
    const totals = stageBudgets.totals();
    return {
      story: heldStory(
        input,
        `v3_hold:narrative_claim_coverage_failed:${parts.join("|")}`,
        {
          headline: draft.headline,
          body: draft.body,
          uncertaintyNotes: draft.uncertaintyNotes,
        },
      ),
      held: true,
      packet,
      brief,
      dossier,
      draft,
      stageTrace,
      diagnostics: {
        pipelineVersion: LAB_V3_PIPELINE_VERSION,
        promptVersion: LAB_V3_PROMPT_VERSION,
        researchEngine: "v3",
        costs: {
          searchCostUsd,
          extractCostUsd,
          agentInferenceUsd,
          reservedUsd: totals.reservedUsd,
          spentUsd: totals.spentUsd,
        },
        notes,
      },
      budgetPlan,
    };
  }

  for (const c of claimLedger) {
    c.verification.semanticOk = true;
    c.verification.class = "directly_supported";
    c.verification.disposition = "keep";
    const primaryIds = c.sourceIds.filter((sid) =>
      dossier.documents.some(
        (d) => d.id === sid && d.sourceClass === "primary",
      ),
    );
    const groups = [
      ...new Set(
        c.sourceIds
          .map(
            (sid) =>
              dossier.documents.find((d) => d.id === sid)?.independenceGroup,
          )
          .filter((g): g is string => Boolean(g)),
      ),
    ];
    c.corroboration = {
      mode:
        primaryIds.length > 0
          ? "authoritative_primary"
          : groups.length >= 2
            ? "multi_independent"
            : "none",
      independentGroupIds: groups,
      primaryDocIds: primaryIds,
    };
  }
  const labels = computeLabV2VerificationLabels({
    claimLedger,
    packet,
    primaryQuestionAnswered: true,
  });
  const completeness = bodyPassesCompletenessGate(draft.body);
  const verified = Boolean(
    labels.verified &&
      completeness.pass &&
      evidenceVerify.ok &&
      grounded.ok,
  );

  stageTrace.push({
    stage: "verification",
    ok: verified,
    durationMs: Date.now() - t4,
    notes: [
      `verified=${labels.verified}`,
      `completeness=${completeness.pass}`,
      `coverage=true`,
      `headlineSupported=${evidenceVerify.headlineSupported}`,
      `bodySupported=${evidenceVerify.bodySupported}`,
      `spentUsd=${stageBudgets.snapshot("verification").spentUsd}`,
      `reservedUsd=${LAB_V3_DEFAULT_STAGE_BUDGETS.verification.reservedUsd}`,
    ],
    spentUsd: stageBudgets.snapshot("verification").spentUsd,
  });

  const story = LabStorySchema.parse({
    id: input.card.id,
    rank: input.slateItem.rank,
    headline: draft.headline,
    facts: "",
    interpretation: "",
    uncertainty: "",
    implications: "",
    body: draft.body,
    uncertaintyNotes: draft.uncertaintyNotes,
    theme: input.slateItem.theme,
    groupId: input.slateItem.groupId,
    whyIncluded: input.slateItem.whySelected,
    sourcesUsed: dossier.documents
      .filter((d) => d.provenance !== "candidate_snippet")
      .map((d) => d.id),
    factualClaims: draft.claims.map((c) => ({
      text: c.text,
      sourceIds: c.sourceIds,
    })),
    citations: draft.claims.flatMap((c) =>
      c.sourceIds.map((sid) => {
        const doc = dossier.documents.find((d) => d.id === sid);
        return {
          label: doc?.publisher || doc?.title || sid,
          url: doc?.url ?? "",
        };
      }),
    ),
    packetId: packet.packetId,
    evidenceStatus: verified ? "verified" : "held",
    accuracyGate: verified ? "pass" : "fail",
    accuracyGateReasons: verified
      ? []
      : ["verification_labels_incomplete", ...completeness.reasons],
    holdReason: verified ? undefined : "v3_hold:verification_labels_incomplete",
    researchEngine: "v3",
    verificationLabels: {
      ...labels,
      held: !verified,
    },
  });

  const totals = stageBudgets.totals();
  return {
    story,
    held: !verified,
    packet,
    brief,
    dossier,
    draft,
    stageTrace,
    diagnostics: {
      pipelineVersion: LAB_V3_PIPELINE_VERSION,
      promptVersion: LAB_V3_PROMPT_VERSION,
      researchEngine: "v3",
      costs: {
        searchCostUsd,
        extractCostUsd,
        agentInferenceUsd,
        reservedUsd: totals.reservedUsd,
        spentUsd: totals.spentUsd,
      },
      notes,
    },
    budgetPlan,
  };
}
