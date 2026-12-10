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
  type LabV3StageName,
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
import { getUsageTotals } from "../provider.js";
import type { SignalSpan, SignalTracer } from "../langsmith/tracer.js";
import { LANGSMITH_SPAN, withSpan } from "../langsmith/instrumentation.js";
import type { ResearchBudgetTracker } from "../research/budgets.js";
import { buildLabV3ResearchBrief } from "./scope.js";
import { runLabV3ResearchStage } from "./research-stage.js";
import { buildLabV3EvidenceDossier } from "./dossier.js";
import {
  assertDraftGroundedInDossier,
  type LabV3Journalist,
} from "./journalist.js";
import {
  assessCorroborationFromIndependentSources,
  lexicalDraftDiagnostics,
  verifyClaimsAgainstCitedEvidence,
  verifyHeadlineBodySemantically,
} from "./verify.js";
import { createBudgetAwareSemanticAssessor } from "./budget-aware-assessor.js";
import { LabV3StageBudgetTracker } from "./stage-budget.js";
import { LAB_V3_PIPELINE_VERSION, LAB_V3_PROMPT_VERSION } from "./constants.js";
import { unwrapCanonicalSourceText } from "./source-text.js";

/** Estimate + reserve stage/combined inference before a provider call. */
function reserveStageInference(input: {
  stage: LabV3StageName;
  stageBudgets: LabV3StageBudgetTracker;
  combinedBudget?: LabCombinedBudget;
  estimatedUsd: number;
  label: string;
}): { ok: true; reservedCombined: number } | { ok: false; reason: string } {
  const blocked = input.stageBudgets.assertAllow(input.stage, "inference", {
    estimatedInferenceUsd: input.estimatedUsd,
  });
  if (blocked) return { ok: false, reason: blocked };
  let reservedCombined = 0;
  if (input.combinedBudget && input.estimatedUsd > 0) {
    try {
      reservedCombined = input.combinedBudget.reserve(
        input.estimatedUsd,
        input.label,
      );
    } catch (err) {
      return {
        ok: false,
        reason:
          err instanceof Error
            ? err.message
            : "combined_budget_reserve_failed",
      };
    }
  }
  return { ok: true, reservedCombined };
}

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
  /** Durable search/extract budget tracker (unified ledger). */
  budget?: ResearchBudgetTracker;
  /** Optional provider id override for reserve estimates (tests). */
  providerId?: string;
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
  let packetQueriesExecuted: EvidencePacket["queriesExecuted"] = [];
  let researchToolTraceSummaries: string[] = [];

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
          budget: input.budget,
          providerId: input.providerId,
          stageBudgets,
          onInferenceSpend: (usd) => {
            agentInferenceUsd = Number(
              (agentInferenceUsd + usd).toFixed(6),
            );
          },
        }),
    );
    packetQueriesExecuted = research.state.queryHistory.map((q) => ({
      id: q.id,
      text: q.text,
      objective: q.objective,
      resultCount: q.resultCount,
    }));
    researchToolTraceSummaries = [...research.toolTraceSummaries];
    notes.push(
      `research_queries=${research.state.queryHistory.length}`,
      `research_tool_calls=${research.state.toolCalls}`,
      `research_extracts=${research.state.extractsExecuted}`,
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

  // Protect downstream verify/edition capacity: estimated journalism inference
  // must fit remaining stage + shared combined budget before the write.
  const journalismSnap = stageBudgets.snapshot("journalism");
  const journalismEst = input.combinedBudget
    ? input.combinedBudget.estimateInferenceReserve({
        system: "lab_v3_journalist",
        user: JSON.stringify({
          storyId: brief.storyId,
          docs: dossier.documents.length,
        }),
        numPredict: 1200,
      })
    : Math.min(0.01, journalismSnap.remInferenceUsd);
  const journalismReserve = reserveStageInference({
    stage: "journalism",
    stageBudgets,
    combinedBudget: input.combinedBudget,
    estimatedUsd: journalismEst,
    label: `lab_v3_journalist:${input.card.id}`,
  });
  if (!journalismReserve.ok) {
    stageTrace.push({
      stage: "journalism",
      ok: false,
      durationMs: Date.now() - t3,
      notes: [`budget_blocked:${journalismReserve.reason}`],
      spentUsd: 0,
    });
    const totals = stageBudgets.totals();
    return {
      story: heldStory(
        input,
        `v3_hold:journalism_budget_exhausted:${journalismReserve.reason}`,
      ),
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
        notes: [...notes, journalismReserve.reason],
      },
      budgetPlan,
    };
  }

  let journalismActualUsd = 0;
  const usageBeforeJournalism = getUsageTotals().spentUsd;
  try {
    draft = await runStage(LANGSMITH_SPAN.writeNarrative, async () =>
      journalist({ brief, dossier: dossier! }),
    );
    journalismActualUsd = Number(
      Math.max(0, getUsageTotals().spentUsd - usageBeforeJournalism).toFixed(6),
    );
  } catch (err) {
    if (journalismReserve.reservedCombined > 0) {
      input.combinedBudget?.release(journalismReserve.reservedCombined);
    }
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
  } finally {
    if (journalismReserve.reservedCombined > 0) {
      input.combinedBudget?.release(journalismReserve.reservedCombined);
    }
  }

  // Actual inference from unified usage ledger delta (reserved ≠ spent).
  stageBudgets.record("journalism", {
    kind: "inference",
    usd: journalismActualUsd,
  });
  agentInferenceUsd = Number(
    (agentInferenceUsd + journalismActualUsd).toFixed(6),
  );
  notes.push(
    `journalism_inference_actualUsd=${journalismActualUsd}`,
    `journalism_inference_reservedEstUsd=${journalismEst}`,
  );

  const grounded = assertDraftGroundedInDossier(draft, dossier);
  const lexicalDiag = lexicalDraftDiagnostics(draft, dossier);
  if (!grounded.ok) {
    stageTrace.push({
      stage: "journalism",
      ok: false,
      durationMs: Date.now() - t3,
      notes: [...grounded.errors, ...lexicalDiag.notes],
      spentUsd: stageBudgets.snapshot("journalism").spentUsd,
    });
    const totals = stageBudgets.totals();
    return {
      story: heldStory(
        input,
        `v3_hold:draft_not_grounded:${grounded.errors.join("|")}`,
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
        notes: [...notes, ...grounded.errors],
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
      ...lexicalDiag.notes,
      `spentUsd=${stageBudgets.snapshot("journalism").spentUsd}`,
      `reservedUsd=${LAB_V3_DEFAULT_STAGE_BUDGETS.journalism.reservedUsd}`,
    ],
    spentUsd: stageBudgets.snapshot("journalism").spentUsd,
  });

  // ——— VERIFICATION ———
  // Narrative↔ledger coverage and claim↔evidence semantic are independent gates.
  const t4 = Date.now();
  stageBudgets.start("verification");
  const nowIso = new Date().toISOString();

  const packet = EvidencePacketSchema.parse({
    packetId: `labv3:${input.card.id}:${dossier.briefFingerprint}`,
    eventId: input.card.id,
    createdAt: nowIso,
    researchObjectives: brief.objectives.map(
      (o) => `${o.intent}:${o.questionId}:${o.text.slice(0, 120)}`,
    ),
    queriesExecuted: packetQueriesExecuted,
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
      .map((d) => unwrapCanonicalSourceText(d.excerpt).slice(0, 240))
      .filter(Boolean)
      .slice(0, 6),
    conflictingEvidence: dossier.contradictions,
    unresolvedQuestions: dossier.gaps,
    researchCostUsd: Number((searchCostUsd + extractCostUsd).toFixed(6)),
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
          unwrapCanonicalSourceText(d.excerpt).trim().length > 0 &&
          d.provenance !== "candidate_snippet",
      )
      .map((d, i) => ({
        id: `ex_${i}_${d.id}`,
        sourceDocumentId: d.id,
        text: unwrapCanonicalSourceText(d.excerpt).slice(0, 2000),
        retrievedAt: nowIso,
      })),
  });
  notes.push(
    ...researchToolTraceSummaries.slice(0, 16).map((s) => `tool:${s}`),
    `dossier_provenance=${dossier.documents
      .map((d) => `${d.id}:${d.provenance}`)
      .slice(0, 12)
      .join(",")}`,
  );

  // Shared budget-aware assessor: every assess() (claim-evidence, narrative,
  // headline/body, corroboration) reserves → executes → settles → records.
  const budgetAssessor = createBudgetAwareSemanticAssessor({
    inner: assessor,
    stage: "verification",
    stageBudgets,
    combinedBudget: input.combinedBudget,
    labelPrefix: `lab_v3_verify:${input.card.id}`,
  });

  let verificationInferenceUsd = 0;
  let claimEvidence: Awaited<
    ReturnType<typeof verifyClaimsAgainstCitedEvidence>
  > | null = null;
  let headlineBody: Awaited<
    ReturnType<typeof verifyHeadlineBodySemantically>
  > | null = null;
  let coverage: Awaited<ReturnType<typeof assessNarrativeLedgerCoverage>> | null =
    null;
  const claimLedger: ClaimLedgerEntry[] = [];
  const corroborationHolds: string[] = [];

  try {
    // Gate A — claim-to-cited-evidence semantic (independent of narrative coverage).
    claimEvidence = await runStage(LANGSMITH_SPAN.verifyClaims, async () =>
      verifyClaimsAgainstCitedEvidence({
        draft: draft!,
        dossier: dossier!,
        assessor: budgetAssessor,
      }),
    );

    // Gate B — narrative-to-ledger coverage (does NOT upgrade claim semantic).
    const provisionalLedger: ClaimLedgerEntry[] = draft.claims.map((c) => {
      const assessment = claimEvidence!.assessments.find(
        (a) => a.claimId === c.id,
      );
      return ClaimLedgerEntrySchema.parse({
        id: c.id,
        text: c.text,
        epistemic: "attribution",
        consequential: c.consequential,
        sourceIds: c.sourceIds,
        corroboration: {
          mode: "none",
          independentGroupIds: [],
          primaryDocIds: [],
        },
        verification: {
          lexicalOk: assessment?.lexicalOk ?? false,
          semanticOk:
            assessment == null
              ? null
              : assessment.outcome === "supported"
                ? true
                : false,
          class: "unsupported",
          disposition: "flag",
        },
      });
    });

    coverage = await assessNarrativeLedgerCoverage({
      body: `${draft.headline}\n\n${draft.body}`,
      claimLedger: provisionalLedger,
      assessor: budgetAssessor,
      requireAssessor: Boolean(input.allowPaidSearch),
    });

    // Gate C — headline + body semantic vs cited evidence (lexical is diagnostic only).
    headlineBody = await verifyHeadlineBodySemantically({
      draft,
      dossier,
      assessor: budgetAssessor,
    });

    // Gate D — corroboration via independently supported sources (SAME budget wrapper).
    for (const c of draft.claims) {
      const assessment = claimEvidence.assessments.find(
        (a) => a.claimId === c.id,
      );
      const semanticOk =
        assessment == null
          ? null
          : assessment.outcome === "supported"
            ? true
            : false;
      const lexicalOk = assessment?.lexicalOk ?? false;
      const corr = c.consequential
        ? await assessCorroborationFromIndependentSources({
            claim: {
              id: c.id,
              text: c.text,
              sourceIds: c.sourceIds,
              consequential: c.consequential,
            },
            dossier,
            packet,
            assessor: budgetAssessor,
          })
        : {
            mode: "none" as const,
            independentGroupIds: [] as string[],
            primaryDocIds: [] as string[],
            supportingSourceIds: [] as string[],
            perSource: [],
          };
      if (c.consequential && semanticOk === true && corr.mode === "none") {
        corroborationHolds.push(
          `corroboration_none:${c.id}:supporting=${corr.supportingSourceIds.length}`,
        );
      }
      const supported =
        c.consequential
          ? semanticOk === true &&
            c.sourceIds.length > 0 &&
            corr.mode !== "none"
          : lexicalOk && c.sourceIds.length > 0;
      claimLedger.push(
        ClaimLedgerEntrySchema.parse({
          id: c.id,
          text: c.text,
          epistemic: "attribution",
          consequential: c.consequential,
          sourceIds: c.sourceIds,
          corroboration: {
            mode: corr.mode,
            independentGroupIds: corr.independentGroupIds,
            primaryDocIds: corr.primaryDocIds,
          },
          verification: {
            lexicalOk,
            semanticOk,
            class: supported ? "attributed_statement" : "unsupported",
            disposition: supported ? "keep" : "flag",
          },
        }),
      );
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    verificationInferenceUsd = budgetAssessor.stats.actualUsdTotal;
    agentInferenceUsd = Number(
      (agentInferenceUsd + verificationInferenceUsd).toFixed(6),
    );
    notes.push(
      `verification_inference_actualUsd=${verificationInferenceUsd}`,
      `verification_assessor_calls=${budgetAssessor.stats.callsCompleted}`,
      `verification_assessor_blocked=${budgetAssessor.stats.callsBlocked}`,
      message,
    );
    stageTrace.push({
      stage: "verification",
      ok: false,
      durationMs: Date.now() - t4,
      notes: [
        budgetAssessor.blocked
          ? `budget_blocked:${budgetAssessor.blockReason}`
          : `verify_error:${message}`,
        `spentUsd=${stageBudgets.snapshot("verification").spentUsd}`,
        `inferenceActualUsd=${verificationInferenceUsd}`,
      ],
      spentUsd: stageBudgets.snapshot("verification").spentUsd,
    });
    const totals = stageBudgets.totals();
    return {
      story: heldStory(
        input,
        budgetAssessor.blocked
          ? `v3_hold:verification_budget_exhausted:${budgetAssessor.blockReason}`
          : `v3_hold:verification_error:${message.slice(0, 160)}`,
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

  verificationInferenceUsd = budgetAssessor.stats.actualUsdTotal;
  agentInferenceUsd = Number(
    (agentInferenceUsd + verificationInferenceUsd).toFixed(6),
  );
  notes.push(
    `verification_inference_actualUsd=${verificationInferenceUsd}`,
    `verification_assessor_calls=${budgetAssessor.stats.callsCompleted}`,
    `verification_assessor_reservedUsd=${budgetAssessor.stats.reservedUsdTotal}`,
  );

  // Successful path always assigned these inside the try.
  const claimEvidenceOk = claimEvidence!;
  const coverageOk = coverage!;
  const headlineBodyOk = headlineBody!;

  const holdParts: string[] = [...corroborationHolds];
  if (!claimEvidenceOk.ok) {
    holdParts.push(...claimEvidenceOk.errors.map((e) => `claim_evidence:${e}`));
  }
  if (!coverageOk.covered) {
    holdParts.push(
      ...coverageOk.contradicted.map((m) => `narrative_contradicted:${m.slice(0, 48)}`),
      ...coverageOk.missing.map((m) => `narrative_missing:${m.slice(0, 48)}`),
      ...coverageOk.unsupported.map((m) => `narrative_unsupported:${m.slice(0, 48)}`),
    );
  }
  if (!headlineBodyOk.ok) {
    holdParts.push(...headlineBodyOk.errors.map((e) => `headline_body:${e}`));
  }

  // primaryQuestionAnswered from actual primary evidence + semantic-backed claims —
  // never hardcoded true.
  const hasPrimaryObjective = brief.objectives.some(
    (o) => o.intent === "primary_document",
  );
  const primaryDocs = dossier.documents.filter(
    (d) =>
      d.sourceClass === "primary" &&
      d.provenance !== "candidate_snippet" &&
      d.excerpt.trim().length >= 40,
  );
  const primaryQuestionAnswered =
    hasPrimaryObjective &&
    primaryDocs.length > 0 &&
    claimLedger.some(
      (c) =>
        c.consequential &&
        c.verification.semanticOk === true &&
        c.corroboration.primaryDocIds.length > 0,
    );

  const labels = computeLabV2VerificationLabels({
    claimLedger,
    packet,
    primaryQuestionAnswered,
  });
  const completeness = bodyPassesCompletenessGate(draft.body);
  const verified = Boolean(
    holdParts.length === 0 &&
      labels.verified &&
      completeness.pass &&
      grounded.ok &&
      claimEvidenceOk.ok &&
      coverageOk.covered &&
      headlineBodyOk.ok,
  );

  stageTrace.push({
    stage: "verification",
    ok: verified,
    durationMs: Date.now() - t4,
    notes: [
      `verified=${labels.verified}`,
      `completeness=${completeness.pass}`,
      `narrative_coverage=${coverageOk.covered}`,
      `claim_evidence_semantic=${claimEvidenceOk.ok}`,
      `headline_semantic=${headlineBodyOk.headlineSupported}`,
      `body_semantic=${headlineBodyOk.bodySupported}`,
      `primaryQuestionAnswered=${primaryQuestionAnswered}`,
      `assessor_calls=${budgetAssessor.stats.callsCompleted}`,
      ...lexicalDiag.notes,
      ...holdParts.slice(0, 12),
      `spentUsd=${stageBudgets.snapshot("verification").spentUsd}`,
      `reservedUsd=${LAB_V3_DEFAULT_STAGE_BUDGETS.verification.reservedUsd}`,
      `inferenceActualUsd=${verificationInferenceUsd}`,
    ],
    spentUsd: stageBudgets.snapshot("verification").spentUsd,
  });

  if (!verified) {
    const totals = stageBudgets.totals();
    return {
      story: heldStory(
        input,
        `v3_hold:verification_failed:${holdParts.slice(0, 6).join("|") || "labels_incomplete"}`,
        {
          headline: draft.headline,
          body: draft.body,
          uncertaintyNotes: draft.uncertaintyNotes,
          verificationLabels: { ...labels, held: true },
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
        notes: [...notes, ...holdParts],
      },
      budgetPlan,
    };
  }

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
    evidenceStatus: "verified",
    accuracyGate: "pass",
    accuracyGateReasons: [],
    researchEngine: "v3",
    verificationLabels: {
      ...labels,
      held: false,
    },
  });

  const totals = stageBudgets.totals();
  return {
    story,
    held: false,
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
