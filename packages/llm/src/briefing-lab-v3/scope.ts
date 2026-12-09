/**
 * V3 Scope stage — durable ResearchBrief (deterministic from slate + card).
 * LLM refinement is optional later; offline/default path needs no paid calls.
 */
import {
  LabV3ResearchBriefSchema,
  slateObjectivesToMandatoryIntents,
  type LabCandidateCard,
  type LabSlateItem,
  type LabV3ResearchBrief,
  type QuestionIntent,
} from "@signal/domain";

function objectiveForIntent(
  intent: QuestionIntent,
  card: LabCandidateCard,
): {
  text: string;
  successCriteria: string;
  domainHints: string[];
  minIndependenceGroups: number;
  weight: number;
} {
  const title = card.title;
  switch (intent) {
    case "primary_document":
      return {
        text: `What primary-source record establishes the core facts behind "${title}"?`,
        successCriteria:
          "Identify an official transcript, hearing page, filing, or primary statement with date and attributable wording.",
        domainHints: ["senate.gov", "congress.gov", "sec.gov", "justice.gov"],
        minIndependenceGroups: 1,
        weight: 1,
      };
    case "independent_corroboration":
      return {
        text: `What independent reporting or records corroborate or challenge the central claims in "${title}"?`,
        successCriteria:
          "Find at least one non-duplicate independence group (e.g. wire/press distinct from the primary host family) with concrete attributable facts.",
        domainHints: ["reuters.com", "apnews.com", "nytimes.com", "wsj.com"],
        minIndependenceGroups: 1,
        weight: 0.9,
      };
    case "dated_fact":
      return {
        text: `What dated factual outcome occurred regarding "${title}"?`,
        successCriteria:
          "Pin a calendar date and venue from a citable source; do not invent dates.",
        domainHints: [],
        minIndependenceGroups: 1,
        weight: 0.85,
      };
    case "counterevidence":
      return {
        text: `What contrary statements or records complicate "${title}"?`,
        successCriteria:
          "Locate attributable counter-claims or prior statements with dates/scope.",
        domainHints: ["reuters.com", "nvidia.com"],
        minIndependenceGroups: 1,
        weight: 0.75,
      };
    default:
      return {
        text: `Clarify material context for "${title}" (${intent}).`,
        successCriteria: "Cite a specific source that answers the clarification.",
        domainHints: [],
        minIndependenceGroups: 1,
        weight: 0.5,
      };
  }
}

export function buildLabV3ResearchBrief(input: {
  card: LabCandidateCard;
  slateItem: LabSlateItem;
}): LabV3ResearchBrief {
  const intents = slateObjectivesToMandatoryIntents(
    input.slateItem.researchObjectives ?? [],
  );
  // Always ensure primary + corroboration objectives for diversity pressure.
  const ensured = new Set<QuestionIntent>([
    ...intents,
    "primary_document",
    "independent_corroboration",
    "dated_fact",
  ]);
  const objectives = [...ensured].map((intent) => {
    const o = objectiveForIntent(intent, input.card);
    return {
      questionId: `q_${intent}`,
      intent,
      text: o.text,
      successCriteria: o.successCriteria,
      domainHints: o.domainHints,
      minIndependenceGroups: o.minIndependenceGroups,
      requireSearchAttempt: true,
      weight: o.weight,
    };
  });

  return LabV3ResearchBriefSchema.parse({
    storyId: input.card.id,
    headlineSeed: input.card.title,
    summarySeed: input.card.snippet ?? "",
    objectives,
    diversity: {
      requireSecondaryOrIndependentFamily: true,
      minDistinctDomainFamilies: 2,
      blockExitIntents: ["primary_document", "independent_corroboration"],
    },
    stopRules: {
      requireDiversityBeforeExit: true,
      allowHoldWhenUnusable: true,
    },
    createdAt: new Date().toISOString(),
  });
}
