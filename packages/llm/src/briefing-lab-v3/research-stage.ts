/**
 * V3 Research stage — bounded agentic loop reusing LabV2ToolHost.
 * write_narrative is banned here; journalism is a later dedicated stage.
 * Host refuses research-complete while diversity/corr gates fail and remQ>0.
 * Director receives evidence-aware investigative context (PR #37).
 */
import {
  LAB_V3_DEFAULT_STAGE_BUDGETS,
  type LabCandidateCard,
  type LabSlateItem,
  type LabV3ResearchBrief,
  type ResearchProvider,
} from "@signal/domain";
import {
  LabV2ToolHost,
  buildDirectorBudgetPolicy,
  buildLabV2DirectorContext,
  createInitialHostState,
  defaultLifecycleBounds,
  investigativeSpentUsd,
  labV2DirectorContextFingerprint,
  normalizeRetrievalUrl,
  resolveLifecyclePhase,
  type LabV2AgentDirector,
  type LabV2AgentTurn,
  type LabV2HostState,
} from "../briefing-lab-v2/index.js";
import type { ContentExtractPort } from "../briefing-lab-v2/extract.js";
import {
  scoreTextRelevance,
  tokenizeForRelevance,
} from "../briefing-lab-v2/director-context.js";
import type { LabCombinedBudget } from "../briefing-lab-budget.js";
import type { ResearchBudgetTracker } from "../research/budgets.js";
import {
  assessResearchExitGate,
  recordDiversityAttemptFromSearchArgs,
  type ObjectiveAttemptRecord,
} from "./diversity.js";
import type { RetainedExtract } from "./dossier.js";
import { LabV3StageBudgetTracker } from "./stage-budget.js";
import { unwrapCanonicalSourceText } from "./source-text.js";

export type LabV3ResearchStageResult = {
  state: LabV2HostState;
  retainedExtracts: Map<string, RetainedExtract>;
  diversityAttempted: boolean;
  diversitySatisfied: boolean;
  corroborationSatisfied: boolean;
  forcedContinueCount: number;
  toolTraceSummaries: string[];
  notes: string[];
  unresolvedReasons: string[];
  stageSpend: {
    searchUsd: number;
    extractUsd: number;
    inferenceUsd: number;
    spentUsd: number;
    reservedUsd: number;
  };
};

const RESEARCH_TOOLS = new Set([
  "propose_questions",
  "search_web",
  "discover_primary",
  "extract_content",
  "rank_and_intake",
  "evaluate_evidence",
  "stop",
]);

function touchObjective(
  map: Map<string, ObjectiveAttemptRecord>,
  questionId: string,
  intent: ObjectiveAttemptRecord["intent"],
  kind: "search" | "extract" | "evaluate",
  rationale?: string,
) {
  const cur = map.get(questionId) ?? {
    questionId,
    intent,
    searchAttempts: 0,
    extractAttempts: 0,
    evaluateAttempts: 0,
  };
  if (kind === "search") cur.searchAttempts += 1;
  if (kind === "extract") cur.extractAttempts += 1;
  if (kind === "evaluate") cur.evaluateAttempts += 1;
  if (rationale) cur.lastRationale = rationale.slice(0, 240);
  map.set(questionId, cur);
}

export async function runLabV3ResearchStage(input: {
  card: LabCandidateCard;
  slateItem: LabSlateItem;
  brief: LabV3ResearchBrief;
  provider: ResearchProvider;
  director: LabV2AgentDirector;
  extractAdapter?: ContentExtractPort;
  allowPaidSearch?: boolean;
  allowPaidExtract?: boolean;
  maxQueries?: number;
  maxToolCalls?: number;
  maxExtracts?: number;
  investigativeHeadroomUsd?: number;
  combinedBudget?: LabCombinedBudget;
  /** Durable search/extract budget — must settle the unified ledger. */
  budget?: ResearchBudgetTracker;
  /**
   * Override provider id for reserve estimates (tests may use fixture bodies
   * with tavily-shaped worst-case reserves).
   */
  providerId?: string;
  stageBudgets?: LabV3StageBudgetTracker;
  onInferenceSpend?: (usd: number) => void;
}): Promise<LabV3ResearchStageResult> {
  const budgets = LAB_V3_DEFAULT_STAGE_BUDGETS.research;
  const maxQueries = input.maxQueries ?? budgets.maxQueries;
  const maxToolCalls = input.maxToolCalls ?? budgets.maxToolCalls;
  const maxExtracts = input.maxExtracts ?? budgets.maxExtracts;
  const stageBudgets = input.stageBudgets ?? new LabV3StageBudgetTracker();
  stageBudgets.start("research");

  const state = createInitialHostState({
    storyId: input.card.id,
    title: input.card.title,
    summary: input.card.snippet ?? "",
    topics: input.card.topics ?? [],
    slateObjectives: input.slateItem.researchObjectives ?? [],
  });
  state.ledger.questions = input.brief.objectives.map((o) => ({
    id: o.questionId,
    text: o.text,
    intent: o.intent,
    successCriteria: o.successCriteria,
    domainHints: o.domainHints,
    weight: o.weight,
    status: "open" as const,
    supportingDocIds: [],
  }));
  state.ledger.mandatoryIntentsFromSlate = input.brief.objectives.map(
    (o) => o.intent,
  );

  const host = new LabV2ToolHost(state, {
    provider: input.provider,
    providerId: input.providerId ?? input.provider.id,
    budget: input.budget,
    maxQueries,
    maxExtracts,
    extractAdapter: input.extractAdapter,
    allowPaidSearch: input.allowPaidSearch,
    allowPaidExtract: input.allowPaidExtract,
    primaryMode: input.allowPaidSearch ? "live" : "fixture",
    investigativeHeadroomUsd: input.investigativeHeadroomUsd ?? 0.5,
  });

  const retainedExtracts = new Map<string, RetainedExtract>();
  const objectiveAttempts = new Map<string, ObjectiveAttemptRecord>();
  let diversityAttempted = false;
  let forcedContinueCount = 0;
  const notes: string[] = [];
  const toolTraceSummaries: string[] = [];

  let turn = 0;
  while (turn < maxToolCalls + 2 && !state.stopped && !state.holdReason) {
    if (state.toolCalls >= maxToolCalls) break;
    const durationBlock = stageBudgets.assertAllow("research", "none");
    if (durationBlock?.includes("duration_exhausted")) {
      notes.push(durationBlock);
      break;
    }

    const lifecycle = defaultLifecycleBounds({
      maxToolCalls,
      maxQueries,
      maxExtracts,
      investigativeHeadroomUsd: input.investigativeHeadroomUsd ?? 0.5,
      combinedRemainingUsd: input.combinedBudget
        ? input.combinedBudget.remainingUsd()
        : null,
    });
    state.phase = resolveLifecyclePhase(state, lifecycle);
    const budgetPolicy = buildDirectorBudgetPolicy(state, lifecycle);
    const investigativeContext = buildLabV2DirectorContext(state);
    const ctxFp = labV2DirectorContextFingerprint(investigativeContext);

    const gate = assessResearchExitGate({
      brief: input.brief,
      state,
      maxQueries,
      maxExtracts,
      maxToolCalls,
      diversityAttempted,
      objectiveAttempts,
    });

    // Enforce stage + combined inference capacity BEFORE every director invocation.
    const researchSnap = stageBudgets.snapshot("research");
    const directorEst = input.combinedBudget
      ? input.combinedBudget.estimateInferenceReserve({
          system: "lab_v3_research_director",
          user: JSON.stringify({
            turn,
            storyId: input.brief.storyId,
            remQ: gate.remQueries,
          }),
          numPredict: 400,
        })
      : Math.min(0.01, researchSnap.remInferenceUsd);
    const directorBlocked = stageBudgets.assertAllow("research", "inference", {
      estimatedInferenceUsd: directorEst,
    });
    if (directorBlocked) {
      notes.push(`research_director_budget_blocked:${directorBlocked}`);
      break;
    }
    let directorCombinedReserved = 0;
    if (input.combinedBudget && directorEst > 0) {
      try {
        directorCombinedReserved = input.combinedBudget.reserve(
          directorEst,
          `lab_v3_research_director:${input.brief.storyId}:t${turn}`,
        );
      } catch (err) {
        notes.push(
          `research_director_combined_blocked:${err instanceof Error ? err.message : String(err)}`,
        );
        break;
      }
    }

    let decision: Awaited<ReturnType<typeof input.director>>;
    try {
      decision = await input.director({
        turn,
        stateSummary: `v3_research remQ=${gate.remQueries} remTools=${gate.remToolCalls} diversityAttempted=${diversityAttempted} domainDiv=${gate.domainDiversitySatisfied} corr=${gate.corroborationSatisfied} ctx=${ctxFp.slice(0, 8)} spentInv=$${investigativeSpentUsd(state).toFixed(4)}`,
        storyTitle: input.card.title,
        storySummary: input.card.snippet ?? "",
        openQuestions: state.ledger.questions
          .filter((q) => q.status === "open" || q.status === "partial")
          .map((q) => ({
            id: q.id,
            text: q.text,
            intent: q.intent,
            status: q.status,
            domainHints: q.domainHints,
          })),
        availableDocuments: [
          ...(state.packet?.documents ?? []).map((d) => ({
            id: String((d as { id?: string }).id ?? ""),
            title: String((d as { title?: string }).title ?? ""),
            url: String((d as { url?: string }).url ?? ""),
            publisher: String((d as { publisher?: string }).publisher ?? ""),
            sourceClass: String((d as { sourceClass?: string }).sourceClass ?? ""),
          })),
          ...investigativeContext.candidateSources
            .filter((c) => !state.intakenIds.includes(c.id))
            .map((c) => ({
              id: c.id,
              title: c.title,
              url: c.url,
              publisher: c.publisher,
              sourceClass: c.sourceClass,
            })),
        ],
        lastTool: state.lastTool,
        investigativeContext,
        budgetPolicy,
      });
    } finally {
      if (directorCombinedReserved > 0) {
        input.combinedBudget?.release(directorCombinedReserved);
      }
    }
    if (!decision) {
      notes.push("director_null");
      break;
    }

    let tool = decision.tool;
    let args = decision.args as Record<string, unknown>;

    if (tool === "write_narrative" || tool === "verify_claims") {
      notes.push(`research_stage_rejected_journalism_tool:${tool}`);
      tool = "stop";
      args = {
        decision: "hold",
        rationale: "Research stage cannot write; host will run journalism later.",
        unresolvedQuestionIds: state.ledger.questions.map((q) => q.id),
      };
    }

    if (!RESEARCH_TOOLS.has(tool)) {
      notes.push(`research_stage_unknown_tool:${tool}`);
      turn += 1;
      continue;
    }

    if (tool === "stop") {
      const stopDecision = String(args.decision ?? "hold");
      if (!gate.mayCompleteResearch) {
        forcedContinueCount += 1;
        notes.push(
          `research_exit_blocked:${gate.reasonBlocked}:forced_continue=${forcedContinueCount}`,
        );

        // Prefer protected assessment capacity, then promising extracts, then diversity search.
        const unevaluated = input.brief.objectives.find((obj) => {
          const attempt = objectiveAttempts.get(obj.questionId);
          return !attempt || attempt.evaluateAttempts < 1;
        });
        const needle = tokenizeForRelevance(
          [
            input.card.title,
            input.card.snippet ?? "",
            ...input.brief.objectives.map((o) => o.text),
          ].join(" "),
        );
        const promisingUnextracted = [...state.candidates.values()]
          .filter((c) => !c.extractedBody)
          .map((c) => ({
            cand: c,
            score: scoreTextRelevance(
              `${c.title} ${c.rawSnippet || c.snippet}`,
              needle,
            ),
          }))
          .filter((r) => r.score >= 0.08)
          .sort((a, b) => b.score - a.score);

        if (unevaluated && gate.remToolCalls > 0) {
          tool = "evaluate_evidence";
          const supporting = [...state.candidates.values()]
            .filter((c) => c.extractedBody || state.intakenIds.includes(c.id))
            .slice(0, 4)
            .map((c) => c.id);
          args = {
            questionId: unevaluated.questionId,
            status: supporting.length > 0 ? "partial" : "unanswerable",
            supportingDocIds: supporting,
            rationale:
              supporting.length > 0
                ? "Host-forced evidence assessment before research exit."
                : "resources_exhausted_before_evidence_assessment:no_retained_support",
            nextHint:
              supporting.length > 0
                ? "Continue only if another objective lacks assessment."
                : "No further extract capacity or candidates.",
          };
        } else if (
          promisingUnextracted.length > 0 &&
          gate.remExtracts > 0 &&
          gate.remToolCalls > 0
        ) {
          const target = promisingUnextracted[0]!.cand;
          tool = "extract_content";
          args = {
            url: target.url,
            questionIds: [
              input.brief.objectives.find(
                (o) => o.intent === "independent_corroboration",
              )?.questionId ?? input.brief.objectives[0]!.questionId,
            ],
            maxChars: 8000,
          };
          notes.push(
            `forced_extract_promising:${target.id}:score=${promisingUnextracted[0]!.score.toFixed(3)}`,
          );
        } else {
          tool = "search_web";
          const corr = input.brief.objectives.find(
            (o) => o.intent === "independent_corroboration",
          );
          args = {
            query:
              corr?.text?.slice(0, 160) ||
              `${input.card.title} independent corroboration`,
            questionIds: corr
              ? [corr.questionId]
              : [input.brief.objectives[0]!.questionId],
            includeDomains: corr?.domainHints?.length
              ? corr.domainHints
              : ["reuters.com", "apnews.com", "nytimes.com"],
            excludeDomains: ["senate.gov", "congress.gov"],
            maxResults: 5,
          };
        }
      } else if (stopDecision === "complete" || stopDecision === "hold") {
        state.stopped = true;
        toolTraceSummaries.push(`stop:${stopDecision}`);
        break;
      }
    }

    if (tool === "rank_and_intake") {
      const ids = (args.candidateIds as string[] | undefined) ?? [];
      if (ids.includes("__ALL__") || ids.length === 0) {
        args = { ...args, candidateIds: [...state.candidates.keys()] };
      }
    }

    if (tool === "search_web") {
      const blocked = stageBudgets.assertAllow("research", "search", {
        toolCall: true,
        query: true,
      });
      if (blocked) {
        notes.push(blocked);
        break;
      }
      if (
        recordDiversityAttemptFromSearchArgs({
          includeDomains: args.includeDomains as string[] | null,
        })
      ) {
        diversityAttempted = true;
      }
      for (const qid of (args.questionIds as string[] | undefined) ?? []) {
        const q = state.ledger.questions.find((x) => x.id === qid);
        touchObjective(
          objectiveAttempts,
          qid,
          (q?.intent ?? "dated_fact") as ObjectiveAttemptRecord["intent"],
          "search",
        );
      }
    }

    if (tool === "extract_content") {
      const blocked = stageBudgets.assertAllow("research", "extract", {
        toolCall: true,
        extract: true,
      });
      if (blocked) {
        notes.push(blocked);
        break;
      }
      for (const qid of (args.questionIds as string[] | undefined) ?? []) {
        const q = state.ledger.questions.find((x) => x.id === qid);
        touchObjective(
          objectiveAttempts,
          qid,
          (q?.intent ?? "dated_fact") as ObjectiveAttemptRecord["intent"],
          "extract",
        );
      }
    }

    if (tool === "evaluate_evidence") {
      const qid = String(args.questionId ?? "");
      const q = state.ledger.questions.find((x) => x.id === qid);
      touchObjective(
        objectiveAttempts,
        qid || "unknown",
        (q?.intent ?? "dated_fact") as ObjectiveAttemptRecord["intent"],
        "evaluate",
        String(args.rationale ?? ""),
      );
    }

    if (tool !== "search_web" && tool !== "extract_content") {
      const blocked = stageBudgets.assertAllow("research", "none", {
        toolCall: true,
      });
      if (blocked && tool !== "stop") {
        notes.push(blocked);
        break;
      }
    }

    const result = await host.execute(tool as never, args);
    toolTraceSummaries.push(
      `${tool}:${result.ok ? "ok" : "fail"}:${(result.warnings ?? []).join(",")}`.slice(
        0,
        160,
      ),
    );

    const billed = Number(result.costUsd ?? 0);
    if (tool === "search_web") {
      stageBudgets.record("research", {
        kind: "search",
        usd: billed,
        toolCall: true,
        query: true,
      });
    } else if (tool === "extract_content") {
      stageBudgets.record("research", {
        kind: "extract",
        usd: billed,
        toolCall: true,
        extract: true,
      });
    } else {
      stageBudgets.record("research", { kind: "none", toolCall: true });
    }

    if (tool === "extract_content" && result.ok) {
      const url = String(args.url ?? "");
      const key = normalizeRetrievalUrl(url);
      const cand = [...state.candidates.values()].find(
        (c) => normalizeRetrievalUrl(c.url) === key,
      );
      const excerpt = unwrapCanonicalSourceText(
        cand?.extractedBody ||
          String(
            (result.diagnostics as { excerpt?: string } | undefined)?.excerpt ??
              "",
          ),
      );
      const qids = Array.isArray(args.questionIds)
        ? (args.questionIds as string[])
        : [];
      retainedExtracts.set(key, {
        id: cand?.id ?? `extract:${key.slice(0, 24)}`,
        url,
        title: cand?.title ?? url,
        publisher: cand?.publisher ?? "",
        sourceClass: cand?.sourceClass ?? "secondary",
        independenceGroup: cand?.independenceGroup ?? "unknown",
        excerpt: excerpt.slice(0, 8000),
        quotations: [],
        questionIds: qids,
      });
    }

    for (const cand of state.candidates.values()) {
      if (!cand.extractedBody) continue;
      const key = normalizeRetrievalUrl(cand.url);
      const prev = retainedExtracts.get(key);
      retainedExtracts.set(key, {
        id: cand.id,
        url: cand.url,
        title: cand.title,
        publisher: cand.publisher,
        sourceClass: cand.sourceClass,
        independenceGroup: cand.independenceGroup,
        excerpt: unwrapCanonicalSourceText(cand.extractedBody).slice(0, 8000),
        quotations: prev?.quotations ?? [],
        questionIds: prev?.questionIds ?? [],
      });
    }

    if (forcedContinueCount >= 3 && tool === "search_web") {
      notes.push("diversity_force_cap_reached");
    }
    turn += 1;
  }

  // Stamp explicit unresolved reasons when capacity ended before assessment.
  const remToolsAtExit = Math.max(0, maxToolCalls - state.toolCalls);
  for (const obj of input.brief.objectives) {
    const q = state.ledger.questions.find((x) => x.id === obj.questionId);
    const attempt = objectiveAttempts.get(obj.questionId);
    if (!q) continue;
    if (attempt && attempt.evaluateAttempts > 0) continue;
    if (q.status === "answered") continue;
    if (!q.rationale) {
      q.rationale =
        remToolsAtExit <= 0
          ? "resources_exhausted_before_evidence_assessment"
          : "no_evidence_assessment_before_research_exit";
    }
  }
  const finalGate = assessResearchExitGate({
    brief: input.brief,
    state,
    maxQueries,
    maxExtracts,
    maxToolCalls,
    diversityAttempted,
    objectiveAttempts,
  });
  state.stopped = false;
  state.holdReason = undefined;
  state.directorHold = undefined;

  const spend = stageBudgets.snapshot("research");
  return {
    state,
    retainedExtracts,
    diversityAttempted,
    diversitySatisfied: finalGate.diversitySatisfied,
    corroborationSatisfied: finalGate.corroborationSatisfied,
    forcedContinueCount,
    toolTraceSummaries,
    notes,
    unresolvedReasons: finalGate.unresolvedReasons,
    stageSpend: {
      searchUsd: spend.searchUsd,
      extractUsd: spend.extractUsd,
      inferenceUsd: spend.inferenceUsd,
      spentUsd: spend.spentUsd,
      reservedUsd: spend.reservedUsd,
    },
  };
}

/** Scripted researcher for offline STRUCTURAL tests only. */
export function createScriptedV3Researcher(
  turns: LabV2AgentTurn[],
): LabV2AgentDirector {
  let i = 0;
  return async () => {
    const turn = turns[Math.min(i, turns.length - 1)]!;
    i += 1;
    return turn;
  };
}
