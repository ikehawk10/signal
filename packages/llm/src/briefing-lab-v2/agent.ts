/**
 * Lab V2 InvestigativeAgent — single bounded loop (Option A).
 * Default director is model-directed (completeJson). Scripted directors are tests-only.
 * HOLD when inference exhausted (no heuristic narrative).
 */
import {
  AgentToolNameSchema,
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
import type { LabCombinedBudget } from "../briefing-lab-budget.js";
import type { LabCheckpointStore } from "../briefing-lab-research.js";
import { labEvidencePacketFingerprint } from "../briefing-lab-research.js";
import { FixtureResearchProvider } from "../research/providers/fixture.js";
import { BriefingLabStageError } from "../briefing-lab-errors.js";
import {
  LAB_V2_BOUNDS,
  LabV2ToolHost,
  allowContinue,
  createInitialHostState,
  restoreHostState,
  serializeHostState,
  type LabV2HostStateSnapshot,
  type LabV2ToolHostOptions,
} from "./tool-host.js";
import {
  buildDirectorBudgetPolicy,
  investigativeSpentUsd,
  isOptionalConvergenceTool,
  resolveLifecyclePhase,
  type LabV2DirectorBudgetPolicy,
  type LifecycleBounds,
} from "./lifecycle.js";
import {
  fixtureWorld,
  type LabV2ExtractFixture,
  type LabV2FixtureWorldId,
} from "./fixtures.js";
import {
  LAB_V2_AGENT_PROMPT_VERSION,
  LAB_V2_DIRECTOR_CONTEXT_VERSION,
  LAB_V2_DIRECTOR_SCHEMA_VERSION,
} from "./constants.js";
import {
  buildLabV2DirectorContext,
  labV2DirectorContextFingerprint,
  type LabV2DirectorInvestigativeContext,
} from "./director-context.js";
import {
  buildLabV2DirectorPrompts,
  createLlmDirector,
  LAB_V2_DIRECTOR_FORMAT,
  labV2DirectorModelId,
  type CreateLlmDirectorOptions,
  type DirectorUnavailableDetails,
  type DirectorValidationEvent,
} from "./llm-director.js";
import {
  MockContentExtractAdapter,
  type ContentExtractPort,
} from "./extract.js";
import {
  MockSemanticClaimAssessor,
  assessNarrativeLedgerCoverage,
  type SemanticClaimAssessor,
} from "./semantic.js";
import type { SignalSpan, SignalTracer } from "../langsmith/tracer.js";
import {
  LANGSMITH_SPAN,
  recordBudgetExhaustion,
  recordDirectorValidationEvent,
  recordPublishHoldDecision,
  recordRecoveryAttempt,
  recordStateTransition,
  recordToolResult,
  spanNameForTool,
  withSpan,
} from "../langsmith/instrumentation.js";

export { LAB_V2_AGENT_PROMPT_VERSION };

export type LabV2AgentTurn =
  | { tool: AgentToolName; args: Record<string, unknown> }
  | {
      tool: "stop";
      args: {
        rationale: string;
        decision?: "hold" | "complete";
        unresolvedQuestionIds?: string[];
      };
    };

export type LabV2AgentDirectorInput = {
  turn: number;
  stateSummary: string;
  openQuestions: Array<{
    id: string;
    intent: string;
    status: string;
    text: string;
    domainHints: string[];
  }>;
  availableDocuments: Array<{
    id: string;
    sourceClass: string;
    publisher: string;
    url: string;
    title?: string;
  }>;
  lastTool?: string;
  storyTitle?: string;
  storySummary?: string;
  /** Bounded evidence-aware host context for grounded tool selection / narrative. */
  investigativeContext?: LabV2DirectorInvestigativeContext;
  /** Live phase + remaining budgets (authoritative; replaces static policy ceilings). */
  budgetPolicy?: LabV2DirectorBudgetPolicy;
};

export type LabV2AgentDirector = (
  input: LabV2AgentDirectorInput,
) => LabV2AgentTurn | null | Promise<LabV2AgentTurn | null>;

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
  packetFingerprint?: string;
  stateSummary?: string;
  model?: string;
  promptVersion?: string;
  inputFingerprint?: string;
  /** @deprecated retained for older test callers */
  tool?: string;
  argsSummary?: string;
}): string {
  return createHash("sha256")
    .update(
      [
        input.promptVersion ?? LAB_V2_AGENT_PROMPT_VERSION,
        input.storyId,
        String(input.turn),
        input.model ?? "",
        input.packetFingerprint ?? "",
        input.stateSummary ?? "",
        input.inputFingerprint ?? "",
        input.tool ?? "",
        input.argsSummary ?? "",
      ].join("|"),
    )
    .digest("hex");
}

function storyInputFingerprint(card: LabCandidateCard, slate: LabSlateItem): string {
  return createHash("sha256")
    .update(
      [
        card.id,
        card.title,
        card.snippet,
        card.topics.join(","),
        slate.researchObjectives.join(","),
        slate.whySelected,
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
    | "narrate"
    | "verify"
    | "stop" = "propose";
  const evaluated = new Set<string>();

  return ({ openQuestions, lastTool, availableDocuments }) => {
    void lastTool;
    const world = opts?.worldId ? fixtureWorld(opts.worldId) : null;
    const primary = openQuestions.find((q) => q.intent === "primary_document");
    const dated = openQuestions.find((q) => q.intent === "dated_fact");
    const corr = openQuestions.find((q) => q.intent === "independent_corroboration");
    const pickDocs = (preferPrimary: boolean): string[] => {
      const docs = availableDocuments ?? [];
      const primaryDocs = docs.filter((d) => d.sourceClass === "primary");
      const secondary = docs.filter((d) => d.sourceClass !== "primary");
      if (preferPrimary && primaryDocs.length) {
        return [...primaryDocs.slice(0, 1), ...secondary.slice(0, 2)].map(
          (d) => d.id,
        );
      }
      return docs.slice(0, 3).map((d) => d.id);
    };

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
        const preferPrimary = next.intent === "primary_document";
        return {
          tool: "evaluate_evidence",
          args: {
            questionId: next.id,
            status: "answered",
            supportingDocIds: pickDocs(preferPrimary),
            rationale: `scripted evaluate for ${next.intent}`,
          },
        };
      }
      // Skip low-weight leftovers — publication verifies finished narrative next.
      phase = "narrate";
    }

    if (phase === "narrate") {
      phase = opts?.forceHoldBeforeNarrative ? "stop" : "verify";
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
      // Narrative body assertions must appear in claimLedger for assessor-backed
      // coverage (deterministic matching cannot upgrade insufficient → supported).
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

      const body =
        world?.id === "corroborated_primary" ||
        world?.id === "authoritative_primary_solo" ||
        world?.id === "primary_buried" ||
        world?.id === "budget_starvation"
          ? `${claimText} Markets that had priced in a hold reacted as policymakers pointed to easing inflation.`
          : world?.id === "extract_needed"
            ? `${claimText} Remaining notification details are still under review.`
            : world?.id === "single_wire"
              ? "According to an Associated Press dispatch, the Federal Reserve cut interest rates by half a percentage point on March 15, 2026. Independent institutional confirmation was not retrieved in this packet."
              : world?.id === "secondary_flood"
                ? "Aggregated portals reported explosions near Kyiv overnight in March 2026. No originating institutional primary document was retrieved, so the core claim remains unresolved."
                : world?.id === "lexical_only_consequential"
                  ? `${claimText} Analysts discussed inflation and the federal funds rate in March 2026.`
                  : "Reporting described a policy-relevant development dated March 2026. Remaining gaps are listed as open questions rather than resolved facts.";

      const sourceIds = pickDocs(
        world?.id !== "secondary_flood" && world?.id !== "single_wire",
      );

      return {
        tool: "write_narrative",
        args: {
          headline,
          body,
          claimLedger: [
            {
              id: "c1",
              text: claimText,
              sourceIds,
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

    if (phase === "verify") {
      phase = "stop";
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

      const sourceIds = pickDocs(
        world?.id !== "secondary_flood" && world?.id !== "single_wire",
      );

      return {
        tool: "verify_claims",
        args: {
          claims: [
            {
              id: "c1",
              text: claimText,
              kind: "fact",
              consequential: true,
              sourceIds,
              allowAuthoritativePrimary: true,
            },
          ],
        },
      };
    }

    return {
      tool: "stop",
      args: {
        rationale: "High-weight questions resolved or marked unanswerable; stopping.",
        decision: "complete",
        unresolvedQuestionIds: [],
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
  extractAdapter?: ContentExtractPort;
  allowPaidExtract?: boolean;
  /**
   * Propagate founder-authorized paid search into ResearchProvider.search({ allowPaid }).
   * Strict budget reservation still applies; unpaid/offline must leave this false.
   */
  allowPaidSearch?: boolean;
  semanticAssessor?: SemanticClaimAssessor;
  /** Injected director (required for scripted offline tests). */
  director?: LabV2AgentDirector;
  /**
   * Default `llm`. `scripted` is tests-only and requires an explicit director
   * or worldId (creates createScriptedDirector).
   */
  directorMode?: "llm" | "scripted";
  worldId?: LabV2FixtureWorldId;
  inferenceExhausted?: boolean;
  maxQueries?: number;
  /**
   * @deprecated Use semanticAssessor / semanticOutcomeOverride on host.
   * Boolean override mapped to supported/insufficient for legacy tests.
   */
  semanticOverride?: (claimText: string) => boolean | null;
  primaryMode?: "fixture" | "live";
  combinedBudget?: LabCombinedBudget | null;
  checkpoints?: LabCheckpointStore;
  cacheOnly?: boolean;
  /**
   * Test-only: allow mock extract/semantic on allowPaidSearch path when the
   * Lab entrypoint injects explicit overrides. Production never sets this.
   */
  allowMockAdaptersOnLiveTestPath?: boolean;
  /**
   * Test-only: inject completeJson / repair knobs into the builtin LLM director
   * so offline suites can exercise validation diagnostics without paid calls.
   */
  llmDirectorOptions?: Pick<
    CreateLlmDirectorOptions,
    "completeJsonImpl" | "maxSchemaRepairs"
  >;
  /**
   * Optional LangSmith observability. Disabled tracers are no-ops.
   * Tracing never gates execution, spend, or publication.
   */
  tracer?: SignalTracer;
  /** Parent span (typically story span from Lab edition trace). */
  parentSpan?: SignalSpan;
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

  const semanticOutcomeOverride = input.semanticOverride
    ? (claimText: string) => {
        const o = input.semanticOverride!(claimText);
        if (o === null) return null;
        return o ? ("supported" as const) : ("insufficient" as const);
      }
    : undefined;

  // Live authorized path must receive real adapters — never silently default to mocks.
  if (input.allowPaidSearch === true && !input.worldId) {
    if (!input.extractAdapter || !input.semanticAssessor) {
      return heldResult(
        input,
        budgetPlan,
        "live_adapters_missing:extract_or_semantic",
      );
    }
    if (
      input.extractAdapter instanceof MockContentExtractAdapter ||
      input.extractAdapter.id === "mock_extract" ||
      input.semanticAssessor instanceof MockSemanticClaimAssessor
    ) {
      // Explicit test overrides may still pass mocks via Lab entrypoint; only
      // refuse implicit host defaults. Callers that intentionally inject mocks
      // must set allowMockAdaptersOnLiveTestPath.
      if (input.allowMockAdaptersOnLiveTestPath !== true) {
        return heldResult(
          input,
          budgetPlan,
          "live_adapters_refused_mock_on_authorized_path",
        );
      }
    }
  }

  const hostOpts: LabV2ToolHostOptions = {
    provider,
    budget: input.budget,
    providerId: provider.id,
    extractFixtures,
    extractAdapter: input.extractAdapter,
    allowPaidExtract: input.allowPaidExtract,
    allowPaidSearch: input.allowPaidSearch === true,
    // Live connectors only on the authorized paid research path; offline/tests stay fixture.
    primaryMode:
      input.primaryMode ??
      (input.allowPaidSearch === true && !input.worldId ? "live" : "fixture"),
    maxQueries: input.maxQueries ?? LAB_V2_BOUNDS.maxQueries,
    maxExtracts: LAB_V2_BOUNDS.maxExtracts,
    investigativeHeadroomUsd: budgetPlan.investigativeHeadroomUsd,
    extractBudgetUsd: budgetPlan.extractBudgetUsd,
    inferenceExhausted: input.inferenceExhausted,
    semanticAssessor: input.semanticAssessor,
    semanticOutcomeOverride,
  };

  const host = new LabV2ToolHost(state, hostOpts);

  const parentSpan = input.parentSpan ?? null;
  let agentSpan: SignalSpan | null = null;
  try {
    if (parentSpan) {
      agentSpan = await parentSpan.child({
        name: LANGSMITH_SPAN.investigativeAgent,
        runType: "chain",
        inputs: {
          storyId: input.card.id,
          title: input.card.title,
          researchEngine: "v2",
        },
        metadata: {
          storyId: input.card.id,
          researchEngine: "v2",
          promptVersion: LAB_V2_AGENT_PROMPT_VERSION,
          schemaVersion: LAB_V2_DIRECTOR_SCHEMA_VERSION,
        },
        tags: ["investigative-agent", "v2"],
      });
    } else if (input.tracer?.enabled) {
      agentSpan = await input.tracer.startSpan({
        name: LANGSMITH_SPAN.investigativeAgent,
        runType: "chain",
        inputs: {
          storyId: input.card.id,
          title: input.card.title,
          researchEngine: "v2",
        },
        metadata: {
          storyId: input.card.id,
          researchEngine: "v2",
          promptVersion: LAB_V2_AGENT_PROMPT_VERSION,
          schemaVersion: LAB_V2_DIRECTOR_SCHEMA_VERSION,
        },
        tags: ["investigative-agent", "v2"],
      });
    }
  } catch {
    agentSpan = null;
  }

  const directorMode = input.directorMode ?? "llm";
  const usingBuiltinLlmDirector = !input.director && directorMode === "llm";
  let directorUnavailableReason: string | undefined;
  let directorUnavailableDetails: DirectorUnavailableDetails | undefined;
  const pushDirectorDiagnostics = async (event: DirectorValidationEvent) => {
    const toolParse = AgentToolNameSchema.safeParse(
      event.tool ?? event.attemptedTool,
    );
    host.state.toolTrace.push({
      turn: host.state.toolTrace.length,
      ...(toolParse.success ? { tool: toolParse.data } : {}),
      ok: event.recovered === true,
      costUsd: 0,
      billed: false,
      costKind: "inference",
      summary: event.recovered
        ? `llm_director_schema_recovered:${event.reason}`
        : event.reason,
      diagnostics: {
        kind: event.recovered
          ? "llm_director_schema_recovered"
          : event.reason,
        directorTurn: event.turn,
        tool: event.tool,
        attemptedTool: event.attemptedTool,
        zodIssues: event.zodIssues ?? [],
        redactedContent: event.redactedContent ?? "",
        repairAttempted: event.repairAttempted === true,
        recovered: event.recovered === true,
        repairDeniedReason: event.repairDeniedReason,
      },
    });
    await recordDirectorValidationEvent(agentSpan, {
      reason: event.reason,
      turn: event.turn,
      tool: event.tool,
      attemptedTool: event.attemptedTool,
      zodIssues: event.zodIssues,
      redactedContent: event.redactedContent,
      repairAttempted: event.repairAttempted,
      recovered: event.recovered,
      repairDeniedReason: event.repairDeniedReason,
      schemaVersion: LAB_V2_DIRECTOR_SCHEMA_VERSION,
      promptVersion: LAB_V2_AGENT_PROMPT_VERSION,
      model: labV2DirectorModelId(),
    });
  };
  const recordDirectorUnavailable = (
    reason: string,
    details?: DirectorUnavailableDetails,
  ) => {
    // Trace persistence is via onValidationEvent (including malformed / empty).
    directorUnavailableReason = reason;
    directorUnavailableDetails = details ?? {
      reason,
      turn: -1,
    };
  };
  const director: LabV2AgentDirector =
    input.director ??
    (directorMode === "scripted"
      ? createScriptedDirector({
          worldId: input.worldId,
          maxSearches: input.maxQueries ?? 4,
          forceHoldBeforeNarrative: false,
        })
      : createLlmDirector({
          storyTitle: input.card.title,
          storySummary: input.card.snippet,
          cacheOnly: input.cacheOnly,
          completeJsonImpl: input.llmDirectorOptions?.completeJsonImpl,
          maxSchemaRepairs: input.llmDirectorOptions?.maxSchemaRepairs,
          onValidationEvent: pushDirectorDiagnostics,
          onUnavailable: recordDirectorUnavailable,
          onCall: ({ result }) => {
            // Attribute director (+ repair) spend to investigative remaining.
            // Combined ceiling already sees this via the usage ledger — do NOT
            // also recordSearchSpend (would double-count).
            const usd = Number(result.estimatedCostUsd ?? 0);
            if (usd > 0) {
              host.state.costs.agentInferenceUsd = Number(
                (host.state.costs.agentInferenceUsd + usd).toFixed(6),
              );
            }
          },
          reserveInference: input.combinedBudget
            ? (reserveInput) => {
                const est = input.combinedBudget!.estimateInferenceReserve({
                  system: reserveInput.system,
                  user: reserveInput.user,
                  formatSchema: reserveInput.formatSchema,
                  numPredict: reserveInput.numPredict,
                });
                return input.combinedBudget!.reserve(
                  est,
                  `${reserveInput.label}:${input.card.id}`,
                );
              }
            : undefined,
          releaseInference: input.combinedBudget
            ? (amount) => input.combinedBudget!.release(amount)
            : undefined,
        }));

  const modelId = labV2DirectorModelId();
  const inputFp = storyInputFingerprint(input.card, input.slateItem);
  let consecutiveNullDecisions = 0;
  let consecutiveTerminalOptionalRejects = 0;
  const lifecycleBounds = (): LifecycleBounds => ({
    maxToolCalls: LAB_V2_BOUNDS.maxToolCalls,
    maxQueries: hostOpts.maxQueries ?? LAB_V2_BOUNDS.maxQueries,
    maxExtracts: hostOpts.maxExtracts ?? LAB_V2_BOUNDS.maxExtracts,
    maxDurationMs: LAB_V2_BOUNDS.maxDurationMs,
    investigativeHeadroomUsd: budgetPlan.investigativeHeadroomUsd,
    combinedRemainingUsd: input.combinedBudget
      ? input.combinedBudget.remainingUsd()
      : null,
    reservedNarrativeUsd: budgetPlan.reservedForNarrativeSynthesisUsd,
    reservedVerifyUsd: budgetPlan.reservedForClaimVerificationUsd,
    reservedReviewUsd: budgetPlan.reservedForEditionReviewUsd,
  });

  let turn = 0;
  while (
    allowContinue(host.state, {
      maxToolCalls: LAB_V2_BOUNDS.maxToolCalls,
      maxQueries: hostOpts.maxQueries,
      investigativeRemainingUsd:
        budgetPlan.investigativeHeadroomUsd - investigativeSpentUsd(host.state),
      nextReserveUsd: 0.01,
    }) &&
    turn < LAB_V2_BOUNDS.maxToolCalls + 2
  ) {
    const bounds = lifecycleBounds();
    const prevPhase = host.state.phase;
    host.state.phase = resolveLifecyclePhase(host.state, bounds);
    if (prevPhase !== host.state.phase) {
      await recordStateTransition(agentSpan, {
        from: prevPhase,
        to: host.state.phase,
        turn,
        tool: "lifecycle",
      });
    }
    let budgetPolicy = buildDirectorBudgetPolicy(host.state, bounds);
    // Terminal band: drop pending-candidate gate so intake cannot starve synthesis.
    if (budgetPolicy.terminalBand && !host.state.candidateReviewSatisfied) {
      host.state.candidateReviewSatisfied = true;
      budgetPolicy = buildDirectorBudgetPolicy(host.state, bounds);
    }

    const openQuestions = host.state.ledger.questions.map((q) => ({
      id: q.id,
      intent: q.intent,
      status: q.status,
      text: q.text,
      domainHints: q.domainHints,
    }));
    let investigativeContext;
    try {
      investigativeContext = buildLabV2DirectorContext(host.state);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      await recordRecoveryAttempt(agentSpan, {
        reason: "director_context_hard_limit_exceeded",
        attempt: turn,
        outcome: "held",
        details: { error: reason },
      });
      return await finishHeld(
        input,
        budgetPlan,
        `director_context_hard_limit_exceeded:${reason}`,
        host,
        agentSpan,
      );
    }
    const packetDocuments = (host.state.packet?.documents ?? []).map((d) => ({
      id: d.id,
      sourceClass: d.sourceClass,
      publisher: d.publisher,
      url: d.url,
      title: d.title || host.state.candidates.get(d.id)?.title,
    }));
    // Keep packet evidence AND not-yet-intaken candidates visible/actionable.
    const pendingDocs = investigativeContext.candidateSources
      .filter((c) => !host.state.intakenIds.includes(c.id))
      .map((c) => ({
        id: c.id,
        sourceClass: c.sourceClass,
        publisher: c.publisher,
        url: c.url,
        title: c.title,
      }));
    const availableDocumentsForDirector =
      packetDocuments.length > 0
        ? [...packetDocuments, ...pendingDocs]
        : investigativeContext.candidateSources.map((c) => ({
            id: c.id,
            sourceClass: c.sourceClass,
            publisher: c.publisher,
            url: c.url,
            title: c.title,
          }));
    const stateSummary = compactStateSummary(host, budgetPolicy);
    const contextFp = labV2DirectorContextFingerprint(investigativeContext);
    const packetFp = host.state.packet
      ? labEvidencePacketFingerprint(host.state.packet)
      : "";
    const turnFp = labV2AgentTurnFingerprint({
      storyId: input.card.id,
      turn,
      packetFingerprint: packetFp,
      stateSummary: `${stateSummary}|ctx:${contextFp}|${LAB_V2_DIRECTOR_CONTEXT_VERSION}`,
      model: modelId,
      promptVersion: LAB_V2_AGENT_PROMPT_VERSION,
      inputFingerprint: inputFp,
    });

    let decision: LabV2AgentTurn | null = null;
    const cached =
      input.checkpoints?.loadAgentTurn(input.card.id, turn, turnFp) ?? null;

    // Full turn recovery: restore post-execution host state — skip director AND paid tools.
    if (
      cached?.ok &&
      cached.value.executionComplete &&
      cached.value.postState &&
      typeof cached.value.postState === "object"
    ) {
      restoreHostState(
        host,
        cached.value.postState as LabV2HostStateSnapshot,
      );
      if (host.state.stopped || cached.value.decision.tool === "stop") {
        break;
      }
      if (host.state.holdReason) break;
      turn += 1;
      continue;
    }

    if (cached?.ok) {
      // Decision-only checkpoint (legacy / incomplete) — still must re-execute tools.
      const tool = cached.value.decision.tool as AgentToolName | "stop";
      decision = {
        tool,
        args: cached.value.decision.args,
      } as LabV2AgentTurn;
    } else {
      // Builtin LLM director reserves per inference call (initial + repair)
      // using LAB_V2_DIRECTOR_FORMAT. Custom directors still get one reserve here.
      let reserved = 0;
      if (
        input.combinedBudget &&
        directorMode === "llm" &&
        !usingBuiltinLlmDirector
      ) {
        const prompts = buildLabV2DirectorPrompts({
          turn,
          stateSummary,
          openQuestions,
          availableDocuments: availableDocumentsForDirector,
          lastTool: host.state.lastTool,
          storyTitle: input.card.title,
          storySummary: input.card.snippet,
          investigativeContext,
          budgetPolicy,
        });
        try {
          const est = input.combinedBudget.estimateInferenceReserve({
            system: prompts.system,
            user: prompts.user,
            formatSchema: LAB_V2_DIRECTOR_FORMAT,
            numPredict: 900,
          });
          reserved = input.combinedBudget.reserve(
            est,
            `lab_v2_director:${input.card.id}:turn:${turn}`,
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          await recordBudgetExhaustion(agentSpan, {
            kind: "inference",
            reason: `inference_reserve_exhausted_director:${msg}`,
          });
          return await finishHeld(
            input,
            budgetPlan,
            `inference_reserve_exhausted_director:${msg}`,
            host,
            agentSpan,
          );
        }
      }

      try {
        decision = await withSpan(
          agentSpan,
          {
            name: LANGSMITH_SPAN.directorDecision,
            runType: "llm",
            inputs: {
              turn,
              openQuestionCount: openQuestions.length,
              lastTool: host.state.lastTool,
              candidateCount: investigativeContext.selection.candidatesIncluded,
              evidenceDocCount:
                investigativeContext.selection.documentsIncluded,
              contextTruncated: investigativeContext.selection.truncated,
            },
            metadata: {
              storyId: input.card.id,
              model: modelId,
              promptVersion: LAB_V2_AGENT_PROMPT_VERSION,
              schemaVersion: LAB_V2_DIRECTOR_SCHEMA_VERSION,
              contextVersion: LAB_V2_DIRECTOR_CONTEXT_VERSION,
            },
            tags: ["director"],
          },
          async () =>
            director({
              turn,
              stateSummary,
              openQuestions,
              availableDocuments: availableDocumentsForDirector,
              lastTool: host.state.lastTool,
              storyTitle: input.card.title,
              storySummary: input.card.snippet,
              investigativeContext,
              budgetPolicy,
            }),
        );
      } finally {
        if (reserved > 0 && input.combinedBudget) {
          input.combinedBudget.release(reserved);
        }
      }
    }

    if (!decision) {
      consecutiveNullDecisions += 1;
      if (directorUnavailableReason || consecutiveNullDecisions >= 2) {
        const issueHint =
          directorUnavailableDetails?.zodIssues?.[0] != null
            ? `:zod:${directorUnavailableDetails.zodIssues[0]}`
            : "";
        await recordRecoveryAttempt(agentSpan, {
          reason: directorUnavailableReason ?? "null_decision",
          attempt: consecutiveNullDecisions,
          outcome: "held",
          details: {
            zodIssues: directorUnavailableDetails?.zodIssues,
            repairAttempted: directorUnavailableDetails?.repairAttempted,
            attemptedTool: directorUnavailableDetails?.attemptedTool,
            tool: directorUnavailableDetails?.tool,
            repairDeniedReason: directorUnavailableDetails?.repairDeniedReason,
          },
        });
        return await finishHeld(
          input,
          budgetPlan,
          `llm_director_unavailable:${directorUnavailableReason ?? "null_decision"}${issueHint}`,
          host,
          agentSpan,
        );
      }
      await recordRecoveryAttempt(agentSpan, {
        reason: directorUnavailableReason ?? "null_decision",
        attempt: consecutiveNullDecisions,
        outcome: "retry",
      });
      turn += 1;
      continue;
    }
    consecutiveNullDecisions = 0;

    // Host-enforce phase allowlist (director may still propose banned tools).
    if (
      decision.tool !== "stop" &&
      !budgetPolicy.allowedTools.includes(decision.tool as AgentToolName)
    ) {
      const rejectedOptional =
        budgetPolicy.terminalBand && isOptionalConvergenceTool(decision.tool);
      host.state.toolTrace.push({
        turn: host.state.toolTrace.length,
        tool: decision.tool as AgentToolName,
        ok: false,
        costUsd: 0,
        billed: false,
        costKind: "none",
        summary: rejectedOptional
          ? `terminal_reserve_rejected:${decision.tool}`
          : `phase_tool_rejected:${host.state.phase}`,
        diagnostics: {
          phase: host.state.phase,
          terminalBand: budgetPolicy.terminalBand,
          allowedTools: budgetPolicy.allowedTools,
          rejectedTool: decision.tool,
        },
      });
      if (host.state.phase === "investigation") {
        host.state.phase = resolveLifecyclePhase(host.state, lifecycleBounds(), {
          forceConvergence: true,
        });
      }
      if (rejectedOptional) {
        consecutiveTerminalOptionalRejects += 1;
        // After repeated attempts to burn terminal capacity on optional tools,
        // force an explicit HOLD — never heuristic prose, never silent starvation.
        if (consecutiveTerminalOptionalRejects >= 2) {
          host.state.holdReason =
            "convergence_terminal_reserve_hold:optional_tools_rejected";
          host.state.directorHold = {
            rationale:
              "Host protected terminal synthesis/verify capacity; director kept requesting optional tools after the terminal reserve engaged.",
            unresolvedQuestionIds: host.state.ledger.questions
              .filter((q) => q.status === "open" || q.status === "partial")
              .map((q) => q.id),
          };
          host.state.stopped = true;
          break;
        }
      } else {
        consecutiveTerminalOptionalRejects = 0;
      }
      turn += 1;
      continue;
    }
    consecutiveTerminalOptionalRejects = 0;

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

    // Do NOT auto-attach arbitrary packet document IDs as claim support.
    // Directors (LLM or scripted tests) must supply explicit sourceIds.

    if (decision.tool === "write_narrative" && hostOpts.inferenceExhausted) {
      host.state.holdReason = "inference_exhausted_before_narrative";
      break;
    }

    // Reserve verification / narrative inference under combined ceiling when applicable.
    let stageReserved = 0;
    if (
      input.combinedBudget &&
      (decision.tool === "verify_claims" || decision.tool === "write_narrative")
    ) {
      try {
        const est = input.combinedBudget.estimateInferenceReserve({
          system: `lab_v2_${decision.tool}`,
          user: JSON.stringify(args).slice(0, 4000),
          numPredict: decision.tool === "write_narrative" ? 1200 : 800,
        });
        stageReserved = input.combinedBudget.reserve(
          est,
          `lab_v2_${decision.tool}:${input.card.id}`,
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        await recordBudgetExhaustion(agentSpan, {
          kind: "inference",
          reason: `inference_reserve_exhausted_${decision.tool}:${msg}`,
        });
        return await finishHeld(
          input,
          budgetPlan,
          `inference_reserve_exhausted_${decision.tool}:${msg}`,
          host,
          agentSpan,
        );
      }
    }

    await recordStateTransition(agentSpan, {
      from: host.state.lastTool ?? "start",
      to: decision.tool,
      turn,
      tool: decision.tool,
    });

    let result;
    try {
      result = await withSpan(
        agentSpan,
        {
          name: spanNameForTool(decision.tool),
          runType:
            decision.tool === "search_web" || decision.tool === "extract_content"
              ? "retriever"
              : decision.tool === "write_narrative" ||
                  decision.tool === "verify_claims"
                ? "llm"
                : "tool",
          inputs: {
            tool: decision.tool,
            args,
            turn,
          },
          metadata: {
            storyId: input.card.id,
            researchEngine: "v2",
          },
          tags: ["tool", decision.tool],
        },
        async (toolSpan) => {
          const executed = await host.execute(decision.tool, args);
          await recordToolResult(toolSpan, {
            tool: decision.tool,
            ok: executed.ok,
            costUsd: executed.costUsd,
            billed: executed.billed,
            costKind:
              decision.tool === "search_web"
                ? "search"
                : decision.tool === "extract_content"
                  ? "extract"
                  : decision.tool === "verify_claims" ||
                      decision.tool === "write_narrative"
                    ? "inference"
                    : "none",
            diagnostics: executed.diagnostics as
              | Record<string, unknown>
              | undefined,
            error: executed.ok
              ? undefined
              : String(
                  (executed.diagnostics as { error?: string } | undefined)
                    ?.error ?? "tool_failed",
                ),
          });
          return executed;
        },
      );
    } finally {
      if (stageReserved > 0 && input.combinedBudget) {
        input.combinedBudget.release(stageReserved);
      }
    }

    // Persist completed turn (decision + post-state) so restart skips paid re-execution.
    if (input.checkpoints) {
      input.checkpoints.writeAgentTurn({
        storyId: input.card.id,
        turn,
        fingerprint: turnFp,
        decision: { tool: decision.tool, args },
        packetFingerprint: host.state.packet
          ? labEvidencePacketFingerprint(host.state.packet)
          : packetFp,
        promptVersion: LAB_V2_AGENT_PROMPT_VERSION,
        model: modelId,
        stateSummary,
        inputFingerprint: inputFp,
        executionComplete: true,
        postState: serializeHostState(host.state),
        toolResult: {
          ok: result.ok,
          costUsd: result.costUsd ?? 0,
          billed: result.billed ?? false,
          costKind:
            decision.tool === "search_web"
              ? "search"
              : decision.tool === "extract_content"
                ? "extract"
                : decision.tool === "verify_claims" ||
                    decision.tool === "write_narrative"
                  ? "inference"
                  : "none",
        },
      });
    }

    if (
      decision.tool === "verify_claims" &&
      hostOpts.inferenceExhausted &&
      !result.ok
    ) {
      break;
    }
    if (decision.tool === "stop" && result.ok) break;
    if (
      decision.tool === "stop" &&
      !result.ok &&
      result.warnings?.includes("stop_rejected_open_mandatory_intents")
    ) {
      // Rejected complete-stop with open intents → enter convergence so HOLD/synthesis can run.
      host.state.phase = resolveLifecyclePhase(host.state, lifecycleBounds(), {
        forceConvergence: true,
      });
    }
    if (host.state.holdReason) break;
    turn += 1;
  }

  if (host.state.holdReason) {
    return await finishHeld(input, budgetPlan, host.state.holdReason, host, agentSpan);
  }

  // Publication gates validate the finished narrative's consequential claims —
  // never a preliminary ledger alone, and never with auto-filled doc IDs.
  if (host.state.narrative.body) {
    const narrativeClaims =
      host.state.claimLedger.length > 0
        ? host.state.claimLedger.map((c) => ({
            id: c.id,
            text: c.text,
            kind: c.epistemic === "attribution" ? "attribution" : "fact",
            consequential: c.consequential,
            sourceIds: c.sourceIds,
            allowAuthoritativePrimary: true,
          }))
        : [
            {
              id: "c_body",
              text:
                host.state.narrative.body.split(/[.!?]/)[0]?.trim() ||
                host.state.narrative.body.slice(0, 160),
              kind: "fact" as const,
              consequential: true,
              // Empty sourceIds fail closed — do not invent packet doc IDs.
              sourceIds: [] as string[],
              allowAuthoritativePrimary: true,
            },
          ];
    await host.execute("verify_claims", { claims: narrativeClaims });
  }

  if (!host.state.narrative.body) {
    // Prefer an explicit director HOLD if one was recorded; otherwise protected
    // synthesis was skipped/declined — still no heuristic prose.
    const hold =
      host.state.directorHold != null
        ? `director_hold:${host.state.directorHold.rationale.slice(0, 160)}`
        : "narrative_missing_hold_no_heuristic";
    return await finishHeld(input, budgetPlan, hold, host, agentSpan);
  }

  // Independent semantic coverage: missing / contradicted / unsupported block publication.
  // Live path requires assessor `supported` per assertion — deterministic cannot upgrade.
  const coverage = await withSpan(
    agentSpan,
    {
      name: LANGSMITH_SPAN.verifyClaims,
      runType: "chain",
      inputs: { phase: "narrative_coverage" },
      tags: ["semantic-coverage"],
    },
    async () =>
      assessNarrativeLedgerCoverage({
        body: host.state.narrative.body ?? "",
        claimLedger: host.state.claimLedger,
        assessor: host.semanticAssessor,
        requireAssessor: hostOpts.primaryMode === "live",
      }),
  );
  if (!coverage.covered) {
    const parts = [
      ...coverage.contradicted.map((m) => `contradicted:${m.slice(0, 48)}`),
      ...coverage.missing.map((m) => `missing:${m.slice(0, 48)}`),
      ...coverage.unsupported.map((m) => `unsupported:${m.slice(0, 48)}`),
    ];
    return await finishHeld(
      input,
      budgetPlan,
      `narrative_claim_coverage_failed:${parts.join("|")}`,
      host,
      agentSpan,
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

  await recordPublishHoldDecision(agentSpan, {
    decision: "publish",
    evidenceStatus: story.evidenceStatus,
    verificationLabels: labels as unknown as Record<string, unknown>,
  });
  try {
    await agentSpan?.end({
      outputs: {
        held: false,
        evidenceStatus: story.evidenceStatus,
        searchCostUsd: host.state.costs.searchCostUsd,
        extractCostUsd: host.state.costs.extractCostUsd,
      },
      status: "ok",
      metadata: {
        storyId: input.card.id,
        researchEngine: "v2",
        tavilySearchCostUsd: host.state.costs.searchCostUsd,
        tavilyExtractCostUsd: host.state.costs.extractCostUsd,
      },
    });
  } catch {
    /* fail-open */
  }

  return {
    packet: host.state.packet,
    story,
    diagnostics,
    budgetPlan,
    held: false,
  };
}

async function finishHeld(
  input: RunInvestigativeAgentInput,
  budgetPlan: LabV2BudgetPlan,
  holdReason: string,
  host: LabV2ToolHost | undefined,
  agentSpan: SignalSpan | null,
): Promise<InvestigativeAgentResult> {
  await recordPublishHoldDecision(agentSpan, {
    decision: "hold",
    reason: holdReason,
  });
  try {
    await agentSpan?.end({
      outputs: { held: true, holdReason },
      error: holdReason,
      status: "hold",
      metadata: { storyId: input.card.id, researchEngine: "v2" },
    });
  } catch {
    /* fail-open */
  }
  return heldResult(input, budgetPlan, holdReason, host);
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
  const unresolvedIds =
    host?.state.directorHold?.unresolvedQuestionIds ??
    host?.state.ledger.questions
      .filter((q) => q.status === "open" || q.status === "partial")
      .map((q) => q.id) ??
    [];
  const unresolvedNotes = unresolvedIds.map((id) => {
    const q = host?.state.ledger.questions.find((x) => x.id === id);
    return q ? `unresolved:${q.id}:${q.status}:${q.text.slice(0, 80)}` : `unresolved:${id}`;
  });
  const uncertaintyNotes = [
    holdReason,
    ...(host?.state.directorHold?.rationale
      ? [`director_rationale:${host.state.directorHold.rationale.slice(0, 240)}`]
      : []),
    ...unresolvedNotes,
  ];
  const story = LabStorySchema.parse({
    id: input.card.id,
    rank: input.slateItem.rank,
    headline: input.card.title,
    body: `This story was held and not published. Reason: ${holdReason}.`,
    facts: "",
    interpretation: "",
    uncertainty: "",
    implications: "",
    uncertaintyNotes,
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
    lifecyclePhase: host?.state.phase,
    directorHoldRationale: host?.state.directorHold?.rationale,
    unresolvedQuestionIds: unresolvedIds,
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

function compactStateSummary(
  host: LabV2ToolHost,
  budgetPolicy?: LabV2DirectorBudgetPolicy,
): string {
  const open = host.state.ledger.questions
    .filter((q) => q.status === "open" || q.status === "partial")
    .map((q) => `${q.id}:${q.intent}:${q.status}`)
    .join(",");
  const docs = (host.state.packet?.documents ?? [])
    .slice(0, 5)
    .map((d) => `${d.sourceClass}@${d.publisher}`)
    .join(",");
  // Keep fingerprint-stable: do not embed wall-clock remaining (remMs) here —
  // live duration/combined remaining still flow through budgetPolicy in prompts.
  const base = `phase=${host.state.phase} open=[${open}] docs=[${docs}] q=${host.state.queriesExecuted} x=${host.state.extractsExecuted} $s=${host.state.costs.searchCostUsd} $x=${host.state.costs.extractCostUsd}`;
  if (!budgetPolicy) return base;
  const r = budgetPolicy.remaining;
  return `${base} remTools=${r.toolCalls} remQ=${r.queries} remX=${r.extracts} remInv=$${r.investigativeUsd} synth=${budgetPolicy.synthesisOpportunity} reviewCands=${budgetPolicy.candidateReviewRequired}`;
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
