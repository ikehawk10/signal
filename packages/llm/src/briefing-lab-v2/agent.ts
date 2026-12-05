/**
 * Lab V2 InvestigativeAgent — single bounded loop (Option A).
 * AI proposes tool calls; host enforces. HOLD when inference exhausted (no heuristic narrative).
 */
import {
  LabStorySchema,
  LabV2StoryDiagnosticsSchema,
  computeLabV2VerificationLabels,
  bodyPassesCompletenessGate,
  planLabV2Budget,
  type AgentToolName,
  type EvidencePacket,
  type LabCandidateCard,
  type LabSlateItem,
  type LabStory,
  type LabV2BudgetPlan,
  type LabV2StoryDiagnostics,
  type ResearchProvider,
} from "@signal/domain";
import { createHash } from "node:crypto";
import type { ResearchBudgetTracker } from "../research/budgets.js";
import { FixtureResearchProvider } from "../research/providers/fixture.js";
import {
  LAB_V2_BOUNDS,
  LabV2ToolHost,
  allowContinue,
  createInitialHostState,
  type LabV2ToolHostOptions,
} from "./tool-host.js";
import {
  fixtureWorld,
  type LabV2ExtractFixture,
  type LabV2FixtureWorldId,
} from "./fixtures.js";

export const LAB_V2_AGENT_PROMPT_VERSION = "signal-briefing-lab-v2-agent-1";

export type LabV2AgentTurn =
  | { tool: AgentToolName; args: Record<string, unknown> }
  | { tool: "stop"; args: { rationale: string } };

export type LabV2AgentDirector = (input: {
  turn: number;
  stateSummary: string;
  openQuestions: Array<{ id: string; intent: string; status: string; text: string; domainHints: string[] }>;
  lastTool?: string;
}) => LabV2AgentTurn | null;

export type InvestigativeAgentResult = {
  packet: EvidencePacket | null;
  story: LabStory;
  diagnostics: LabV2StoryDiagnostics;
  budgetPlan: LabV2BudgetPlan;
  held: boolean;
};

export function labV2AgentTurnFingerprint(input: {
  storyId: string;
  turn: number;
  tool: string;
  argsSummary: string;
  packetFingerprint?: string;
}): string {
  return createHash("sha256")
    .update(
      [
        LAB_V2_AGENT_PROMPT_VERSION,
        input.storyId,
        String(input.turn),
        input.tool,
        input.argsSummary,
        input.packetFingerprint ?? "",
      ].join("|"),
    )
    .digest("hex");
}

/**
 * Deterministic offline director — encodes editorial policy for mocked worlds.
 * Prefer domain-targeted search / discover_primary for primary_document;
 * evaluate before re-search; extract when snippets thin; HOLD when told exhausted.
 */
export function createScriptedDirector(opts?: {
  worldId?: LabV2FixtureWorldId;
  maxSearches?: number;
  forceHoldBeforeNarrative?: boolean;
  semanticFailClaimIds?: string[];
}): LabV2AgentDirector {
  const maxSearches = opts?.maxSearches ?? 4;
  let searches = 0;
  let phase:
    | "propose"
    | "search_primary"
    | "search_corr"
    | "discover"
    | "rank"
    | "extract"
    | "evaluate"
    | "verify"
    | "narrate"
    | "stop" = "propose";
  const evaluated = new Set<string>();

  return ({ openQuestions, lastTool }) => {
    void lastTool;
    const world = opts?.worldId ? fixtureWorld(opts.worldId) : null;
    const primary = openQuestions.find((q) => q.intent === "primary_document");
    const dated = openQuestions.find((q) => q.intent === "dated_fact");
    const corr = openQuestions.find((q) => q.intent === "independent_corroboration");

    if (phase === "propose") {
      phase = "search_primary";
      const title = world?.story.title ?? "the event";
      return {
        tool: "propose_questions",
        args: {
          questions: [
            {
              id: "q_primary",
              text: `What originating institutional document establishes the core action in "${title}" and on what date in 2026?`,
              intent: "primary_document",
              successCriteria:
                "Retrieve an institutional primary URL whose excerpt states the action and date.",
              domainHints: world?.story.topics.some((t) => /fed|econom|rate/i.test(t))
                ? ["federalreserve.gov"]
                : world?.story.topics.some((t) => /sec|filing/i.test(t))
                  ? ["sec.gov"]
                  : [],
              weight: 1,
            },
            {
              id: "q_dated",
              text: `What dated factual outcome occurred regarding "${title}" in March or February 2026?`,
              intent: "dated_fact",
              successCriteria: "Cite a dated action or figure from evidence excerpts.",
              domainHints: [],
              weight: 0.9,
            },
            {
              id: "q_corr",
              text: `Which independent outlets corroborate the core dated fact about "${title}"?`,
              intent: "independent_corroboration",
              successCriteria: "Two independence groups report the same dated fact.",
              domainHints: [],
              weight: 0.7,
            },
            {
              id: "q_hist",
              text: `What historical analogue helps contextualize "${title}"?`,
              intent: "historical_analogue",
              successCriteria: "Optional historical colour with a dated parallel.",
              domainHints: [],
              weight: 0.2,
            },
          ],
        },
      };
    }

    if (phase === "search_primary") {
      searches += 1;
      if (world?.id === "secondary_flood") {
        phase = "discover";
      } else {
        phase = maxSearches <= 1 ? "rank" : "search_corr";
      }
      const domains = primary?.domainHints?.length
        ? primary.domainHints
        : world?.story.topics.some((t) => /sec|filing/i.test(t))
          ? ["sec.gov"]
          : ["federalreserve.gov"];
      return {
        tool: "search_web",
        args: {
          query: `${world?.story.title ?? "event"}`.trim(),
          questionIds: [primary?.id ?? "q_primary", dated?.id ?? "q_dated"],
          includeDomains: domains,
          excludeDomains: ["yahoo.com", "msn.com", "aol.com", "youtube.com"],
          maxResults: 5,
        },
      };
    }

    if (phase === "search_corr") {
      searches += 1;
      phase = "rank";
      return {
        tool: "search_web",
        args: {
          query: world?.story.title ?? "dated policy decision March 2026",
          questionIds: [corr?.id ?? dated?.id ?? "q_dated"],
          includeDomains: [],
          excludeDomains: ["yahoo.com", "msn.com", "aol.com", "youtube.com"],
          maxResults: 5,
        },
      };
    }

    if (phase === "discover") {
      phase = "rank";
      return {
        tool: "discover_primary",
        args: {
          connectorId:
            opts?.worldId === "extract_needed" ? "sec_edgar" : "federal_reserve",
          questionIds: [primary?.id ?? "q_primary"],
          eventHints: { titles: [world?.story.title ?? ""] },
        },
      };
    }

    if (phase === "rank") {
      phase = opts?.worldId === "extract_needed" ? "extract" : "evaluate";
      return {
        tool: "rank_and_intake",
        args: {
          candidateIds: ["__ALL__"],
          slotPolicy: {
            reservePrimary: 1,
            reserveIndependent: 2,
            maxTotal: 8,
          },
        },
      };
    }

    if (phase === "extract") {
      phase = "evaluate";
      const url = world?.extracts?.[0]?.url ?? world?.documents[0]?.url;
      return {
        tool: "extract_content",
        args: {
          url,
          questionIds: [dated?.id ?? primary?.id ?? "q_dated"],
          maxChars: 8000,
        },
      };
    }

    if (phase === "evaluate") {
      const priority = openQuestions.filter(
        (q) =>
          !evaluated.has(q.id) &&
          (q.status === "open" || q.status === "partial") &&
          (q.intent === "primary_document" ||
            q.intent === "dated_fact" ||
            q.intent === "independent_corroboration"),
      );
      const next = priority[0];
      if (next) {
        evaluated.add(next.id);
        return {
          tool: "evaluate_evidence",
          args: {
            questionId: next.id,
            status: "answered",
            supportingDocIds: [],
            rationale: `scripted evaluate for ${next.intent}`,
          },
        };
      }
      // Skip low-weight leftovers — stop() only requires primary/corr terminal.
      phase = "verify";
    }

    if (phase === "verify") {
      phase = opts?.forceHoldBeforeNarrative ? "stop" : "narrate";
      if (opts?.forceHoldBeforeNarrative) {
        return {
          tool: "verify_claims",
          args: {
            claims: [
              {
                id: "c1",
                text: "Placeholder claim that will not be narrated due to HOLD.",
                kind: "fact",
                consequential: true,
                sourceIds: [],
              },
            ],
          },
        };
      }
      const world = opts?.worldId ? fixtureWorld(opts.worldId) : null;
      const claimText =
        world?.id === "lexical_only_consequential"
          ? "The central bank cut the federal funds rate by 50 basis points to 4.00–4.25 percent on March 15, 2026."
          : world?.id === "extract_needed"
            ? "On February 9, 2026, the registrant determined that a cybersecurity incident had a material impact affecting approximately 2.4 million customer records."
            : world?.id === "authoritative_primary_solo" ||
                world?.id === "corroborated_primary" ||
                world?.id === "primary_buried" ||
                world?.id === "single_wire" ||
                world?.id === "budget_starvation"
              ? "The Federal Open Market Committee decided to lower the target range for the federal funds rate by 50 basis points to 4.00–4.25 percent on March 15, 2026."
              : world?.id === "secondary_flood"
                ? "Overnight strikes were reported near Kyiv in March 2026 according to aggregated portals."
                : "A material policy decision was announced on March 15, 2026.";

      return {
        tool: "verify_claims",
        args: {
          claims: [
            {
              id: "c1",
              text: claimText,
              kind: "fact",
              consequential: true,
              sourceIds: [],
              allowAuthoritativePrimary: true,
            },
          ],
        },
      };
    }

    if (phase === "narrate") {
      phase = "stop";
      if (opts?.forceHoldBeforeNarrative) {
        return {
          tool: "write_narrative",
          args: {
            headline: "Held",
            body: "This should not publish.",
            claimLedger: [],
            uncertaintyNotes: [],
          },
        };
      }
      const world = opts?.worldId ? fixtureWorld(opts.worldId) : null;
      const headline = world?.story.title ?? "Developments under review";
      const body =
        world?.id === "corroborated_primary" ||
        world?.id === "authoritative_primary_solo" ||
        world?.id === "primary_buried" ||
        world?.id === "budget_starvation"
          ? "The Federal Reserve cut its benchmark rate by 50 basis points on March 15, 2026, lowering the federal funds target range to 4.00–4.25 percent. The FOMC statement cited easing inflation as policymakers surprised markets that had priced in a hold."
          : world?.id === "extract_needed"
            ? "A public company disclosed a material cybersecurity incident in an SEC Form 8-K. On February 9, 2026, the registrant determined unauthorized access affected approximately 2.4 million customer records and notified regulators the same day."
            : world?.id === "single_wire"
              ? "According to an Associated Press dispatch, the Federal Reserve cut interest rates by half a percentage point on March 15, 2026. Independent institutional confirmation was not retrieved in this packet."
              : world?.id === "secondary_flood"
                ? "Aggregated portals reported explosions near Kyiv overnight in March 2026. No originating institutional primary document was retrieved, so the core claim remains unresolved."
                : "Reporting described a policy-relevant development dated March 2026. Remaining gaps are listed as open questions rather than resolved facts.";

      return {
        tool: "write_narrative",
        args: {
          headline,
          body,
          claimLedger: [
            {
              id: "c1",
              text: body.split(". ")[0] + ".",
              sourceIds: [],
              epistemic: "fact",
            },
          ],
          uncertaintyNotes:
            world?.id === "secondary_flood" || world?.id === "single_wire"
              ? ["Primary institutional document not retrieved or not corroborated."]
              : [],
        },
      };
    }

    return {
      tool: "stop",
      args: {
        rationale: "High-weight questions resolved or marked unanswerable; stopping.",
      },
    };
  };
}


export type RunInvestigativeAgentInput = {
  card: LabCandidateCard;
  slateItem: LabSlateItem;
  provider: ResearchProvider;
  budget?: ResearchBudgetTracker;
  budgetPlan?: LabV2BudgetPlan;
  totalCeilingUsd?: number;
  storyCountForBudget?: number;
  extractFixtures?: LabV2ExtractFixture[];
  director?: LabV2AgentDirector;
  worldId?: LabV2FixtureWorldId;
  inferenceExhausted?: boolean;
  maxQueries?: number;
  semanticOverride?: (claimText: string) => boolean | null;
  primaryMode?: "fixture" | "live";
};

export async function runInvestigativeAgent(
  input: RunInvestigativeAgentInput,
): Promise<InvestigativeAgentResult> {
  const budgetPlan =
    input.budgetPlan ??
    planLabV2Budget({
      totalCeilingUsd: input.totalCeilingUsd ?? 0.75,
      storyCount: input.storyCountForBudget ?? 8,
    });

  if (
    budgetPlan.investigativeHeadroomUsd <= 0 &&
    (input.totalCeilingUsd ?? 0.75) > 0
  ) {
    return heldResult(input, budgetPlan, "budget_reserve_post_stages_exhausted");
  }

  if (input.inferenceExhausted) {
    return heldResult(
      input,
      budgetPlan,
      "inference_exhausted_before_investigative_loop",
    );
  }

  let provider = input.provider;
  let extractFixtures = input.extractFixtures;
  if (input.worldId) {
    const world = fixtureWorld(input.worldId);
    provider = new FixtureResearchProvider({
      documents: world.documents,
      costPerQueryUsd: 0.01,
    });
    extractFixtures = extractFixtures ?? world.extracts;
  }

  const state = createInitialHostState({
    storyId: input.card.id,
    title: input.card.title,
    summary: input.card.snippet,
    topics: input.card.topics,
    slateObjectives: input.slateItem.researchObjectives,
  });

  const hostOpts: LabV2ToolHostOptions = {
    provider,
    budget: input.budget,
    providerId: provider.id,
    extractFixtures,
    primaryMode: input.primaryMode ?? "fixture",
    maxQueries: input.maxQueries ?? LAB_V2_BOUNDS.maxQueries,
    investigativeHeadroomUsd: budgetPlan.investigativeHeadroomUsd,
    extractBudgetUsd: budgetPlan.extractBudgetUsd,
    inferenceExhausted: input.inferenceExhausted,
    semanticOverride: input.semanticOverride,
  };

  const host = new LabV2ToolHost(state, hostOpts);
  const director =
    input.director ??
    createScriptedDirector({
      worldId: input.worldId,
      maxSearches: input.maxQueries ?? 4,
      forceHoldBeforeNarrative: false,
    });

  let turn = 0;
  while (
    allowContinue(host.state, {
      maxToolCalls: LAB_V2_BOUNDS.maxToolCalls,
      maxQueries: hostOpts.maxQueries,
      investigativeRemainingUsd:
        budgetPlan.investigativeHeadroomUsd -
        host.state.costs.searchCostUsd -
        host.state.costs.extractCostUsd,
      nextReserveUsd: 0.01,
    }) &&
    turn < LAB_V2_BOUNDS.maxToolCalls + 2
  ) {
    const openQuestions = host.state.ledger.questions.map((q) => ({
      id: q.id,
      intent: q.intent,
      status: q.status,
      text: q.text,
      domainHints: q.domainHints,
    }));
    const decision = director({
      turn,
      stateSummary: compactStateSummary(host),
      openQuestions,
      lastTool: host.state.lastTool,
    });
    if (!decision) {
      turn += 1;
      continue;
    }

    let args = decision.args;
    if (decision.tool === "rank_and_intake") {
      const ids = (args as { candidateIds?: string[] }).candidateIds ?? [];
      if (ids.includes("__ALL__") || ids.length === 0) {
        args = {
          ...args,
          candidateIds: [...host.state.candidates.keys()],
        };
      }
      if ((args as { candidateIds: string[] }).candidateIds.length === 0) {
        turn += 1;
        const q = openQuestions[0];
        await host.execute("search_web", {
          query: input.card.title,
          questionIds: [q?.id ?? "q_dated"],
          includeDomains: q?.domainHints ?? [],
          excludeDomains: [],
          maxResults: 5,
        });
        continue;
      }
    }

    if (decision.tool === "evaluate_evidence") {
      const docs = host.state.packet?.documents ?? [];
      const a = args as {
        questionId: string;
        status: string;
        supportingDocIds: string[];
        rationale: string;
      };
      if (!a.supportingDocIds?.length && docs.length) {
        const q = host.state.ledger.questions.find((x) => x.id === a.questionId);
        const pick =
          q?.intent === "primary_document"
            ? docs.filter((d) => d.sourceClass === "primary")
            : docs;
        a.supportingDocIds = (pick.length ? pick : docs).slice(0, 3).map((d) => d.id);
        args = a;
      }
    }

    if (decision.tool === "verify_claims") {
      const docs = host.state.packet?.documents ?? [];
      const a = args as {
        claims: Array<{ sourceIds: string[]; text: string }>;
      };
      for (const c of a.claims) {
        if (!c.sourceIds?.length) {
          c.sourceIds = docs.slice(0, 3).map((d) => d.id);
        }
      }
      args = a;
    }

    if (decision.tool === "write_narrative" && hostOpts.inferenceExhausted) {
      host.state.holdReason = "inference_exhausted_before_narrative";
      break;
    }

    const result = await host.execute(decision.tool, args);
    if (
      decision.tool === "verify_claims" &&
      hostOpts.inferenceExhausted &&
      !result.ok
    ) {
      break;
    }
    if (decision.tool === "stop" && result.ok) break;
    if (host.state.holdReason) break;
    turn += 1;
  }

  if (host.state.holdReason) {
    return heldResult(input, budgetPlan, host.state.holdReason, host);
  }

  if (!host.state.verified && host.state.narrative.body) {
    await host.execute("verify_claims", {
      claims: [
        {
          id: "c_auto",
          text:
            host.state.narrative.body.split(/[.!?]/)[0] ||
            host.state.narrative.body.slice(0, 120),
          kind: "fact",
          consequential: true,
          sourceIds: (host.state.packet?.documents ?? [])
            .slice(0, 3)
            .map((d) => d.id),
        },
      ],
    });
  }

  if (!host.state.narrative.body) {
    return heldResult(
      input,
      budgetPlan,
      "narrative_missing_hold_no_heuristic",
      host,
    );
  }

  const completeness = bodyPassesCompletenessGate(host.state.narrative.body);
  const primaryAnswered = host.state.ledger.questions.some(
    (q) => q.intent === "primary_document" && q.status === "answered",
  );
  const labels = computeLabV2VerificationLabels({
    claimLedger: host.state.claimLedger,
    packet: host.state.packet,
    primaryQuestionAnswered: primaryAnswered,
  });

  const evidenceStatus = labels.verified
    ? "verified"
    : labels.grounded
      ? "grounded"
      : labels.held
        ? "held"
        : "unsupported";

  const reasons = [
    ...completeness.reasons,
    ...(!labels.verified && labels.grounded ? ["V2_GROUNDED_NOT_VERIFIED"] : []),
    ...(!labels.grounded ? ["V2_NOT_GROUNDED"] : []),
    ...host.state.claimLedger
      .filter((c) => c.consequential && c.verification.semanticOk !== true)
      .map((c) => `SEMANTIC_FAIL:${c.id}`),
  ];

  const citations = (host.state.packet?.documents ?? []).slice(0, 6).map((d) => ({
    label: d.publisher || d.title,
    url: d.url,
  }));

  const story = LabStorySchema.parse({
    id: input.card.id,
    rank: input.slateItem.rank,
    headline: host.state.narrative.headline || input.card.title,
    body: host.state.narrative.body,
    facts: "",
    interpretation: "",
    uncertainty: "",
    implications: "",
    uncertaintyNotes: host.state.narrative.uncertaintyNotes,
    theme: input.slateItem.theme,
    groupId: input.slateItem.groupId,
    whyIncluded: input.slateItem.whySelected,
    sourcesUsed: (host.state.packet?.documents ?? []).map((d) => d.id),
    factualClaims: host.state.claimLedger.map((c) => ({
      text: c.text,
      sourceIds: c.sourceIds,
    })),
    citations,
    packetId: host.state.packet?.packetId,
    evidenceStatus,
    accuracyGate: labels.verified && completeness.pass ? "pass" : "fail",
    accuracyGateReasons: reasons,
    plausibility: completeness.pass ? "pass" : "fail",
    plausibilityReasons: completeness.reasons,
    researchEngine: "v2",
    verificationLabels: labels,
  });

  const diagnostics = LabV2StoryDiagnosticsSchema.parse({
    storyId: input.card.id,
    questionLedger: host.state.ledger,
    toolTrace: host.state.toolTrace,
    costs: host.state.costs,
    verificationLabels: labels,
    primaryDocCount: (host.state.packet?.documents ?? []).filter(
      (d) => d.sourceClass === "primary",
    ).length,
    independentGroupCount: new Set(
      (host.state.packet?.documents ?? []).map((d) => d.independenceGroup),
    ).size,
    aggregatorDemotedCount: Number(
      (host.state.toolTrace.find((t) => t.tool === "rank_and_intake")?.diagnostics
        .aggregatorDemoted as number | undefined) ?? 0,
    ),
  });

  return {
    packet: host.state.packet,
    story,
    diagnostics,
    budgetPlan,
    held: false,
  };
}

function heldResult(
  input: RunInvestigativeAgentInput,
  budgetPlan: LabV2BudgetPlan,
  holdReason: string,
  host?: LabV2ToolHost,
): InvestigativeAgentResult {
  const labels = computeLabV2VerificationLabels({
    claimLedger: host?.state.claimLedger ?? [],
    packet: host?.state.packet,
    primaryQuestionAnswered: false,
    holdReason,
  });
  const story = LabStorySchema.parse({
    id: input.card.id,
    rank: input.slateItem.rank,
    headline: input.card.title,
    body: `This story was held and not published. Reason: ${holdReason}.`,
    facts: "",
    interpretation: "",
    uncertainty: "",
    implications: "",
    uncertaintyNotes: [holdReason],
    theme: input.slateItem.theme,
    groupId: input.slateItem.groupId,
    whyIncluded: input.slateItem.whySelected,
    sourcesUsed: [],
    factualClaims: [],
    citations: [],
    packetId: host?.state.packet?.packetId,
    evidenceStatus: "held",
    accuracyGate: "fail",
    accuracyGateReasons: ["HELD", holdReason],
    plausibility: "fail",
    plausibilityReasons: ["HELD"],
    holdReason,
    researchEngine: "v2",
    verificationLabels: labels,
  });
  const diagnostics = LabV2StoryDiagnosticsSchema.parse({
    storyId: input.card.id,
    questionLedger: host?.state.ledger,
    toolTrace: host?.state.toolTrace ?? [],
    costs: host?.state.costs ?? {},
    verificationLabels: labels,
    holdReason,
    primaryDocCount: (host?.state.packet?.documents ?? []).filter(
      (d) => d.sourceClass === "primary",
    ).length,
    independentGroupCount: 0,
    aggregatorDemotedCount: 0,
  });
  return {
    packet: host?.state.packet ?? null,
    story,
    diagnostics,
    budgetPlan,
    held: true,
  };
}

function compactStateSummary(host: LabV2ToolHost): string {
  const open = host.state.ledger.questions
    .filter((q) => q.status === "open" || q.status === "partial")
    .map((q) => `${q.id}:${q.intent}:${q.status}`)
    .join(",");
  const docs = (host.state.packet?.documents ?? [])
    .slice(0, 5)
    .map((d) => `${d.sourceClass}@${d.publisher}`)
    .join(",");
  return `open=[${open}] docs=[${docs}] q=${host.state.queriesExecuted} x=${host.state.extractsExecuted} $s=${host.state.costs.searchCostUsd} $x=${host.state.costs.extractCostUsd}`;
}

/** Build Lab V2 edition review request — full prose, not 280-char stubs. */
export function buildLabV2ReviewRequest(stories: LabStory[]): {
  system: string;
  user: string;
  formatSchema: Record<string, unknown>;
  numPredict: number;
} {
  const payload = stories.map((s) => ({
    id: s.id,
    rank: s.rank,
    headline: s.headline,
    body: s.body ?? `${s.facts}\n${s.interpretation}\n${s.implications}`,
    uncertaintyNotes: s.uncertaintyNotes ?? [],
    evidenceStatus: s.evidenceStatus,
    verificationLabels: s.verificationLabels,
    citations: s.citations,
  }));
  return {
    system: [
      "You are the Briefing Lab V2 edition editor.",
      "Stories use natural journalistic body prose — there is no Facts/Interpretation/Implications section format.",
      "Drop stories that are incomplete mid-sentence, redundant, or held/unverified when leads require verified.",
      "Keep a coherent edition of 5–10 stories when possible.",
      "Return JSON only.",
    ].join(" "),
    user: JSON.stringify({ stories: payload }, null, 2),
    formatSchema: {
      type: "object",
      additionalProperties: false,
      required: [
        "keptIds",
        "removed",
        "redundancyNotes",
        "balanceNotes",
        "coherenceNotes",
        "significanceNotes",
        "overallNote",
      ],
      properties: {
        keptIds: { type: "array", items: { type: "string" } },
        removed: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["id", "reason"],
            properties: {
              id: { type: "string" },
              reason: { type: "string" },
            },
          },
        },
        redundancyNotes: { type: "array", items: { type: "string" } },
        balanceNotes: { type: "array", items: { type: "string" } },
        coherenceNotes: { type: "array", items: { type: "string" } },
        significanceNotes: { type: "array", items: { type: "string" } },
        overallNote: { type: "string" },
      },
    },
    numPredict: 1200,
  };
}
