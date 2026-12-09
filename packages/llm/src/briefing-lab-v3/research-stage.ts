/**
 * V3 Research stage — bounded agentic loop reusing LabV2ToolHost.
 * write_narrative is banned here; journalism is a later dedicated stage.
 * Host refuses research-complete while diversity gate fails and remQ>0.
 */
import type {
  LabCandidateCard,
  LabSlateItem,
  LabV3ResearchBrief,
  ResearchProvider,
} from "@signal/domain";
import {
  LAB_V2_BOUNDS,
  LabV2ToolHost,
  createInitialHostState,
  type LabV2AgentDirector,
  type LabV2AgentTurn,
  type LabV2HostState,
} from "../briefing-lab-v2/index.js";
import type { ContentExtractPort } from "../briefing-lab-v2/extract.js";
import { normalizeRetrievalUrl } from "../briefing-lab-v2/lifecycle.js";
import {
  assessResearchExitGate,
  recordDiversityAttemptFromSearchArgs,
} from "./diversity.js";
import type { RetainedExtract } from "./dossier.js";
import { LAB_V3_DEFAULT_STAGE_BUDGETS } from "@signal/domain";

export type LabV3ResearchStageResult = {
  state: LabV2HostState;
  retainedExtracts: Map<string, RetainedExtract>;
  diversityAttempted: boolean;
  diversitySatisfied: boolean;
  forcedContinueCount: number;
  toolTraceSummaries: string[];
  notes: string[];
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
}): Promise<LabV3ResearchStageResult> {
  const budgets = LAB_V3_DEFAULT_STAGE_BUDGETS.research;
  const maxQueries = input.maxQueries ?? budgets.maxQueries;
  const maxToolCalls = input.maxToolCalls ?? budgets.maxToolCalls;
  const maxExtracts = input.maxExtracts ?? budgets.maxExtracts;

  const state = createInitialHostState({
    storyId: input.card.id,
    title: input.card.title,
    summary: input.card.snippet ?? "",
    topics: input.card.topics ?? [],
    slateObjectives: input.slateItem.researchObjectives ?? [],
  });
  // Seed questions from brief so ledger matches durable objectives.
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
    maxQueries,
    maxExtracts,
    extractAdapter: input.extractAdapter,
    allowPaidSearch: input.allowPaidSearch,
    allowPaidExtract: input.allowPaidExtract,
    primaryMode: "fixture",
    investigativeHeadroomUsd: 0.5,
  });

  const retainedExtracts = new Map<string, RetainedExtract>();
  let diversityAttempted = false;
  let forcedContinueCount = 0;
  const notes: string[] = [];
  const toolTraceSummaries: string[] = [];

  let turn = 0;
  while (turn < maxToolCalls + 2 && !state.stopped && !state.holdReason) {
    if (state.toolCalls >= maxToolCalls) break;

    const gate = assessResearchExitGate({
      brief: input.brief,
      state,
      maxQueries,
      maxExtracts,
      maxToolCalls,
      diversityAttempted,
    });

    const decision = await input.director({
      turn,
      stateSummary: `v3_research remQ=${gate.remQueries} remTools=${gate.remToolCalls} diversityAttempted=${diversityAttempted} diversitySatisfied=${gate.diversitySatisfied}`,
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
        ...[...state.candidates.values()].map((c) => ({
          id: c.id,
          title: c.title,
          url: c.url,
          publisher: c.publisher,
          sourceClass: c.sourceClass,
        })),
      ],
      lastTool: state.lastTool,
    });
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

    // Diversity gate: refuse premature stop/complete while resources remain.
    if (tool === "stop") {
      const stopDecision = String(args.decision ?? "hold");
      if (!gate.mayCompleteResearch) {
        forcedContinueCount += 1;
        notes.push(
          `research_exit_blocked:${gate.reasonBlocked}:forced_continue=${forcedContinueCount}`,
        );
        // Force a diversity-oriented search instead of exiting.
        tool = "search_web";
        const corr = input.brief.objectives.find(
          (o) => o.intent === "independent_corroboration",
        );
        args = {
          query:
            corr?.text?.slice(0, 160) ||
            `${input.card.title} independent corroboration`,
          questionIds: corr ? [corr.questionId] : [input.brief.objectives[0]!.questionId],
          includeDomains: corr?.domainHints?.length
            ? corr.domainHints
            : ["reuters.com", "apnews.com", "nytimes.com"],
          excludeDomains: ["senate.gov", "congress.gov"],
          maxResults: 5,
        };
      } else if (stopDecision === "complete" || stopDecision === "hold") {
        // Research-stage stop means freeze research — not final story HOLD.
        state.stopped = true;
        toolTraceSummaries.push(`stop:${stopDecision}`);
        break;
      }
    }

    if (tool === "search_web") {
      if (
        recordDiversityAttemptFromSearchArgs({
          includeDomains: args.includeDomains as string[] | null,
        })
      ) {
        diversityAttempted = true;
      }
    }

    if (tool === "rank_and_intake") {
      const ids = (args.candidateIds as string[] | undefined) ?? [];
      if (ids.includes("__ALL__") || ids.length === 0) {
        args = {
          ...args,
          candidateIds: [...state.candidates.keys()],
        };
      }
    }

    const result = await host.execute(tool as never, args);
    toolTraceSummaries.push(
      `${tool}:${result.ok ? "ok" : "fail"}:${(result.warnings ?? []).join(",")}`
        .slice(0, 160),
    );

    if (tool === "extract_content" && result.ok) {
      const url = String(args.url ?? "");
      const key = normalizeRetrievalUrl(url);
      const cand = [...state.candidates.values()].find(
        (c) => normalizeRetrievalUrl(c.url) === key,
      );
      const excerpt =
        cand?.extractedBody ||
        String(
          (result.diagnostics as { excerpt?: string } | undefined)?.excerpt ??
            "",
        );
      retainedExtracts.set(key, {
        id: cand?.id ?? `extract:${key.slice(0, 24)}`,
        url,
        title: cand?.title ?? url,
        publisher: cand?.publisher ?? "",
        sourceClass: cand?.sourceClass ?? "secondary",
        independenceGroup: cand?.independenceGroup ?? "unknown",
        excerpt: excerpt.slice(0, 8000),
        questionIds: Array.isArray(args.questionIds)
          ? (args.questionIds as string[])
          : [],
      });
      // Also retain from candidate map after host mutation.
      if (cand?.extractedBody) {
        retainedExtracts.set(key, {
          ...retainedExtracts.get(key)!,
          excerpt: cand.extractedBody.slice(0, 8000),
        });
      }
    }

    // After extract, prefer retaining host candidate extracted bodies.
    for (const cand of state.candidates.values()) {
      if (!cand.extractedBody) continue;
      const key = normalizeRetrievalUrl(cand.url);
      retainedExtracts.set(key, {
        id: cand.id,
        url: cand.url,
        title: cand.title,
        publisher: cand.publisher,
        sourceClass: cand.sourceClass,
        independenceGroup: cand.independenceGroup,
        excerpt: cand.extractedBody.slice(0, 8000),
        questionIds: [],
      });
    }

    if (forcedContinueCount >= 3 && tool === "search_web") {
      // Avoid infinite force loops in pathological directors.
      notes.push("diversity_force_cap_reached");
    }
    turn += 1;
  }

  // Clear research-stage stop flag so later stages aren't confused with story HOLD.
  const finalGate = assessResearchExitGate({
    brief: input.brief,
    state,
    maxQueries,
    maxExtracts,
    maxToolCalls,
    diversityAttempted,
  });
  state.stopped = false;
  state.holdReason = undefined;
  state.directorHold = undefined;

  return {
    state,
    retainedExtracts,
    diversityAttempted,
    diversitySatisfied: finalGate.diversitySatisfied,
    forcedContinueCount,
    toolTraceSummaries,
    notes,
  };
}

/** Scripted researcher for offline STRUCTURAL tests. */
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
