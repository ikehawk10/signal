/**
 * Host-enforced source-diversity / premature-exit guards for V3 research.
 */
import type { LabV3ResearchBrief, QuestionIntent } from "@signal/domain";
import { domainFamilyFromUrl } from "@signal/domain";
import type { LabV2HostState } from "../briefing-lab-v2/tool-host.js";

export type DiversitySnapshot = {
  remQueries: number;
  remExtracts: number;
  remToolCalls: number;
  domainFamilies: string[];
  openBlockExitIntents: QuestionIntent[];
  diversityAttempted: boolean;
  diversitySatisfied: boolean;
  mayCompleteResearch: boolean;
  reasonBlocked?: string;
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
  if (domains.length === 0) return true; // unrestricted search counts as diversity attempt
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
  const diversitySatisfied =
    domainFamilies.length >= input.brief.diversity.minDistinctDomainFamilies ||
    (input.brief.diversity.requireSecondaryOrIndependentFamily &&
      domainFamilies.some((f) => f !== "us_senate" && f !== "us_congress") &&
      domainFamilies.length >= 1);

  const resourcesRemain = remQueries > 0 && remToolCalls > 0;
  let mayCompleteResearch = true;
  let reasonBlocked: string | undefined;
  if (
    input.brief.stopRules.requireDiversityBeforeExit &&
    resourcesRemain &&
    openBlockExitIntents.length > 0 &&
    (!input.diversityAttempted || !diversitySatisfied)
  ) {
    mayCompleteResearch = false;
    reasonBlocked =
      "diversity_gate:open_intents_with_remaining_queries_without_satisfied_diversity";
  }

  return {
    remQueries,
    remExtracts,
    remToolCalls,
    domainFamilies,
    openBlockExitIntents,
    diversityAttempted: input.diversityAttempted,
    diversitySatisfied,
    mayCompleteResearch,
    reasonBlocked,
  };
}
