/**
 * Lab V2 tool host — AI proposes; host enforces budgets, SSRF, schemas, stops.
 */
import {
  EvidenceDocumentSchema,
  EvidenceExcerptSchema,
  EvidencePacketSchema,
  QuestionLedgerSchema,
  SlotPolicySchema,
  ToolResultBaseSchema,
  assessClaimCorroboration,
  candidateToPrimaryDocument,
  contentHash,
  discoverPrimary,
  filterPrimaryCandidatesForEvent,
  gateRetrievalUrl,
  isSeoBaitSuccessCriteria,
  questionLooksSpecific,
  rankLabV2Candidates,
  selectWithSlotPolicy,
  slateObjectivesToMandatoryIntents,
  type AgentToolName,
  type EditorialQuestion,
  type EvidencePacket,
  type LabV2StoryCostBreakdown,
  type LabV2ToolTraceEntry,
  type PrimaryConnectorId,
  type QuestionLedger,
  type QuestionStatus,
  type ResearchProvider,
  type ResearchQuery,
  type ResearchResult,
  type SlotPolicy,
} from "@signal/domain";
import { z } from "zod";
import type { ResearchBudgetTracker } from "../research/budgets.js";
import type { FixtureDocument } from "../research/providers/fixture.js";
import { FixtureResearchProvider } from "../research/providers/fixture.js";
import {
  selectRelevantPassage,
  unwrapCanonicalSourceText,
  wrapCanonicalForLlmEntry,
} from "../briefing-lab-v3/source-text.js";
import {
  searchAttemptUsd,
  worstCaseExtractReserveUsd,
  worstCaseSearchReserveForV2,
} from "./cost-estimates.js";
import type { LabV2ExtractFixture } from "./fixtures.js";
import { LAB_V2_BOUNDS } from "./constants.js";
import {
  createContentExtractAdapter,
  type ContentExtractPort,
  type RetrievalPermission,
} from "./extract.js";
import {
  MockSemanticClaimAssessor,
  type SemanticClaimAssessor,
} from "./semantic.js";
import {
  DiscoverPrimaryArgsSchema,
  EvaluateEvidenceArgsSchema,
  ExtractContentArgsSchema,
  ProposeQuestionsArgsSchema,
  RankAndIntakeArgsSchema,
  SearchWebArgsSchema,
  StopArgsSchema,
  VerifyClaimsArgsSchema,
  WriteNarrativeArgsSchema,
} from "./tool-args.js";
import {
  normalizeRetrievalUrl,
  type LabV2LifecyclePhase,
} from "./lifecycle.js";

export { LAB_V2_BOUNDS } from "./constants.js";

export type LabV2Candidate = {
  id: string;
  url: string;
  title: string;
  snippet: string;
  publisher: string;
  publishedAt?: string;
  sourceClass: "primary" | "wire" | "secondary" | "opinion" | "dataset";
  independenceGroup: string;
  vendorScore?: number;
  retrievedAt: string;
  fromConnector?: boolean;
  connectorId?: string;
  rawSnippet: string;
  extractedBody?: string;
  /** Normalized URL key after a successful extract (dedupe). */
  extractUrlKey?: string;
  /** Content hash of extracted body (dedupe across mirror URLs). */
  extractContentHash?: string;
};

export type LabV2HostState = {
  storyId: string;
  title: string;
  summary: string;
  topics: string[];
  slateObjectives: string[];
  ledger: QuestionLedger;
  candidates: Map<string, LabV2Candidate>;
  intakenIds: string[];
  packet: EvidencePacket | null;
  toolTrace: LabV2ToolTraceEntry[];
  costs: LabV2StoryCostBreakdown;
  queriesExecuted: number;
  /** Reconstructable query history for packet diagnostics. */
  queryHistory: Array<{
    id: string;
    text: string;
    objective: string;
    resultCount: number;
  }>;
  extractsExecuted: number;
  toolCalls: number;
  startedAtMs: number;
  claimLedger: import("@signal/domain").ClaimLedgerEntry[];
  narrative: {
    headline?: string;
    body?: string;
    uncertaintyNotes: string[];
  };
  stopped: boolean;
  stopReason?: string;
  holdReason?: string;
  verified: boolean;
  lastTool?: AgentToolName;
  /** investigation | convergence — host-authoritative lifecycle phase. */
  phase: LabV2LifecyclePhase;
  /** Normalized URL keys that already have extracted bodies (no second charge). */
  extractedUrlKeys: string[];
  /** Content hashes already extracted. */
  extractedContentHashes: string[];
  /**
   * When true, pending non-intaken candidates have been considered
   * (rank_and_intake or explicit skip via evaluate/stop hold notes).
   */
  candidateReviewSatisfied: boolean;
  /** Director HOLD payload when stop(decision=hold) succeeds. */
  directorHold?: {
    rationale: string;
    unresolvedQuestionIds: string[];
  };
};

export type LabV2ToolHostOptions = {
  provider: ResearchProvider;
  budget?: ResearchBudgetTracker;
  providerId?: string;
  /** Mock extract bodies keyed by URL (offline). */
  extractFixtures?: LabV2ExtractFixture[];
  /** Injected extract adapter (live Tavily / mock). */
  extractAdapter?: ContentExtractPort;
  /** When true, paid extract adapter may bill (founder-authorized). */
  allowPaidExtract?: boolean;
  /**
   * When true, ResearchProvider.search may bill (founder-authorized paid search).
   * Must stay false unless explicitly authorized — providers refuse network otherwise.
   */
  allowPaidSearch?: boolean;
  /** Force fixture primary connectors. Live only on authorized paid research path. */
  primaryMode?: "fixture" | "live";
  maxQueries?: number;
  maxExtracts?: number;
  investigativeHeadroomUsd?: number;
  extractBudgetUsd?: number;
  /** When true, refuse write_narrative / semantic verify — HOLD. */
  inferenceExhausted?: boolean;
  /**
   * Genuine semantic assessor (LLM or mock entailment).
   * Keyword heuristics must not be passed as semantic verification.
   */
  semanticAssessor?: SemanticClaimAssessor;
  /**
   * Test-only outcome override for MockSemanticClaimAssessor.
   * Maps claim text → supported/contradicted/insufficient; null = use mock entailment.
   */
  semanticOutcomeOverride?: (
    claimText: string,
  ) => "supported" | "contradicted" | "insufficient" | null;
};

const ProposeArgs = ProposeQuestionsArgsSchema;
const SearchArgs = SearchWebArgsSchema;
const DiscoverArgs = DiscoverPrimaryArgsSchema;
const ExtractArgs = ExtractContentArgsSchema;
const RankArgs = RankAndIntakeArgsSchema;
const EvaluateArgs = EvaluateEvidenceArgsSchema;
const VerifyArgs = VerifyClaimsArgsSchema;
const NarrativeArgs = WriteNarrativeArgsSchema;
const StopArgs = StopArgsSchema;

function classifyFromUrl(
  url: string,
  hint?: FixtureDocument["sourceClass"],
): LabV2Candidate["sourceClass"] {
  if (hint) return hint;
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (
      /\.(gov|mil)$/.test(host) ||
      host.includes("federalreserve") ||
      host.includes("sec.gov") ||
      host.includes("bls.gov")
    ) {
      return "primary";
    }
    if (host.includes("apnews")) return "wire";
    if (host.includes("reuters") || host.includes("afp")) return "secondary";
  } catch {
    /* ignore */
  }
  return "secondary";
}

function independenceFromUrl(url: string, publisher?: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return publisher ?? "unknown";
  }
}

export function createInitialHostState(input: {
  storyId: string;
  title: string;
  summary: string;
  topics: string[];
  slateObjectives: string[];
}): LabV2HostState {
  return {
    storyId: input.storyId,
    title: input.title,
    summary: input.summary,
    topics: input.topics,
    slateObjectives: input.slateObjectives,
    ledger: QuestionLedgerSchema.parse({
      storyId: input.storyId,
      questions: [],
      mandatoryIntentsFromSlate: slateObjectivesToMandatoryIntents(
        input.slateObjectives,
      ),
    }),
    candidates: new Map(),
    intakenIds: [],
    packet: null,
    toolTrace: [],
    costs: {
      searchCostUsd: 0,
      extractCostUsd: 0,
      agentInferenceUsd: 0,
      narrativeUsd: 0,
      verificationUsd: 0,
      editionReviewUsd: 0,
    },
    queriesExecuted: 0,
    queryHistory: [],
    extractsExecuted: 0,
    toolCalls: 0,
    startedAtMs: Date.now(),
    claimLedger: [],
    narrative: { uncertaintyNotes: [] },
    stopped: false,
    verified: false,
    phase: "investigation",
    extractedUrlKeys: [],
    extractedContentHashes: [],
    candidateReviewSatisfied: true,
  };
}

export function allowContinue(state: LabV2HostState, opts?: {
  maxToolCalls?: number;
  maxQueries?: number;
  maxDurationMs?: number;
  investigativeRemainingUsd?: number;
  nextReserveUsd?: number;
}): boolean {
  if (state.stopped || state.holdReason) return false;
  const maxTools = opts?.maxToolCalls ?? LAB_V2_BOUNDS.maxToolCalls;
  const maxQ = opts?.maxQueries ?? LAB_V2_BOUNDS.maxQueries;
  const maxMs = opts?.maxDurationMs ?? LAB_V2_BOUNDS.maxDurationMs;
  if (state.toolCalls >= maxTools) return false;
  if (state.queriesExecuted >= maxQ && state.lastTool === "search_web") {
    // still allow extract/evaluate/verify/narrative
  }
  if (Date.now() - state.startedAtMs > maxMs) return false;
  if (
    opts?.investigativeRemainingUsd !== undefined &&
    opts.nextReserveUsd !== undefined &&
    opts.investigativeRemainingUsd + 1e-9 < opts.nextReserveUsd
  ) {
    return false;
  }
  const openHigh = state.ledger.questions.filter(
    (q) =>
      (q.intent === "primary_document" || q.intent === "dated_fact") &&
      (q.status === "open" || q.status === "partial"),
  );
  const allTerminal = state.ledger.questions.length > 0 &&
    state.ledger.questions.every(
      (q) =>
        q.status === "answered" ||
        q.status === "unanswerable" ||
        q.status === "blocked",
    );
  if (allTerminal && state.verified && state.narrative.body) return false;
  void openHigh;
  return true;
}

function pushTrace(
  state: LabV2HostState,
  entry: Omit<LabV2ToolTraceEntry, "turn">,
): void {
  state.toolTrace.push({
    turn: state.toolTrace.length,
    ...entry,
  });
}

/** Wrap canonical text for LLM entry — never slice the result. */
function wrapUntrusted(text: string, url: string): string {
  return wrapCanonicalForLlmEntry({
    label: `retrieved:${url}`,
    body: unwrapCanonicalSourceText(text),
    url,
  });
}

export class LabV2ToolHost {
  readonly opts: LabV2ToolHostOptions;
  state: LabV2HostState;
  readonly extractAdapter: ContentExtractPort;
  readonly semanticAssessor: SemanticClaimAssessor;

  constructor(state: LabV2HostState, opts: LabV2ToolHostOptions) {
    this.state = state;
    this.opts = opts;
    this.extractAdapter =
      opts.extractAdapter ??
      createContentExtractAdapter({
        providerId: "fixture",
        mockFixtures: (opts.extractFixtures ?? []).map((e) => ({
          url: e.url,
          body: e.body,
          costUsd: e.costUsd,
        })),
      });
    this.semanticAssessor =
      opts.semanticAssessor ??
      new MockSemanticClaimAssessor(opts.semanticOutcomeOverride);
  }

  async execute(
    tool: AgentToolName,
    rawArgs: unknown,
  ): Promise<z.infer<typeof ToolResultBaseSchema> & { data?: unknown }> {
    if (this.state.stopped) {
      return ToolResultBaseSchema.parse({
        ok: false,
        warnings: ["already_stopped"],
        costUsd: 0,
        billed: false,
        diagnostics: { tool },
      });
    }
    this.state.toolCalls += 1;
    this.state.lastTool = tool;

    try {
      switch (tool) {
        case "propose_questions":
          return this.proposeQuestions(rawArgs);
        case "search_web":
          return await this.searchWeb(rawArgs);
        case "discover_primary":
          return await this.discoverPrimaryTool(rawArgs);
        case "extract_content":
          return await this.extractContent(rawArgs);
        case "rank_and_intake":
          return this.rankAndIntake(rawArgs);
        case "evaluate_evidence":
          return this.evaluateEvidence(rawArgs);
        case "verify_claims":
          return await this.verifyClaims(rawArgs);
        case "write_narrative":
          return this.writeNarrative(rawArgs);
        case "stop":
          return this.stop(rawArgs);
        default:
          return ToolResultBaseSchema.parse({
            ok: false,
            warnings: [`unknown_tool:${tool}`],
            diagnostics: {},
          });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const result = ToolResultBaseSchema.parse({
        ok: false,
        warnings: [`tool_error:${message}`],
        diagnostics: { tool },
      });
      pushTrace(this.state, {
        tool,
        ok: false,
        costUsd: 0,
        billed: false,
        costKind: "none",
        summary: message,
        diagnostics: {},
      });
      return result;
    }
  }

  private proposeQuestions(rawArgs: unknown) {
    const args = ProposeArgs.parse(rawArgs);
    const warnings: string[] = [];
    const mandatory = slateObjectivesToMandatoryIntents(
      this.state.slateObjectives,
    );
    const questions: EditorialQuestion[] = [];
    for (const q of args.questions) {
      if (isSeoBaitSuccessCriteria(q.successCriteria)) {
        warnings.push(`rejected_seo_bait:${q.id}`);
        continue;
      }
      if (!questionLooksSpecific(q)) {
        warnings.push(`rejected_nonspecific:${q.id}`);
        continue;
      }
      questions.push({
        ...q,
        status: "open",
        supportingDocIds: [],
      });
    }
    // Ensure mandatory intents present
    for (const intent of mandatory) {
      if (!questions.some((q) => q.intent === intent)) {
        const seed = this.seedQuestionForIntent(intent);
        questions.push(seed);
        warnings.push(`host_seeded_mandatory:${intent}`);
      }
    }
    questions.sort((a, b) => b.weight - a.weight);
    this.state.ledger = QuestionLedgerSchema.parse({
      storyId: this.state.storyId,
      questions: questions.slice(0, LAB_V2_BOUNDS.maxQuestions),
      mandatoryIntentsFromSlate: mandatory,
    });
    const result = ToolResultBaseSchema.parse({
      ok: this.state.ledger.questions.length > 0,
      warnings,
      costUsd: 0,
      billed: false,
      diagnostics: {
        questionCount: this.state.ledger.questions.length,
        intents: this.state.ledger.questions.map((q) => q.intent),
      },
    });
    pushTrace(this.state, {
      tool: "propose_questions",
      ok: result.ok,
      costUsd: 0,
      billed: false,
      costKind: "none",
      summary: `questions=${this.state.ledger.questions.length}`,
      diagnostics: result.diagnostics,
    });
    return { ...result, data: { ledger: this.state.ledger } };
  }

  private seedQuestionForIntent(
    intent: EditorialQuestion["intent"],
  ): EditorialQuestion {
    const title = this.state.title;
    const map: Record<EditorialQuestion["intent"], EditorialQuestion> = {
      primary_document: {
        id: "q_primary_host",
        text: `What originating institutional document establishes the core action in "${title}" and on what date?`,
        intent: "primary_document",
        successCriteria:
          "Retrieve an institutional .gov or connector primary URL whose excerpt states the action and date.",
        domainHints: this.defaultDomainHints(),
        weight: 1,
        status: "open",
        supportingDocIds: [],
      },
      dated_fact: {
        id: "q_dated_host",
        text: `What dated factual outcome occurred regarding "${title}"?`,
        intent: "dated_fact",
        successCriteria:
          "Identify the dated action or figure with a citable excerpt.",
        domainHints: [],
        weight: 0.9,
        status: "open",
        supportingDocIds: [],
      },
      independent_corroboration: {
        id: "q_corr_host",
        text: `Which independent newsrooms corroborate the core dated fact in "${title}"?`,
        intent: "independent_corroboration",
        successCriteria:
          "At least two independence groups report the same dated fact.",
        domainHints: [],
        weight: 0.75,
        status: "open",
        supportingDocIds: [],
      },
      counterevidence: {
        id: "q_counter_host",
        text: `What conflicting accounts or disputed claims exist about "${title}"?`,
        intent: "counterevidence",
        successCriteria: "Locate disagreement markers or opposing attributions.",
        domainHints: [],
        weight: 0.55,
        status: "open",
        supportingDocIds: [],
      },
      historical_analogue: {
        id: "q_hist_host",
        text: `What prior analogue helps contextualize "${title}"?`,
        intent: "historical_analogue",
        successCriteria: "Cite a dated historical parallel with source.",
        domainHints: [],
        weight: 0.35,
        status: "open",
        supportingDocIds: [],
      },
      entity_clarify: {
        id: "q_entity_host",
        text: `Which entities are central to "${title}" and how are they identified?`,
        intent: "entity_clarify",
        successCriteria: "Name principal entities with source attribution.",
        domainHints: [],
        weight: 0.4,
        status: "open",
        supportingDocIds: [],
      },
    };
    return map[intent];
  }

  private defaultDomainHints(): string[] {
    const topics = this.state.topics.map((t) => t.toLowerCase());
    if (topics.some((t) => /fed|monetary|rate|econom/.test(t))) {
      return ["federalreserve.gov"];
    }
    if (topics.some((t) => /sec|filing|earning/.test(t))) {
      return ["sec.gov"];
    }
    if (topics.some((t) => /congress|legislat/.test(t))) {
      return ["congress.gov"];
    }
    return [];
  }

  private async searchWeb(rawArgs: unknown) {
    const args = SearchArgs.parse(rawArgs);
    const warnings: string[] = [];
    const maxQ = this.opts.maxQueries ?? LAB_V2_BOUNDS.maxQueries;
    if (this.state.queriesExecuted >= maxQ) {
      const result = ToolResultBaseSchema.parse({
        ok: false,
        warnings: ["max_queries"],
        diagnostics: { queriesExecuted: this.state.queriesExecuted },
      });
      pushTrace(this.state, {
        tool: "search_web",
        ok: false,
        costUsd: 0,
        billed: false,
        costKind: "search",
        summary: "max_queries",
        diagnostics: {},
      });
      return result;
    }

    // Reject sole "primary source" SEO bait for primary_document questions.
    const linked = this.state.ledger.questions.filter((q) =>
      args.questionIds.includes(q.id),
    );
    const primaryLinked = linked.some((q) => q.intent === "primary_document");
    if (
      primaryLinked &&
      args.includeDomains.length === 0 &&
      /primary source|official statement/i.test(args.query) &&
      !/\bsite:|\.gov\b/i.test(args.query)
    ) {
      warnings.push("primary_search_lacks_domain_targeting");
    }

    const providerId = (this.opts.providerId ??
      this.opts.provider.id) as import("@signal/domain").ResearchProviderId;
    const reserveUsd = worstCaseSearchReserveForV2(providerId, 1);
    const headroom = this.opts.investigativeHeadroomUsd;
    if (
      headroom !== undefined &&
      this.state.costs.searchCostUsd + this.state.costs.extractCostUsd + reserveUsd >
        headroom + 1e-9
    ) {
      const result = ToolResultBaseSchema.parse({
        ok: false,
        warnings: ["investigative_budget_exhausted"],
        diagnostics: { reserveUsd, headroom },
      });
      pushTrace(this.state, {
        tool: "search_web",
        ok: false,
        costUsd: 0,
        billed: false,
        costKind: "search",
        summary: "investigative_budget_exhausted",
        diagnostics: {},
      });
      return result;
    }

    let reservation: import("../research/budgets.js").BudgetReservation | null = null;
    if (this.opts.budget && reserveUsd > 0) {
      const res = await this.opts.budget.reserve({
        stage: "search",
        estimatedUsd: reserveUsd,
        provider: providerId,
        eventId: this.state.storyId,
        notes: `lab_v2_search:${this.state.storyId}`,
      });
      if (!res.ok) {
        const result = ToolResultBaseSchema.parse({
          ok: false,
          warnings: [`budget_reserve_failed:${res.reason}`],
          diagnostics: {},
        });
        pushTrace(this.state, {
          tool: "search_web",
          ok: false,
          costUsd: 0,
          billed: false,
          costKind: "search",
          summary: "budget_reserve_failed",
          diagnostics: {},
        });
        return result;
      }
      reservation = res.reservation;
    }

    const query: ResearchQuery = {
      id: `qv2-${this.state.storyId}-${this.state.queriesExecuted + 1}`,
      text: args.query,
      objective: linked[0]?.intent ?? "development",
      domainAllowlist: args.includeDomains,
      domainBlocklist: args.excludeDomains,
      maxResults: args.maxResults,
    };

    let results: ResearchResult[] = [];
    let actualCost = 0;
    let billed = false;
    try {
      const outcome = await this.opts.provider.search(query, {
        allowPaid: this.opts.allowPaidSearch === true,
      });
      results = outcome.results ?? [];
      actualCost =
        typeof outcome.costUsd === "number"
          ? outcome.costUsd
          : searchAttemptUsd(providerId);
      billed = actualCost > 0;
    } finally {
      if (this.opts.budget && reservation) {
        await this.opts.budget.settle({
          reservation,
          outcome: "confirmed",
          actualUsd: actualCost,
        });
      }
    }

    this.state.queriesExecuted += 1;
    this.state.costs.searchCostUsd = Number(
      (this.state.costs.searchCostUsd + actualCost).toFixed(6),
    );

    const shortlist: Array<{ id: string; url: string; title: string; sourceClass: string }> =
      [];
    for (const r of results) {
      const gated = gateRetrievalUrl(r.url);
      if (!gated.allowed) {
        warnings.push(`ssrf_blocked:${r.url}`);
        continue;
      }
      const id = `cand:${contentHash([r.url]).slice(0, 12)}`;
      const fixtureMeta =
        this.opts.provider instanceof FixtureResearchProvider
          ? undefined
          : undefined;
      const snippetText = (r.snippet ?? "").slice(0, 1200);
      const cand: LabV2Candidate = {
        id,
        url: r.url,
        title: r.title,
        // Canonical short text only — wrap at LLM entry, never store sliced wraps.
        snippet: snippetText,
        rawSnippet: snippetText,
        publisher: r.publisher ?? "unknown",
        publishedAt: r.publishedAt,
        sourceClass: classifyFromUrl(r.url),
        independenceGroup: independenceFromUrl(r.url, r.publisher),
        vendorScore: r.score,
        retrievedAt: new Date().toISOString(),
      };
      void fixtureMeta;
      cand.sourceClass = classifyFromUrl(r.url, undefined);
      this.state.candidates.set(id, cand);
      shortlist.push({
        id,
        url: cand.url,
        title: cand.title,
        sourceClass: cand.sourceClass,
      });
    }

    // Enrich sourceClass from fixture provider documents when available
    this.enrichCandidatesFromFixtureProvider();

    // New discovery requires director consideration before convergence synthesis.
    const intaken = new Set(this.state.intakenIds);
    if (shortlist.some((c) => !intaken.has(c.id))) {
      this.state.candidateReviewSatisfied = false;
    }

    this.state.queryHistory.push({
      id: query.id,
      text: query.text,
      objective: String(query.objective ?? "development"),
      resultCount: shortlist.length,
    });

    const result = ToolResultBaseSchema.parse({
      ok: shortlist.length > 0,
      warnings,
      costUsd: actualCost,
      billed,
      diagnostics: {
        query: args.query,
        includeDomains: args.includeDomains,
        resultCount: shortlist.length,
        primaryLinked,
      },
    });
    pushTrace(this.state, {
      tool: "search_web",
      ok: result.ok,
      costUsd: actualCost,
      billed,
      costKind: "search",
      summary: `results=${shortlist.length} q="${args.query.slice(0, 60)}"`,
      diagnostics: result.diagnostics,
    });
    return { ...result, data: { candidates: shortlist } };
  }

  private enrichCandidatesFromFixtureProvider(): void {
    const provider = this.opts.provider;
    if (!(provider instanceof FixtureResearchProvider)) return;
    for (const cand of this.state.candidates.values()) {
      const meta = provider.lookupDocument(cand.url);
      if (meta?.sourceClass) cand.sourceClass = meta.sourceClass;
      else cand.sourceClass = classifyFromUrl(cand.url, cand.sourceClass);
      if (meta?.independenceGroup) cand.independenceGroup = meta.independenceGroup;
      if (meta?.publisher) cand.publisher = meta.publisher;
    }
  }

  private async discoverPrimaryTool(rawArgs: unknown) {
    const args = DiscoverArgs.parse(rawArgs);
    const warnings: string[] = [];
    const mode = this.opts.primaryMode ?? "fixture";
    const discovered = await discoverPrimary(args.connectorId as PrimaryConnectorId, {
      mode,
      limit: 5,
    });
    warnings.push(...discovered.warnings);

    const filtered = filterPrimaryCandidatesForEvent(discovered.candidates, {
      title: this.state.title,
      summary: this.state.summary,
      topics: this.state.topics,
      entities: args.eventHints.entities,
    });
    warnings.push(...filtered.warnings);

    const shortlist: Array<{ id: string; url: string; title: string }> = [];
    for (const c of filtered.accepted.slice(0, 5)) {
      const gated = gateRetrievalUrl(c.url);
      if (!gated.allowed) {
        warnings.push(`ssrf_blocked:${c.url}`);
        continue;
      }
      const doc = candidateToPrimaryDocument(c);
      const id = `cand:${contentHash([c.url]).slice(0, 12)}`;
      const snippetText = (c.snippet ?? "").slice(0, 1200);
      this.state.candidates.set(id, {
        id,
        url: c.url,
        title: c.title,
        snippet: snippetText,
        rawSnippet: snippetText,
        publisher: c.publisher,
        publishedAt: c.publishedAt,
        sourceClass: "primary",
        independenceGroup: args.connectorId,
        retrievedAt: c.retrievedAt,
        fromConnector: true,
        connectorId: args.connectorId,
      });
      void doc;
      shortlist.push({ id, url: c.url, title: c.title });
    }

    const intaken = new Set(this.state.intakenIds);
    if (shortlist.some((c) => !intaken.has(c.id))) {
      this.state.candidateReviewSatisfied = false;
    }

    const result = ToolResultBaseSchema.parse({
      ok: shortlist.length > 0,
      warnings,
      costUsd: 0,
      billed: false,
      diagnostics: {
        connectorId: args.connectorId,
        mode: discovered.mode,
        resultCount: shortlist.length,
      },
    });
    pushTrace(this.state, {
      tool: "discover_primary",
      ok: result.ok,
      costUsd: 0,
      billed: false,
      costKind: "none",
      summary: `connector=${args.connectorId} results=${shortlist.length}`,
      diagnostics: result.diagnostics,
    });
    return { ...result, data: { candidates: shortlist } };
  }

  private async extractContent(rawArgs: unknown) {
    const args = ExtractArgs.parse(rawArgs);
    const warnings: string[] = [];
    const maxE = this.opts.maxExtracts ?? LAB_V2_BOUNDS.maxExtracts;
    if (this.state.extractsExecuted >= maxE) {
      return this.failTool("extract_content", "max_extracts", "extract");
    }

    const gated = gateRetrievalUrl(args.url);
    if (!gated.allowed) {
      return this.failTool(
        "extract_content",
        `ssrf_blocked:${args.url}`,
        "extract",
      );
    }

    const urlKey = normalizeRetrievalUrl(args.url);
    // Must already appear in discovery results (match raw or normalized URL)
    const existing = [...this.state.candidates.values()].find(
      (c) => c.url === args.url || normalizeRetrievalUrl(c.url) === urlKey,
    );
    if (!existing) {
      return this.failTool(
        "extract_content",
        "url_not_in_discovery",
        "extract",
      );
    }

    // Dedupe: reuse prior extract by normalized URL or existing body — no second charge.
    const priorByUrl = this.state.extractedUrlKeys.includes(urlKey);
    const cachedBody =
      existing.extractedBody ||
      [...this.state.candidates.values()].find(
        (c) =>
          (c.extractUrlKey === urlKey ||
            normalizeRetrievalUrl(c.url) === urlKey) &&
          c.extractedBody,
      )?.extractedBody;
    if (priorByUrl || cachedBody) {
      if (cachedBody && !existing.extractedBody) {
        existing.extractedBody = unwrapCanonicalSourceText(cachedBody);
        existing.extractUrlKey = urlKey;
      } else if (existing.extractedBody) {
        existing.extractedBody = unwrapCanonicalSourceText(existing.extractedBody);
      }
      const canonical = existing.extractedBody ?? "";
      const result = ToolResultBaseSchema.parse({
        ok: true,
        warnings: ["extract_cache_hit"],
        costUsd: 0,
        billed: false,
        diagnostics: {
          url: args.url,
          urlKey,
          extractCacheHit: true,
          chars: canonical.length,
          extractCostUsd: this.state.costs.extractCostUsd,
        },
      });
      pushTrace(this.state, {
        tool: "extract_content",
        ok: true,
        costUsd: 0,
        billed: false,
        costKind: "extract",
        summary: `cache_hit url=${args.url.slice(0, 56)}`,
        diagnostics: result.diagnostics,
      });
      const directorExcerptCanonical = canonical.slice(0, 600);
      return {
        ...result,
        data: {
          url: args.url,
          excerpt: directorExcerptCanonical
            ? wrapUntrusted(directorExcerptCanonical, args.url)
            : "",
          extractCacheHit: true,
        },
      };
    }

    const providerId = (this.opts.providerId ??
      this.opts.provider.id) as import("@signal/domain").ResearchProviderId;
    const reserveUsd = worstCaseExtractReserveUsd(providerId, 1);
    const extractBudget = this.opts.extractBudgetUsd;
    if (
      extractBudget !== undefined &&
      this.state.costs.extractCostUsd + reserveUsd > extractBudget + 1e-9
    ) {
      return this.failTool(
        "extract_content",
        "extract_budget_exhausted",
        "extract",
      );
    }

    let reservation: import("../research/budgets.js").BudgetReservation | null = null;
    if (this.opts.budget && reserveUsd > 0) {
      const res = await this.opts.budget.reserve({
        stage: "search",
        estimatedUsd: reserveUsd,
        provider: providerId,
        eventId: this.state.storyId,
        notes: `lab_v2_extract:${this.state.storyId}`,
      });
      if (!res.ok) {
        return this.failTool(
          "extract_content",
          `budget_reserve_failed:${res.reason}`,
          "extract",
        );
      }
      reservation = res.reservation;
    }

    const permission: RetrievalPermission =
      existing.sourceClass === "primary" ? "full" : "extended_excerpt";
    const questionTexts = (args.questionIds ?? [])
      .map((qid) => this.state.ledger.questions.find((q) => q.id === qid)?.text)
      .filter((t): t is string => Boolean(t && t.trim()));
    const queryTexts = [
      ...questionTexts,
      this.state.title,
      this.state.summary,
      ...this.state.topics,
    ];
    const extracted = await this.extractAdapter.extract({
      url: args.url,
      maxChars: args.maxChars,
      retrievalPermission: permission,
      allowPaid: this.opts.allowPaidExtract === true,
      queryTexts,
    });
    warnings.push(...extracted.warnings);

    // Fail closed when live extract is required but unavailable — never invent body.
    // Offline mock adapters return fixture bodies; unpaid live adapters return warnings.
    let body = extracted.body;
    let actualCost = extracted.costUsd;
    if (!body.trim() && this.extractAdapter.id === "mock_extract") {
      // Mock miss: do not silently bill live rates; leave empty.
      warnings.push("extract_mock_empty");
      actualCost = 0;
    }

    // Canonical bounded passage — never store sliced security wrappers.
    // Adapters already relevance-select; re-apply as a host invariant.
    body = selectRelevantPassage(body, {
      maxChars: args.maxChars,
      queryTexts,
    });
    const bodyHash = body.trim()
      ? contentHash([body.trim()]).slice(0, 24)
      : "";
    // If another URL already yielded this exact body, reuse that cache — do not
    // settle a second paid extract against the ledger (provider call skipped only
    // when URL/body cache hit earlier; this path covers same-body mirrors found
    // via an already-stored hash without a new adapter call).
    if (
      bodyHash &&
      this.state.extractedContentHashes.includes(bodyHash)
    ) {
      // Should be rare: adapter was invoked only when URL cache missed. Still
      // treat as cache for director visibility; settle reservation at actual.
      warnings.push("extract_content_hash_seen");
    }

    if (body.trim()) {
      existing.extractedBody = body;
      existing.rawSnippet = body;
      existing.extractUrlKey = urlKey;
      existing.extractContentHash = bodyHash || undefined;
    }

    if (this.opts.budget && reservation) {
      await this.opts.budget.settle({
        reservation,
        outcome:
          extracted.ok || actualCost > 0 ? "confirmed" : "failed_no_charge",
        actualUsd: actualCost,
      });
    }

    this.state.extractsExecuted += 1;
    this.state.costs.extractCostUsd = Number(
      (this.state.costs.extractCostUsd + actualCost).toFixed(6),
    );
    if (!this.state.extractedUrlKeys.includes(urlKey)) {
      this.state.extractedUrlKeys.push(urlKey);
    }
    if (bodyHash && !this.state.extractedContentHashes.includes(bodyHash)) {
      this.state.extractedContentHashes.push(bodyHash);
    }

    const result = ToolResultBaseSchema.parse({
      ok: body.trim().length > 40,
      warnings,
      costUsd: actualCost,
      billed: actualCost > 0,
      diagnostics: {
        url: args.url,
        urlKey,
        chars: body.length,
        extractCostUsd: this.state.costs.extractCostUsd,
        extractProviderId: extracted.providerId,
        extractCacheHit: false,
      },
    });
    pushTrace(this.state, {
      tool: "extract_content",
      ok: result.ok,
      costUsd: actualCost,
      billed: actualCost > 0,
      costKind: "extract",
      summary: `url=${args.url.slice(0, 64)} chars=${body.length}`,
      diagnostics: result.diagnostics,
    });
    // Wrap a short canonical window for director re-entry; never slice the wrap.
    const directorExcerptCanonical = (existing.extractedBody ?? "").slice(0, 600);
    const directorExcerpt = directorExcerptCanonical
      ? wrapUntrusted(directorExcerptCanonical, args.url)
      : "";
    return {
      ...result,
      data: {
        url: args.url,
        excerpt: directorExcerpt,
        extractCacheHit: false,
      },
    };
  }

  private rankAndIntake(rawArgs: unknown) {
    const args = RankArgs.parse(rawArgs);
    const policy: SlotPolicy = SlotPolicySchema.parse(args.slotPolicy);
    const questionTexts = this.state.ledger.questions.map((q) => q.text);
    const selectedCandidates = args.candidateIds
      .map((id) => this.state.candidates.get(id))
      .filter(Boolean) as LabV2Candidate[];

    const ranked = rankLabV2Candidates(
      selectedCandidates.map((c) => ({
        id: c.id,
        url: c.url,
        title: c.title,
        snippet: c.rawSnippet || c.snippet,
        publisher: c.publisher,
        sourceClass: c.sourceClass,
        independenceGroup: c.independenceGroup,
        vendorScore: c.vendorScore,
        questionTexts,
        entityHints: this.state.topics,
        intakenUrls: new Set(
          this.state.intakenIds
            .map((id) => this.state.candidates.get(id)?.url)
            .filter(Boolean) as string[],
        ),
      })),
    );

    const { selected, demoted } = selectWithSlotPolicy(ranked, policy);
    this.state.intakenIds = selected.map((s) => s.id);

    const now = new Date().toISOString();
    const documents = selected.map((s) => {
      const cand = this.state.candidates.get(s.id)!;
      return EvidenceDocumentSchema.parse({
        id: cand.id,
        url: cand.url,
        title: cand.title,
        publisher: cand.publisher,
        publishedAt: cand.publishedAt,
        retrievedAt: cand.retrievedAt || now,
        sourceClass: cand.sourceClass,
        independenceGroup: cand.independenceGroup,
        contentFingerprint: contentHash([cand.url, cand.title]),
      });
    });

    const excerpts = selected.map((s) => {
      const cand = this.state.candidates.get(s.id)!;
      const raw = unwrapCanonicalSourceText(
        cand.extractedBody || cand.rawSnippet || cand.snippet || "",
      );
      const text = selectRelevantPassage(raw, {
        maxChars: 1200,
        queryTexts: [
          ...questionTexts,
          this.state.title,
          this.state.summary,
          ...this.state.topics,
        ],
      });
      return EvidenceExcerptSchema.parse({
        id: `ex:${cand.id}`,
        sourceDocumentId: cand.id,
        text: text || "(empty)",
        // Provenance signal: snippet intake is never citation-eligible upstream.
        location: cand.extractedBody ? "extracted_body" : "snippet",
        retrievedAt: cand.retrievedAt || now,
      });
    });

    const primarySourceCoverage = documents.some((d) => d.sourceClass === "primary");
    const groups = new Set(documents.map((d) => d.independenceGroup));
    this.state.packet = EvidencePacketSchema.parse({
      packetId: `labv2:${this.state.storyId}:${contentHash(documents.map((d) => d.id)).slice(0, 10)}`,
      eventId: this.state.storyId,
      durableEventKey: this.state.storyId,
      documents,
      excerpts,
      supportingEvidence: excerpts.map((e) => e.text.slice(0, 240)),
      historicalContext: [],
      conflictingEvidence: [],
      statistics: [],
      unresolvedQuestions: this.state.ledger.questions
        .filter((q) => q.status === "open" || q.status === "partial")
        .map((q) => q.text),
      primarySourceCoverage,
      independentSourceCount: groups.size,
      sufficiency: documents.length === 0 ? "insufficient" : "partial",
      researchCostUsd: Number(
        (
          this.state.costs.searchCostUsd + this.state.costs.extractCostUsd
        ).toFixed(6),
      ),
      researchLatencyMs: Date.now() - this.state.startedAtMs,
      createdAt: now,
      workflowVersion: "lab-v2",
    });

    const result = ToolResultBaseSchema.parse({
      ok: documents.length > 0,
      warnings: demoted
        .filter((d) => d.demotionReasons.length)
        .slice(0, 5)
        .map((d) => `demoted:${d.id}:${d.demotionReasons.join(",")}`),
      costUsd: 0,
      billed: false,
      diagnostics: {
        selected: selected.map((s) => ({
          id: s.id,
          score: s.score,
          sourceClass: s.sourceClass,
        })),
        primarySourceCoverage,
        independentGroups: groups.size,
        aggregatorDemoted: demoted.filter((d) =>
          d.demotionReasons.includes("aggregator_or_ugc"),
        ).length,
      },
    });
    // Director considered the candidate pool (intake or empty selection).
    this.state.candidateReviewSatisfied = true;

    pushTrace(this.state, {
      tool: "rank_and_intake",
      ok: result.ok,
      costUsd: 0,
      billed: false,
      costKind: "none",
      summary: `docs=${documents.length} primary=${primarySourceCoverage}`,
      diagnostics: result.diagnostics,
    });
    return { ...result, data: { packetId: this.state.packet.packetId, selected } };
  }

  private evaluateEvidence(rawArgs: unknown) {
    const args = EvaluateArgs.parse(rawArgs);
    const q = this.state.ledger.questions.find((x) => x.id === args.questionId);
    if (!q) {
      return this.failTool("evaluate_evidence", "unknown_question", "none");
    }

    let status: QuestionStatus = args.status;
    const warnings: string[] = [];
    if (status === "answered" && q.intent === "primary_document") {
      const docs = this.state.packet?.documents ?? [];
      const ok = args.supportingDocIds.some((id) => {
        const d = docs.find((x) => x.id === id);
        return d && (d.sourceClass === "primary" || id.includes("primary"));
      });
      if (!ok) {
        status = "partial";
        warnings.push("primary_document_requires_primary_sourceClass");
      }
    }

    q.status = status;
    q.supportingDocIds = args.supportingDocIds;
    q.rationale = args.rationale;

    const result = ToolResultBaseSchema.parse({
      ok: true,
      warnings,
      costUsd: 0,
      billed: false,
      diagnostics: {
        questionId: q.id,
        status,
        nextHint: args.nextHint,
      },
    });
    pushTrace(this.state, {
      tool: "evaluate_evidence",
      ok: true,
      costUsd: 0,
      billed: false,
      costKind: "none",
      summary: `${q.id}→${status}`,
      diagnostics: result.diagnostics,
    });
    return { ...result, data: { question: q } };
  }

  private async verifyClaims(rawArgs: unknown) {
    const args = VerifyArgs.parse(rawArgs);
    if (this.opts.inferenceExhausted) {
      this.state.holdReason = "inference_exhausted_before_verification";
      const result = ToolResultBaseSchema.parse({
        ok: false,
        warnings: ["HOLD:inference_exhausted"],
        diagnostics: { holdReason: this.state.holdReason },
      });
      pushTrace(this.state, {
        tool: "verify_claims",
        ok: false,
        costUsd: 0,
        billed: false,
        costKind: "inference",
        summary: "HOLD",
        diagnostics: result.diagnostics,
      });
      return result;
    }

    const packet = this.state.packet;
    if (!packet) {
      return this.failTool("verify_claims", "no_packet", "none");
    }

    const excerptsByDoc = new Map<string, string[]>();
    for (const ex of packet.excerpts) {
      const arr = excerptsByDoc.get(ex.sourceDocumentId) ?? [];
      arr.push(ex.text);
      excerptsByDoc.set(ex.sourceDocumentId, arr);
    }

    // Never auto-attach arbitrary packet document IDs as claim support.
    const claimsForAssess = args.claims.map((claim) => ({
      id: claim.id,
      text: claim.text,
      sourceIds: claim.sourceIds,
      consequential: claim.consequential,
      kind: claim.kind,
      allowAuthoritativePrimary: claim.allowAuthoritativePrimary,
    }));

    const excerptRows = packet.excerpts.map((e) => ({
      sourceDocumentId: e.sourceDocumentId,
      text: e.text,
    }));

    const assessments = await this.semanticAssessor.assess({
      claims: claimsForAssess.map((c) => ({
        id: c.id,
        text: c.text,
        sourceIds: c.sourceIds,
      })),
      excerpts: excerptRows,
    });
    const assessById = new Map(assessments.map((a) => [a.claimId, a] as const));

    const ledger: import("@signal/domain").ClaimLedgerEntry[] = [];
    for (const claim of claimsForAssess) {
      const sourceIds = claim.sourceIds;
      const assessment = assessById.get(claim.id);
      const lexicalOk = assessment?.lexicalOk ?? false;
      let semanticOk: boolean | null = null;
      let semanticOutcome:
        | "supported"
        | "contradicted"
        | "insufficient"
        | undefined;
      if (claim.consequential) {
        semanticOutcome = assessment?.outcome ?? "insufficient";
        semanticOk = semanticOutcome === "supported";
      }

      const corroboration = assessClaimCorroboration({
        claim: {
          text: claim.text,
          sourceIds,
          consequential: claim.consequential,
          epistemic: claim.kind,
        },
        packet,
        allowAuthoritativePrimary: claim.allowAuthoritativePrimary,
        semanticSupported: semanticOk,
      });

      const supported =
        claim.consequential
          ? lexicalOk && semanticOk === true && sourceIds.length > 0
          : lexicalOk && sourceIds.length > 0;

      ledger.push({
        id: claim.id,
        text: claim.text,
        sourceIds,
        epistemic: claim.kind,
        consequential: claim.consequential,
        corroboration,
        verification: {
          lexicalOk,
          semanticOk,
          class: supported
            ? claim.kind === "attribution"
              ? "attributed_statement"
              : "directly_supported"
            : "unsupported",
          disposition: supported ? "keep" : "flag",
        },
      });
      void excerptsByDoc;
    }

    this.state.claimLedger = ledger;
    this.state.verified = true;
    this.state.costs.verificationUsd = Number(
      (this.state.costs.verificationUsd + 0).toFixed(6),
    );

    const result = ToolResultBaseSchema.parse({
      ok: true,
      warnings: ledger
        .filter((c) => c.consequential && c.verification.semanticOk !== true)
        .map((c) => `consequential_semantic_fail:${c.id}`),
      costUsd: 0,
      billed: false,
      diagnostics: {
        claimCount: ledger.length,
        semanticFails: ledger.filter(
          (c) => c.consequential && c.verification.semanticOk !== true,
        ).length,
        semanticMethod: assessments[0]?.method ?? "none",
      },
    });
    pushTrace(this.state, {
      tool: "verify_claims",
      ok: true,
      costUsd: 0,
      billed: false,
      costKind: "inference",
      summary: `claims=${ledger.length}`,
      diagnostics: result.diagnostics,
    });
    return { ...result, data: { claimLedger: ledger, assessments } };
  }

  private writeNarrative(rawArgs: unknown) {
    if (this.opts.inferenceExhausted) {
      this.state.holdReason = "inference_exhausted_before_narrative";
      this.state.stopped = true;
      this.state.stopReason = this.state.holdReason;
      const result = ToolResultBaseSchema.parse({
        ok: false,
        warnings: ["HOLD:inference_exhausted_no_heuristic_fallback"],
        diagnostics: { holdReason: this.state.holdReason },
      });
      pushTrace(this.state, {
        tool: "write_narrative",
        ok: false,
        costUsd: 0,
        billed: false,
        costKind: "inference",
        summary: "HOLD",
        diagnostics: result.diagnostics,
      });
      return result;
    }

    const args = NarrativeArgs.parse(rawArgs);
    this.state.narrative = {
      headline: args.headline,
      body: args.body,
      uncertaintyNotes: args.uncertaintyNotes,
    };
    if (args.claimLedger.length && this.state.claimLedger.length === 0) {
      // Attach source ids for later verify if model wrote ledger early
      this.state.claimLedger = args.claimLedger.map((c) => ({
        id: c.id,
        text: c.text,
        sourceIds: c.sourceIds,
        epistemic: c.epistemic,
        consequential: true,
        corroboration: {
          mode: "none" as const,
          independentGroupIds: [],
          primaryDocIds: [],
        },
        verification: {
          lexicalOk: false,
          semanticOk: null,
          class: "unsupported" as const,
          disposition: "flag" as const,
        },
      }));
    }

    const result = ToolResultBaseSchema.parse({
      ok: true,
      warnings: [],
      costUsd: 0,
      billed: false,
      diagnostics: {
        bodyChars: args.body.length,
        hasFourSectionFields: false,
      },
    });
    pushTrace(this.state, {
      tool: "write_narrative",
      ok: true,
      costUsd: 0,
      billed: false,
      costKind: "inference",
      summary: `headline=${args.headline.slice(0, 48)}`,
      diagnostics: result.diagnostics,
    });
    return { ...result, data: { narrative: this.state.narrative } };
  }

  private stop(rawArgs: unknown) {
    const args = StopArgs.parse(rawArgs);
    const decision = args.decision ?? "complete";
    const unresolvedQuestionIds = args.unresolvedQuestionIds ?? [];

    // Explicit HOLD is independent of investigative completion.
    if (decision === "hold") {
      const openIds = this.state.ledger.questions
        .filter((q) => q.status === "open" || q.status === "partial")
        .map((q) => q.id);
      const unresolved =
        unresolvedQuestionIds.length > 0 ? unresolvedQuestionIds : openIds;
      this.state.stopped = true;
      this.state.stopReason = args.rationale;
      this.state.holdReason = `director_hold:${args.rationale.slice(0, 160)}`;
      this.state.directorHold = {
        rationale: args.rationale,
        unresolvedQuestionIds: unresolved,
      };
      // HOLD acknowledges pending candidates without admitting them.
      this.state.candidateReviewSatisfied = true;
      const result = ToolResultBaseSchema.parse({
        ok: true,
        warnings: ["director_hold"],
        costUsd: 0,
        billed: false,
        diagnostics: {
          decision: "hold",
          rationale: args.rationale,
          unresolvedQuestionIds: unresolved,
        },
      });
      pushTrace(this.state, {
        tool: "stop",
        ok: true,
        costUsd: 0,
        billed: false,
        costKind: "none",
        summary: `hold:${args.rationale.slice(0, 72)}`,
        diagnostics: result.diagnostics,
      });
      return result;
    }

    const primaryQ = this.state.ledger.questions.filter(
      (q) => q.intent === "primary_document",
    );
    const corrQ = this.state.ledger.questions.filter(
      (q) => q.intent === "independent_corroboration",
    );
    const primaryOk =
      primaryQ.length === 0 ||
      primaryQ.every(
        (q) =>
          q.status === "answered" ||
          q.status === "blocked" ||
          q.status === "unanswerable",
      );
    const corrOk =
      corrQ.length === 0 ||
      corrQ.every(
        (q) =>
          q.status === "answered" ||
          q.status === "blocked" ||
          q.status === "unanswerable",
      );
    if (!primaryOk || !corrOk) {
      const result = ToolResultBaseSchema.parse({
        ok: false,
        warnings: ["stop_rejected_open_mandatory_intents"],
        diagnostics: {
          primaryOk,
          corrOk,
          decision: "complete",
          hint: "use decision=hold for an explicit HOLD with unresolved intents",
        },
      });
      pushTrace(this.state, {
        tool: "stop",
        ok: false,
        costUsd: 0,
        billed: false,
        costKind: "none",
        summary: "rejected",
        diagnostics: result.diagnostics,
      });
      return result;
    }
    this.state.stopped = true;
    this.state.stopReason = args.rationale;
    const result = ToolResultBaseSchema.parse({
      ok: true,
      warnings: [],
      costUsd: 0,
      billed: false,
      diagnostics: { decision: "complete", rationale: args.rationale },
    });
    pushTrace(this.state, {
      tool: "stop",
      ok: true,
      costUsd: 0,
      billed: false,
      costKind: "none",
      summary: args.rationale.slice(0, 80),
      diagnostics: result.diagnostics,
    });
    return result;
  }

  private failTool(
    tool: AgentToolName,
    reason: string,
    costKind: LabV2ToolTraceEntry["costKind"],
  ) {
    const result = ToolResultBaseSchema.parse({
      ok: false,
      warnings: [reason],
      costUsd: 0,
      billed: false,
      diagnostics: {},
    });
    pushTrace(this.state, {
      tool,
      ok: false,
      costUsd: 0,
      billed: false,
      costKind,
      summary: reason,
      diagnostics: {},
    });
    return result;
  }
}

/** Serializable host snapshot for durable agent-turn recovery. */
export type LabV2HostStateSnapshot = {
  storyId: string;
  title: string;
  summary: string;
  topics: string[];
  slateObjectives: string[];
  ledger: QuestionLedger;
  candidates: LabV2Candidate[];
  intakenIds: string[];
  packet: EvidencePacket | null;
  toolTrace: LabV2ToolTraceEntry[];
  costs: LabV2StoryCostBreakdown;
  queriesExecuted: number;
  queryHistory?: LabV2HostState["queryHistory"];
  extractsExecuted: number;
  toolCalls: number;
  startedAtMs: number;
  claimLedger: import("@signal/domain").ClaimLedgerEntry[];
  narrative: LabV2HostState["narrative"];
  stopped: boolean;
  stopReason?: string;
  holdReason?: string;
  verified: boolean;
  lastTool?: AgentToolName;
  phase?: LabV2LifecyclePhase;
  extractedUrlKeys?: string[];
  extractedContentHashes?: string[];
  candidateReviewSatisfied?: boolean;
  directorHold?: LabV2HostState["directorHold"];
};

export function serializeHostState(state: LabV2HostState): LabV2HostStateSnapshot {
  return {
    storyId: state.storyId,
    title: state.title,
    summary: state.summary,
    topics: [...state.topics],
    slateObjectives: [...state.slateObjectives],
    ledger: structuredClone(state.ledger),
    candidates: [...state.candidates.values()].map((c) => ({ ...c })),
    intakenIds: [...state.intakenIds],
    packet: state.packet ? structuredClone(state.packet) : null,
    toolTrace: structuredClone(state.toolTrace),
    costs: { ...state.costs },
    queriesExecuted: state.queriesExecuted,
    queryHistory: state.queryHistory.map((q) => ({ ...q })),
    extractsExecuted: state.extractsExecuted,
    toolCalls: state.toolCalls,
    startedAtMs: state.startedAtMs,
    claimLedger: structuredClone(state.claimLedger),
    narrative: {
      headline: state.narrative.headline,
      body: state.narrative.body,
      uncertaintyNotes: [...state.narrative.uncertaintyNotes],
    },
    stopped: state.stopped,
    stopReason: state.stopReason,
    holdReason: state.holdReason,
    verified: state.verified,
    lastTool: state.lastTool,
    phase: state.phase,
    extractedUrlKeys: [...state.extractedUrlKeys],
    extractedContentHashes: [...state.extractedContentHashes],
    candidateReviewSatisfied: state.candidateReviewSatisfied,
    directorHold: state.directorHold
      ? {
          rationale: state.directorHold.rationale,
          unresolvedQuestionIds: [...state.directorHold.unresolvedQuestionIds],
        }
      : undefined,
  };
}

export function restoreHostState(
  host: LabV2ToolHost,
  snapshot: LabV2HostStateSnapshot,
): void {
  host.state = {
    storyId: snapshot.storyId,
    title: snapshot.title,
    summary: snapshot.summary,
    topics: [...snapshot.topics],
    slateObjectives: [...snapshot.slateObjectives],
    ledger: structuredClone(snapshot.ledger),
    candidates: new Map(
      snapshot.candidates.map((c) => [c.id, { ...c }] as const),
    ),
    intakenIds: [...snapshot.intakenIds],
    packet: snapshot.packet ? structuredClone(snapshot.packet) : null,
    toolTrace: structuredClone(snapshot.toolTrace),
    costs: { ...snapshot.costs },
    queriesExecuted: snapshot.queriesExecuted,
    queryHistory: (snapshot.queryHistory ?? []).map((q) => ({ ...q })),
    extractsExecuted: snapshot.extractsExecuted,
    toolCalls: snapshot.toolCalls,
    startedAtMs: snapshot.startedAtMs,
    claimLedger: structuredClone(snapshot.claimLedger),
    narrative: {
      headline: snapshot.narrative.headline,
      body: snapshot.narrative.body,
      uncertaintyNotes: [...snapshot.narrative.uncertaintyNotes],
    },
    stopped: snapshot.stopped,
    stopReason: snapshot.stopReason,
    holdReason: snapshot.holdReason,
    verified: snapshot.verified,
    lastTool: snapshot.lastTool,
    phase: snapshot.phase ?? "investigation",
    extractedUrlKeys: [...(snapshot.extractedUrlKeys ?? [])],
    extractedContentHashes: [...(snapshot.extractedContentHashes ?? [])],
    candidateReviewSatisfied: snapshot.candidateReviewSatisfied ?? true,
    directorHold: snapshot.directorHold
      ? {
          rationale: snapshot.directorHold.rationale,
          unresolvedQuestionIds: [
            ...snapshot.directorHold.unresolvedQuestionIds,
          ],
        }
      : undefined,
  };
}
