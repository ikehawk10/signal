/**
 * Host-enforced source-diversity / premature-exit guards for V3 research.
 * Domain-family count alone does NOT establish independent corroboration.
 */
import type { LabV3ResearchBrief, QuestionIntent } from "@signal/domain";
import { domainFamilyFromUrl } from "@signal/domain";
import type { LabV2HostState } from "../briefing-lab-v2/tool-host.js";

export type ObjectiveAttemptRecord = {
  questionId: string;
  intent: QuestionIntent;
  searchAttempts: number;
  extractAttempts: number;
  evaluateAttempts: number;
  lastRationale?: string;
};

export type DiversitySnapshot = {
  remQueries: number;
  remExtracts: number;
  remToolCalls: number;
  domainFamilies: string[];
  openBlockExitIntents: QuestionIntent[];
  diversityAttempted: boolean;
  /** Domain-family spread only — not corroboration. */
  domainDiversitySatisfied: boolean;
  /** Independent corroboration requires non-senate evidence + question attempt. */
  corroborationSatisfied: boolean;
  diversitySatisfied: boolean;
  mayCompleteResearch: boolean;
  reasonBlocked?: string;
  unresolvedReasons: string[];
};

function familiesFromState(state: LabV2HostState): string[] {
  const urls: string[] = [];
  for (const d of state.packet?.documents ?? []) {
    const u = (d as { url?: string }).url;
    if (u) urls.push(u);
  }
  for (const c of state.candidates.values()) urls.push(c.url);
  return [...new Set(urls.map(domainFamilyFromUrl))];
}

/** A diversity attempt means ≥1 search whose includeDomains are outside senate/congress-only. */
export function recordDiversityAttemptFromSearchArgs(args: {
  includeDomains?: string[] | null;
}): boolean {
  const domains = (args.includeDomains ?? [])
    .map((d) => d.toLowerCase())
    .filter(Boolean);
  if (domains.length === 0) return true;
  const onlySenate =
    domains.length > 0 &&
    domains.every(
      (d) => d.includes("senate.gov") || d.includes("congress.gov"),
    );
  return !onlySenate;
}

export function assessResearchExitGate(input: {
  brief: LabV3ResearchBrief;
  state: LabV2HostState;
  maxQueries: number;
  maxExtracts: number;
  maxToolCalls: number;
  diversityAttempted: boolean;
  objectiveAttempts: Map<string, ObjectiveAttemptRecord>;
}): DiversitySnapshot {
  const remQueries = Math.max(0, input.maxQueries - input.state.queriesExecuted);
  const remExtracts = Math.max(
    0,
    input.maxExtracts - input.state.extractsExecuted,
  );
  const remToolCalls = Math.max(0, input.maxToolCalls - input.state.toolCalls);
  const domainFamilies = familiesFromState(input.state);
  const openBlockExitIntents = input.brief.diversity.blockExitIntents.filter(
    (intent) =>
      input.state.ledger.questions.some(
        (q) =>
          q.intent === intent &&
          (q.status === "open" || q.status === "partial"),
      ),
  );

  const domainDiversitySatisfied =
    domainFamilies.length >= input.brief.diversity.minDistinctDomainFamilies ||
    (input.brief.diversity.requireSecondaryOrIndependentFamily &&
      domainFamilies.some((f) => f !== "us_senate" && f !== "us_congress") &&
      domainFamilies.length >= 1);

  const corrQuestion = input.state.ledger.questions.find(
    (q) => q.intent === "independent_corroboration",
  );
  const corrAttempt = corrQuestion
    ? input.objectiveAttempts.get(corrQuestion.id)
    : undefined;
  const nonSenateDocs = (input.state.packet?.documents ?? []).filter((d) => {
    const fam = domainFamilyFromUrl(String((d as { url?: string }).url ?? ""));
    return fam !== "us_senate" && fam !== "us_congress" && fam !== "unknown";
  });
  const corrAnswered =
    corrQuestion?.status === "answered" ||
    corrQuestion?.status === "unanswerable" ||
    corrQuestion?.status === "blocked";
  // Domain diversity alone never counts as corroboration.
  const corroborationSatisfied = Boolean(
    corrAnswered ||
      (corrAttempt &&
        corrAttempt.searchAttempts > 0 &&
        nonSenateDocs.length > 0 &&
        (corrQuestion?.status === "partial" ||
          (corrQuestion?.supportingDocIds.length ?? 0) > 0)),
  );

  const diversitySatisfied =
    domainDiversitySatisfied &&
    (!corrQuestion ||
      corroborationSatisfied ||
      corrQuestion.status === "unanswerable" ||
      corrQuestion.status === "blocked");

  const unresolvedReasons: string[] = [];
  for (const obj of input.brief.objectives) {
    const q = input.state.ledger.questions.find(
      (x) => x.id === obj.questionId || x.intent === obj.intent,
    );
    const attempt = input.objectiveAttempts.get(obj.questionId);
    if (!q) {
      unresolvedReasons.push(`${obj.intent}:missing_ledger_question`);
      continue;
    }
    if (q.status === "answered") continue;
    const parts: string[] = [`${obj.intent}:${q.status}`];
    if (obj.requireSearchAttempt && (!attempt || attempt.searchAttempts < 1)) {
      parts.push("no_question_specific_search");
    }
    if (!attempt || attempt.evaluateAttempts < 1) {
      parts.push("no_evidence_assessment");
      if (remToolCalls <= 0) {
        parts.push("resources_exhausted_before_evidence_assessment");
      }
    }
    if (q.rationale) parts.push(`rationale:${q.rationale.slice(0, 80)}`);
    else if (attempt?.lastRationale)
      parts.push(`rationale:${attempt.lastRationale.slice(0, 80)}`);
    else parts.push("no_explicit_unresolved_reason");
    unresolvedReasons.push(parts.join("|"));
  }

  const resourcesRemain = remQueries > 0 && remToolCalls > 0;
  let mayCompleteResearch = true;
  let reasonBlocked: string | undefined;

  const openPrimaryOrCorr = openBlockExitIntents.length > 0;
  const needsDiversityAttempt =
    openPrimaryOrCorr &&
    (!input.diversityAttempted || !domainDiversitySatisfied);
  const needsCorrAttempt =
    Boolean(corrQuestion) &&
    (corrQuestion!.status === "open" || corrQuestion!.status === "partial") &&
    !corroborationSatisfied &&
    (!corrAttempt || corrAttempt.searchAttempts < 1);

  // Protected capacity: require evidence assessment attempts while tool calls remain.
  // Does NOT require every objective to be answered — only that each was assessed
  // (answered|partial|blocked|unanswerable) or that capacity is exhausted.
  const unevaluatedObjectives = input.brief.objectives.filter((obj) => {
    const attempt = input.objectiveAttempts.get(obj.questionId);
    return !attempt || attempt.evaluateAttempts < 1;
  });
  const needsEvidenceAssessment =
    unevaluatedObjectives.length > 0 && remToolCalls > 0;

  if (
    input.brief.stopRules.requireDiversityBeforeExit &&
    resourcesRemain &&
    (needsDiversityAttempt || needsCorrAttempt)
  ) {
    mayCompleteResearch = false;
    reasonBlocked = needsCorrAttempt
      ? "corr_gate:open_corroboration_without_question_specific_diversity_attempt"
      : "diversity_gate:open_intents_with_remaining_queries_without_satisfied_diversity";
  }

  // Feasible resources remain with remQ>0 and open primary/corr without diversity attempt.
  if (
    resourcesRemain &&
    openPrimaryOrCorr &&
    !input.diversityAttempted
  ) {
    mayCompleteResearch = false;
    reasonBlocked =
      reasonBlocked ??
      "exit_blocked:remQ_with_open_primary_or_corr_and_no_diversity_attempt";
  }

  if (needsEvidenceAssessment) {
    mayCompleteResearch = false;
    reasonBlocked =
      reasonBlocked ??
      `assessment_gate:unevaluated_objectives=${unevaluatedObjectives
        .map((o) => o.intent)
        .join(",")}`;
  }

  return {
    remQueries,
    remExtracts,
    remToolCalls,
    domainFamilies,
    openBlockExitIntents,
    diversityAttempted: input.diversityAttempted,
    domainDiversitySatisfied,
    corroborationSatisfied,
    diversitySatisfied,
    mayCompleteResearch,
    reasonBlocked,
    unresolvedReasons,
  };
}
