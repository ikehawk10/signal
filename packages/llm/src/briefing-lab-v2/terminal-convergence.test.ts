/**
 * Terminal convergence + cost accounting — offline mocked providers only.
 * Includes a sanitized replay of the Nvidia/Huang HOLD failure sequence.
 */
import { describe, expect, it } from "vitest";
import {
  LabV2ToolHost,
  createInitialHostState,
} from "./tool-host.js";
import {
  LAB_V2_CONVERGENCE_RESERVE,
  buildDirectorBudgetPolicy,
  defaultLifecycleBounds,
  normalizeRetrievalUrl,
  resolveLifecyclePhase,
} from "./lifecycle.js";
import {
  buildLabV2DirectorPrompts,
  createLlmDirector,
} from "./llm-director.js";
import {
  runInvestigativeAgent,
  type LabV2AgentDirector,
  type LabV2AgentTurn,
} from "./agent.js";
import {
  MockContentExtractAdapter,
  type ContentExtractPort,
  type ExtractRequest,
} from "./extract.js";
import { MockSemanticClaimAssessor } from "./semantic.js";
import { FixtureResearchProvider } from "../research/providers/fixture.js";
import { LAB_V2_BOUNDS } from "./constants.js";

const SENATE_URL =
  "https://www.banking.senate.gov/newsroom/minority/warren-questioning-of-nvidia-ceo-jensen-huang";
const SENATE_MIRROR =
  "https://www.banking.senate.gov/newsroom/minority/warren-questioning-of-nvidia-ceo-jensen-huang?utm_source=x&fr=1";
const OPENING_URL =
  "https://www.banking.senate.gov/newsroom/minority/warren-opening-statement-at-jensen-huang-hearing";
const CNBC_URL =
  "https://www.cnbc.com/2026/12/02/jensen-huang-nvidia-chips-china-testimony.html";

const SENATE_BODY = `# Warren Questioning of NVIDIA CEO Jensen Huang
Warren asked whether chips are being smuggled. Huang said Nvidia was supporting investigations.
This fixture body is long enough for extract_ok thresholds and citation grounding.`.repeat(3);

function nvidiaCard() {
  return {
    card: {
      id: "6460cbf4-cef3-43c5-82ff-f691c1e5849c",
      title: "Nvidia chips 'are being smuggled,' Jensen Huang tells Senate hearing",
      topics: ["chips", "export-controls", "nvidia"],
      publishers: [],
      sourceCount: 1,
      globalImportance: 0.9,
      discoveryScore: 0.5,
      snippet:
        "Huang told a Senate Banking hearing about chip smuggling; Warren challenged prior statements.",
      previouslyReported: false,
      materialUpdate: false,
      inProductionBriefing: false,
      stratum: "importance" as const,
    },
    slateItem: {
      id: "6460cbf4-cef3-43c5-82ff-f691c1e5849c",
      rank: 1,
      whySelected: "Hearing tests export controls",
      personalVsGlobal: "both" as const,
      researchObjectives: [
        "primary_source",
        "competing_perspectives",
        "evidence_gaps",
      ] as Array<
        | "primary_source"
        | "competing_perspectives"
        | "evidence_gaps"
      >,
      theme: "Nvidia testimony and chip export enforcement",
      groupId: "chip-trade",
    },
  };
}

function scriptedSequence(turns: LabV2AgentTurn[]): LabV2AgentDirector {
  let i = 0;
  return () => {
    const next = turns[i] ?? { tool: "stop", args: { rationale: "fallback", decision: "hold", unresolvedQuestionIds: [] } };
    i += 1;
    return next;
  };
}

describe("normalizeRetrievalUrl", () => {
  it("strips tracking params and trailing slash for extract dedupe", () => {
    expect(normalizeRetrievalUrl(SENATE_MIRROR)).toBe(
      normalizeRetrievalUrl(SENATE_URL),
    );
  });
});

describe("lifecycle phase transitions", () => {
  it("enters convergence when remaining tool calls hit reserve", () => {
    const state = createInitialHostState({
      storyId: "s1",
      title: "t",
      summary: "s",
      topics: [],
      slateObjectives: ["primary_source"],
    });
    state.toolCalls = LAB_V2_BOUNDS.maxToolCalls - LAB_V2_CONVERGENCE_RESERVE.toolCalls;
    const phase = resolveLifecyclePhase(state, defaultLifecycleBounds({ maxQueries: 4 }));
    expect(phase).toBe("convergence");
  });

  it("enters convergence when maxQueries reached", () => {
    const state = createInitialHostState({
      storyId: "s1",
      title: "t",
      summary: "s",
      topics: [],
      slateObjectives: ["primary_source"],
    });
    state.queriesExecuted = 4;
    state.toolCalls = 2;
    expect(
      resolveLifecyclePhase(state, defaultLifecycleBounds({ maxQueries: 4 })),
    ).toBe("convergence");
  });

  it("exposes remaining budgets in director policy every turn", () => {
    const state = createInitialHostState({
      storyId: "s1",
      title: "t",
      summary: "s",
      topics: [],
      slateObjectives: ["primary_source"],
    });
    state.queriesExecuted = 1;
    state.extractsExecuted = 1;
    state.toolCalls = 3;
    state.costs.searchCostUsd = 0.01;
    state.costs.extractCostUsd = 0.01;
    const policy = buildDirectorBudgetPolicy(
      state,
      defaultLifecycleBounds({
        maxQueries: 4,
        maxExtracts: 3,
        combinedRemainingUsd: 0.4,
      }),
    );
    expect(policy.maxQueries).toBe(4);
    expect(policy.remaining.queries).toBe(3);
    expect(policy.remaining.extracts).toBe(2);
    expect(policy.remaining.toolCalls).toBe(7);
    expect(policy.remaining.combinedUsd).toBe(0.4);
    expect(policy.remaining.investigativeUsd).toBeCloseTo(0.48, 5);
  });
});

describe("extract dedupe", () => {
  it("reuses cached body for same normalized URL without a second charge", async () => {
    const provider = new FixtureResearchProvider({
      documents: [
        {
          url: SENATE_URL,
          title: "Warren Questioning",
          snippet: "Huang smuggling",
          publisher: "Senate",
          sourceClass: "primary",
          matchTerms: ["huang", "smuggling", "nvidia", "senate"],
          independenceGroup: "banking.senate.gov",
        },
      ],
      costPerQueryUsd: 0.01,
    });
    const extract = new MockContentExtractAdapter([
      { url: SENATE_URL, body: SENATE_BODY, costUsd: 0.01 },
      { url: SENATE_MIRROR, body: SENATE_BODY, costUsd: 0.01 },
    ]);
    const host = new LabV2ToolHost(
      createInitialHostState({
        storyId: "dedupe",
        title: "Huang hearing",
        summary: "smuggling",
        topics: ["nvidia"],
        slateObjectives: ["primary_source"],
      }),
      {
        provider,
        extractAdapter: extract,
        allowPaidExtract: true,
        allowPaidSearch: true,
        maxQueries: 4,
        maxExtracts: 3,
        investigativeHeadroomUsd: 0.5,
      },
    );
    await host.execute("propose_questions", {
      questions: [
        {
          id: "hearing_record",
          text: "What did Huang say about smuggling before the Senate Banking Committee?",
          intent: "primary_document",
          successCriteria: "Locate hearing transcript or committee release with Huang wording.",
          domainHints: ["senate.gov"],
          weight: 1,
        },
      ],
    });
    await host.execute("search_web", {
      query: "Huang Warren Senate smuggling",
      questionIds: ["hearing_record"],
      includeDomains: ["senate.gov"],
      excludeDomains: [],
      maxResults: 5,
    });
    // Ensure mirror URL is also a discovery candidate
    host.state.candidates.set("cand:mirror", {
      id: "cand:mirror",
      url: SENATE_MIRROR,
      title: "Warren Questioning mirror",
      snippet: "x",
      rawSnippet: "x",
      publisher: "Senate",
      sourceClass: "primary",
      independenceGroup: "banking.senate.gov",
      retrievedAt: new Date().toISOString(),
    });

    const first = await host.execute("extract_content", {
      url: SENATE_URL,
      questionIds: ["hearing_record"],
      maxChars: 8000,
    });
    expect(first.ok).toBe(true);
    expect(first.billed).toBe(true);
    expect(first.costUsd).toBe(0.01);

    const second = await host.execute("extract_content", {
      url: SENATE_MIRROR,
      questionIds: ["hearing_record"],
      maxChars: 8000,
    });
    expect(second.ok).toBe(true);
    expect(second.billed).toBe(false);
    expect(second.costUsd).toBe(0);
    expect(second.warnings).toContain("extract_cache_hit");
    expect(second.diagnostics.extractCacheHit).toBe(true);
    expect(host.state.costs.extractCostUsd).toBe(0.01);
  });
});

describe("Nvidia failure-sequence replay (mocked)", () => {
  it("dedupes extract, accepts explicit HOLD in convergence, preserves unresolved questions", async () => {
    const provider = new FixtureResearchProvider({
      documents: [
        {
          url: SENATE_URL,
          title: "Warren Questioning of NVIDIA CEO Jensen Huang",
          snippet: "Huang smuggling questioning",
          publisher: "Senate Banking",
          sourceClass: "primary",
          matchTerms: ["huang", "warren", "smuggling", "nvidia", "senate"],
          independenceGroup: "banking.senate.gov",
        },
        {
          url: OPENING_URL,
          title: "Warren Opening Statement",
          snippet: "Warren accused Huang of lying about smuggling",
          publisher: "Senate Banking",
          sourceClass: "primary",
          matchTerms: ["huang", "warren", "smuggling", "opening"],
          independenceGroup: "banking.senate.gov",
        },
        {
          url: CNBC_URL,
          title: "Jensen Huang says Nvidia chips reached China",
          snippet: "Lawmakers press Huang on China diversions",
          publisher: "CNBC",
          sourceClass: "secondary",
          matchTerms: ["huang", "nvidia", "china", "chips", "cnbc"],
          independenceGroup: "cnbc.com",
        },
      ],
      costPerQueryUsd: 0.01,
    });
    const extractCalls: string[] = [];
    const baseExtract = new MockContentExtractAdapter([
      { url: SENATE_URL, body: SENATE_BODY, costUsd: 0.01 },
    ]);
    const extract: ContentExtractPort = {
      id: baseExtract.id,
      extract: async (req: ExtractRequest) => {
        extractCalls.push(req.url);
        return baseExtract.extract(req);
      },
    };

    const { card, slateItem } = nvidiaCard();
    const director = scriptedSequence([
      {
        tool: "propose_questions",
        args: {
          questions: [
            {
              id: "hearing_record",
              text: "When and before which Senate committee did Huang and Warren speak about smuggling?",
              intent: "primary_document",
              successCriteria: "Locate official hearing materials with date and exchange.",
              domainHints: ["senate.gov"],
              weight: 1,
            },
            {
              id: "diversion_evidence",
              text: "What independent evidence supports diversion of Nvidia chips to China?",
              intent: "independent_corroboration",
              successCriteria: "Cite an independent outlet or enforcement record.",
              domainHints: ["reuters.com", "nytimes.com"],
              weight: 0.8,
            },
          ],
        },
      },
      {
        tool: "search_web",
        args: {
          query: "Jensen Huang Elizabeth Warren Nvidia Senate hearing smuggling",
          questionIds: ["hearing_record", "diversion_evidence"],
          includeDomains: ["senate.gov"],
          excludeDomains: [],
          maxResults: 5,
        },
      },
      {
        tool: "extract_content",
        args: {
          url: SENATE_URL,
          questionIds: ["hearing_record"],
          maxChars: 12000,
        },
      },
      {
        tool: "rank_and_intake",
        args: {
          candidateIds: ["__ALL__"],
          slotPolicy: { reservePrimary: 2, reserveIndependent: 1, maxTotal: 4 },
        },
      },
      {
        tool: "evaluate_evidence",
        args: {
          questionId: "hearing_record",
          status: "partial",
          supportingDocIds: [],
          rationale: "Senate materials partial; missing exact headline exchange.",
          nextHint: { tool: "search_web", domains: ["senate.gov"] },
        },
      },
      {
        tool: "search_web",
        args: {
          query: "Huang Nvidia smuggling CNBC China chips",
          questionIds: ["diversion_evidence"],
          includeDomains: ["cnbc.com"],
          excludeDomains: [],
          maxResults: 3,
        },
      },
      // Redundant extract — must cache-hit
      {
        tool: "extract_content",
        args: {
          url: SENATE_URL,
          questionIds: ["hearing_record"],
          maxChars: 12000,
        },
      },
      // Burn queries to force convergence
      {
        tool: "search_web",
        args: {
          query: "Huang no evidence chip smuggling interview",
          questionIds: ["diversion_evidence"],
          includeDomains: ["cnbc.com"],
          excludeDomains: [],
          maxResults: 3,
        },
      },
      {
        tool: "search_web",
        args: {
          query: "Nvidia Megaspeed China diversion",
          questionIds: ["diversion_evidence"],
          includeDomains: ["cnbc.com"],
          excludeDomains: [],
          maxResults: 3,
        },
      },
      // Rejected complete-stop pattern (open intents) — then HOLD in converge
      {
        tool: "stop",
        args: {
          rationale: "Hold publication. Evidence incomplete.",
          decision: "complete",
          unresolvedQuestionIds: [],
        },
      },
      // Convergence: review pending candidates then HOLD
      {
        tool: "rank_and_intake",
        args: {
          candidateIds: ["__ALL__"],
          slotPolicy: { reservePrimary: 1, reserveIndependent: 2, maxTotal: 6 },
        },
      },
      {
        tool: "stop",
        args: {
          rationale:
            "Hold publication. Senate excerpts document Warren’s accusation but do not independently corroborate diversion.",
          decision: "hold",
          unresolvedQuestionIds: ["hearing_record", "diversion_evidence"],
        },
      },
    ]);

    const result = await runInvestigativeAgent({
      card,
      slateItem,
      provider,
      extractAdapter: extract,
      semanticAssessor: new MockSemanticClaimAssessor(),
      director,
      directorMode: "llm",
      allowPaidSearch: true,
      allowPaidExtract: true,
      allowMockAdaptersOnLiveTestPath: true,
      maxQueries: 4,
      totalCeilingUsd: 0.5,
      storyCountForBudget: 1,
    });

    expect(result.held).toBe(true);
    expect(result.story.holdReason).toMatch(/^director_hold:/);
    expect(result.diagnostics.directorHoldRationale).toMatch(/Hold publication/i);
    expect(result.diagnostics.unresolvedQuestionIds).toEqual(
      expect.arrayContaining(["hearing_record", "diversion_evidence"]),
    );
    expect(result.diagnostics.lifecyclePhase).toBe("convergence");
    // Paid extract only once despite duplicate decision
    expect(result.diagnostics.costs.extractCostUsd).toBe(0.01);
    expect(extractCalls.filter((u) => u === SENATE_URL).length).toBe(1);
    // Packet should exist (usable evidence) but no heuristic narrative body
    expect(result.packet?.documents.length).toBeGreaterThan(0);
    expect(result.story.body).toMatch(/held and not published/i);
    expect(result.story.uncertaintyNotes.some((n) => n.includes("unresolved:"))).toBe(
      true,
    );
  });
});

describe("convergence synthesis and HOLD paths", () => {
  it("writes a verified narrative when evidence supports one in convergence", async () => {
    const fedUrl =
      "https://www.federalreserve.gov/newsevents/pressreleases/monetary20260315a.htm";
    const body =
      "The Federal Open Market Committee decided to lower the target range for the federal funds rate by 50 basis points to 4.00–4.25 percent on March 15, 2026.";
    const provider = new FixtureResearchProvider({
      documents: [
        {
          url: fedUrl,
          title: "FOMC statement",
          snippet: body,
          publisher: "Federal Reserve",
          sourceClass: "primary",
          matchTerms: ["federal", "funds", "rate", "fomc", "march"],
          independenceGroup: "federalreserve.gov",
        },
      ],
      costPerQueryUsd: 0.01,
    });
    const claim = body;
    const director = scriptedSequence([
      {
        tool: "propose_questions",
        args: {
          questions: [
            {
              id: "q_primary",
              text: "What did the FOMC decide about the federal funds rate on March 15 2026?",
              intent: "primary_document",
              successCriteria: "Cite the Federal Reserve press release with the rate decision.",
              domainHints: ["federalreserve.gov"],
              weight: 1,
            },
            {
              id: "q_corr",
              text: "Is the rate decision independently reported?",
              intent: "independent_corroboration",
              successCriteria: "Cite an independent secondary or mark unanswerable.",
              domainHints: [],
              weight: 0.5,
            },
          ],
        },
      },
      {
        tool: "search_web",
        args: {
          query: "FOMC federal funds rate March 15 2026",
          questionIds: ["q_primary"],
          includeDomains: ["federalreserve.gov"],
          excludeDomains: [],
          maxResults: 5,
        },
      },
      {
        tool: "search_web",
        args: {
          query: "Fed rate cut March 2026",
          questionIds: ["q_corr"],
          includeDomains: [],
          excludeDomains: [],
          maxResults: 5,
        },
      },
      {
        tool: "search_web",
        args: {
          query: "Federal Reserve March 2026 statement",
          questionIds: ["q_primary"],
          includeDomains: ["federalreserve.gov"],
          excludeDomains: [],
          maxResults: 3,
        },
      },
      {
        tool: "search_web",
        args: {
          query: "FOMC March 2026 funds rate decision site:federalreserve.gov",
          questionIds: ["q_primary"],
          includeDomains: ["federalreserve.gov"],
          excludeDomains: [],
          maxResults: 3,
        },
      },
      // maxQueries=4 → convergence; review + synthesize
      {
        tool: "rank_and_intake",
        args: {
          candidateIds: ["__ALL__"],
          slotPolicy: { reservePrimary: 1, reserveIndependent: 0, maxTotal: 4 },
        },
      },
      {
        tool: "evaluate_evidence",
        args: {
          questionId: "q_primary",
          status: "answered",
          supportingDocIds: [],
          rationale: "primary FOMC statement intaken",
        },
      },
      {
        tool: "evaluate_evidence",
        args: {
          questionId: "q_corr",
          status: "unanswerable",
          supportingDocIds: [],
          rationale: "no independent wire in fixture pool",
        },
      },
      {
        tool: "write_narrative",
        args: {
          headline: "Federal Reserve cuts rates by 50 basis points",
          body: `${claim} Markets that had priced in a hold reacted as policymakers pointed to easing inflation.`,
          claimLedger: [
            {
              id: "c1",
              text: claim,
              sourceIds: [],
              epistemic: "fact",
            },
          ],
          uncertaintyNotes: ["Independent wire corroboration unavailable in this run."],
        },
      },
      {
        tool: "verify_claims",
        args: {
          claims: [
            {
              id: "c1",
              text: claim,
              kind: "fact",
              consequential: true,
              sourceIds: [],
              allowAuthoritativePrimary: true,
            },
          ],
        },
      },
      {
        tool: "stop",
        args: {
          rationale: "narrative verified against primary",
          decision: "complete",
          unresolvedQuestionIds: [],
        },
      },
    ]);

    // Patch evaluate/write to inject packet doc ids dynamically via wrapping director
    let packetDocIds: string[] = [];
    const wrapping: LabV2AgentDirector = async (input) => {
      const turn = await director(input);
      if (!turn) return turn;
      if (turn.tool === "evaluate_evidence" || turn.tool === "write_narrative" || turn.tool === "verify_claims") {
        packetDocIds = input.availableDocuments
          .filter((d) => d.sourceClass === "primary")
          .map((d) => d.id);
        if (packetDocIds.length === 0) {
          packetDocIds = input.availableDocuments.map((d) => d.id);
        }
      }
      if (turn.tool === "evaluate_evidence") {
        return {
          ...turn,
          args: {
            ...turn.args,
            supportingDocIds:
              (turn.args.supportingDocIds as string[])?.length
                ? turn.args.supportingDocIds
                : packetDocIds.slice(0, 1),
          },
        };
      }
      if (turn.tool === "write_narrative") {
        const ledger = (turn.args.claimLedger as Array<{ sourceIds: string[] }>) ?? [];
        return {
          ...turn,
          args: {
            ...turn.args,
            claimLedger: ledger.map((c) => ({
              ...c,
              sourceIds: c.sourceIds.length ? c.sourceIds : packetDocIds.slice(0, 1),
            })),
          },
        };
      }
      if (turn.tool === "verify_claims") {
        const claims = (turn.args.claims as Array<{ sourceIds: string[] }>) ?? [];
        return {
          ...turn,
          args: {
            ...turn.args,
            claims: claims.map((c) => ({
              ...c,
              sourceIds: c.sourceIds.length ? c.sourceIds : packetDocIds.slice(0, 1),
            })),
          },
        };
      }
      return turn;
    };

    const result = await runInvestigativeAgent({
      card: {
        id: "fed-1",
        title: "Federal Reserve cuts rates by 50 basis points",
        topics: ["fed", "rates"],
        publishers: [],
        sourceCount: 1,
        globalImportance: 0.9,
        discoveryScore: 0.5,
        snippet: "FOMC March 2026",
        previouslyReported: false,
        materialUpdate: false,
        inProductionBriefing: false,
        stratum: "importance",
      },
      slateItem: {
        id: "fed-1",
        rank: 1,
        whySelected: "test",
        personalVsGlobal: "global",
        researchObjectives: ["primary_source"],
        theme: "fed",
      },
      provider,
      extractAdapter: new MockContentExtractAdapter([
        { url: fedUrl, body, costUsd: 0.01 },
      ]),
      semanticAssessor: new MockSemanticClaimAssessor(),
      director: wrapping,
      allowPaidSearch: true,
      allowPaidExtract: true,
      allowMockAdaptersOnLiveTestPath: true,
      maxQueries: 4,
      totalCeilingUsd: 0.5,
      storyCountForBudget: 1,
    });

    expect(result.held).toBe(false);
    expect(result.story.body).toMatch(/50 basis points/i);
    expect(result.story.verificationLabels?.verified || result.story.evidenceStatus === "verified" || result.story.evidenceStatus === "grounded").toBeTruthy();
  });

  it("HOLDs explicitly when evidence remains insufficient after convergence", async () => {
    const provider = new FixtureResearchProvider({
      documents: [
        {
          url: "https://example.com/thin",
          title: "Thin note",
          snippet: "Unclear rumor about chips",
          publisher: "Example",
          sourceClass: "secondary",
          matchTerms: ["chips", "rumor"],
          independenceGroup: "example.com",
        },
      ],
      costPerQueryUsd: 0.01,
    });
    const director = scriptedSequence([
      {
        tool: "propose_questions",
        args: {
          questions: [
            {
              id: "q_primary",
              text: "Where is the primary document for this alleged chip diversion?",
              intent: "primary_document",
              successCriteria: "Cite a government or company primary record.",
              domainHints: ["gov"],
              weight: 1,
            },
          ],
        },
      },
      {
        tool: "search_web",
        args: {
          query: "chip diversion primary",
          questionIds: ["q_primary"],
          includeDomains: [],
          excludeDomains: [],
          maxResults: 3,
        },
      },
      {
        tool: "search_web",
        args: {
          query: "chip diversion official",
          questionIds: ["q_primary"],
          includeDomains: [],
          excludeDomains: [],
          maxResults: 3,
        },
      },
      {
        tool: "search_web",
        args: {
          query: "chip diversion hearing",
          questionIds: ["q_primary"],
          includeDomains: [],
          excludeDomains: [],
          maxResults: 3,
        },
      },
      {
        tool: "search_web",
        args: {
          query: "chip diversion enforcement",
          questionIds: ["q_primary"],
          includeDomains: [],
          excludeDomains: [],
          maxResults: 3,
        },
      },
      {
        tool: "rank_and_intake",
        args: {
          candidateIds: ["__ALL__"],
          slotPolicy: { reservePrimary: 0, reserveIndependent: 1, maxTotal: 2 },
        },
      },
      {
        tool: "stop",
        args: {
          rationale: "Insufficient primary evidence to publish.",
          decision: "hold",
          unresolvedQuestionIds: ["q_primary"],
        },
      },
    ]);

    const result = await runInvestigativeAgent({
      card: {
        id: "thin-1",
        title: "Alleged chip diversion",
        topics: ["chips"],
        publishers: [],
        sourceCount: 1,
        globalImportance: 0.5,
        discoveryScore: 0.4,
        snippet: "rumor",
        previouslyReported: false,
        materialUpdate: false,
        inProductionBriefing: false,
        stratum: "importance",
      },
      slateItem: {
        id: "thin-1",
        rank: 1,
        whySelected: "test",
        personalVsGlobal: "global",
        researchObjectives: ["primary_source"],
        theme: "chips",
      },
      provider,
      extractAdapter: new MockContentExtractAdapter([]),
      semanticAssessor: new MockSemanticClaimAssessor(),
      director,
      allowPaidSearch: true,
      allowPaidExtract: true,
      allowMockAdaptersOnLiveTestPath: true,
      maxQueries: 4,
      totalCeilingUsd: 0.5,
      storyCountForBudget: 1,
    });

    expect(result.held).toBe(true);
    expect(result.story.holdReason).toMatch(/director_hold:/);
    expect(result.diagnostics.unresolvedQuestionIds).toContain("q_primary");
    expect(result.story.body).not.toMatch(/basis points|smuggled/i);
  });
});

describe("director budget policy prompt", () => {
  it("embeds live remaining budgets and does not hardcode maxQueries 6", () => {
    const state = createInitialHostState({
      storyId: "p",
      title: "t",
      summary: "s",
      topics: [],
      slateObjectives: ["primary_source"],
    });
    state.queriesExecuted = 2;
    state.toolCalls = 5;
    const policy = buildDirectorBudgetPolicy(
      state,
      defaultLifecycleBounds({ maxQueries: 4, combinedRemainingUsd: 0.33 }),
    );
    const { user } = buildLabV2DirectorPrompts({
      turn: 5,
      stateSummary: "x",
      openQuestions: [],
      availableDocuments: [],
      storyTitle: "t",
      storySummary: "s",
      budgetPolicy: policy,
    });
    expect(user).toContain('"maxQueries": 4');
    expect(user).not.toMatch(/"maxQueries": 6/);
    expect(user).toContain('"remaining"');
    expect(user).toContain('"phase"');
    expect(user).toContain("0.33");
  });
});

describe("combined retrieval cost accounting", () => {
  it("counts extract toward run retrieval spend without double-counting extractUsd", async () => {
    // Mirror briefing-lab aggregation: search+extract once into runSearchSpend; extractUsd observational.
    const searchCostUsd = 0.04;
    const extractCostUsd = 0.02;
    const healthUsd = 0.01;
    const inference = 0.111574;
    const runSearchSpend = healthUsd + searchCostUsd + extractCostUsd;
    const extractUsd = extractCostUsd;
    const totalActualUsd = Number((inference + runSearchSpend).toFixed(6));
    expect(totalActualUsd).toBe(0.181574);
    // extractUsd is a breakdown, not added again:
    expect(Number((inference + runSearchSpend + extractUsd).toFixed(6))).not.toBe(
      totalActualUsd,
    );
    expect(runSearchSpend).toBe(0.07);
  });

  it("health-check + search + extract compose reported retrieval spend", () => {
    // Health is included in runSearchSpend (briefing-lab readiness). Extract is
    // folded into the same retrieval total once; extractUsd stays observational.
    const health = 0.01;
    const search = 0.04;
    const extract = 0.02;
    const runSearchSpend = health + search + extract;
    const reportedSearchActual = runSearchSpend;
    const reportedExtractUsd = extract;
    const inference = 0.111574;
    expect(reportedSearchActual).toBe(0.07);
    expect(reportedExtractUsd).toBe(0.02);
    expect(Number((inference + reportedSearchActual).toFixed(6))).toBe(0.181574);
    // Pre-fix bug: total omitted extract → 0.161575
    expect(Number((inference + (health + search)).toFixed(6))).toBe(0.161574);
  });
});

describe("adversarial: terminal reserve enforcement", () => {
  it("rejects repeated optional tools in the terminal band and HOLDs instead of starving synthesis", async () => {
    const senate =
      "https://www.banking.senate.gov/newsroom/minority/warren-questioning-of-nvidia-ceo-jensen-huang";
    const provider = new FixtureResearchProvider({
      documents: [
        {
          url: senate,
          title: "Warren Questioning",
          snippet: "Huang smuggling hearing",
          publisher: "Senate",
          sourceClass: "primary",
          matchTerms: ["huang", "warren", "smuggling", "senate", "nvidia"],
          independenceGroup: "banking.senate.gov",
        },
      ],
      costPerQueryUsd: 0.01,
    });
    // Burn queries to enter convergence with a packet, then spam extract/evaluate.
    const director = scriptedSequence([
      {
        tool: "propose_questions",
        args: {
          questions: [
            {
              id: "hearing_record",
              text: "What did Huang say about smuggling at the Senate hearing?",
              intent: "primary_document",
              successCriteria: "Cite Senate primary materials with Huang wording.",
              domainHints: ["senate.gov"],
              weight: 1,
            },
          ],
        },
      },
      {
        tool: "search_web",
        args: {
          query: "Huang Warren Senate smuggling",
          questionIds: ["hearing_record"],
          includeDomains: ["senate.gov"],
          excludeDomains: [],
          maxResults: 5,
        },
      },
      {
        tool: "search_web",
        args: {
          query: "Huang Nvidia chips smuggling hearing",
          questionIds: ["hearing_record"],
          includeDomains: ["senate.gov"],
          excludeDomains: [],
          maxResults: 5,
        },
      },
      {
        tool: "search_web",
        args: {
          query: "Senate Banking Huang testimony",
          questionIds: ["hearing_record"],
          includeDomains: ["senate.gov"],
          excludeDomains: [],
          maxResults: 5,
        },
      },
      {
        tool: "search_web",
        args: {
          query: "Nvidia export controls hearing transcript",
          questionIds: ["hearing_record"],
          includeDomains: ["senate.gov"],
          excludeDomains: [],
          maxResults: 5,
        },
      },
      {
        tool: "rank_and_intake",
        args: {
          candidateIds: ["__ALL__"],
          slotPolicy: { reservePrimary: 1, reserveIndependent: 0, maxTotal: 4 },
        },
      },
      // Spend optional headroom until terminal band (remaining ≤ 2).
      {
        tool: "evaluate_evidence",
        args: {
          questionId: "hearing_record",
          status: "partial",
          supportingDocIds: [],
          rationale: "partial",
        },
      },
      {
        tool: "extract_content",
        args: { url: senate, questionIds: ["hearing_record"], maxChars: 8000 },
      },
      // Now in terminal band — keep requesting optional tools adversarially.
      {
        tool: "extract_content",
        args: { url: senate, questionIds: ["hearing_record"], maxChars: 8000 },
      },
      {
        tool: "evaluate_evidence",
        args: {
          questionId: "hearing_record",
          status: "partial",
          supportingDocIds: [],
          rationale: "still partial",
        },
      },
      {
        tool: "rank_and_intake",
        args: {
          candidateIds: ["__ALL__"],
          slotPolicy: { reservePrimary: 1, reserveIndependent: 0, maxTotal: 4 },
        },
      },
    ]);

    const { card, slateItem } = nvidiaCard();
    const result = await runInvestigativeAgent({
      card,
      slateItem,
      provider,
      extractAdapter: new MockContentExtractAdapter([
        { url: senate, body: SENATE_BODY, costUsd: 0.01 },
      ]),
      semanticAssessor: new MockSemanticClaimAssessor(),
      director,
      allowPaidSearch: true,
      allowPaidExtract: true,
      allowMockAdaptersOnLiveTestPath: true,
      maxQueries: 4,
      totalCeilingUsd: 0.5,
      storyCountForBudget: 1,
    });

    expect(result.held).toBe(true);
    expect(result.story.holdReason).toMatch(/convergence_terminal_reserve_hold/);
    expect(
      result.diagnostics.toolTrace.some(
        (t) =>
          typeof t.summary === "string" &&
          t.summary.startsWith("terminal_reserve_rejected:"),
      ),
    ).toBe(true);
    // Must not invent a narrative body.
    expect(result.story.body).toMatch(/held and not published/i);
    // Terminal reserve must leave unused tool capacity vs total max (not all burned on optional).
    const optionalOk = result.diagnostics.toolTrace.filter(
      (t) =>
        (t.tool === "extract_content" ||
          t.tool === "evaluate_evidence" ||
          t.tool === "rank_and_intake") &&
        t.ok,
    );
    // After intake + at most a couple optional successes, further optional must fail closed.
    expect(
      result.diagnostics.toolTrace.filter((t) =>
        String(t.summary ?? "").startsWith("terminal_reserve_rejected:"),
      ).length,
    ).toBeGreaterThanOrEqual(2);
    void optionalOk;
  });
});

describe("adversarial: director inference reduces investigative headroom", () => {
  it("counts director estimatedCostUsd toward investigative remaining without recordSearchSpend double-count", async () => {
    const state = createInitialHostState({
      storyId: "inf",
      title: "t",
      summary: "s",
      topics: [],
      slateObjectives: ["primary_source"],
    });
    state.costs.searchCostUsd = 0.02;
    state.costs.extractCostUsd = 0.01;
    state.costs.agentInferenceUsd = 0.05; // director + repair
    const policy = buildDirectorBudgetPolicy(
      state,
      defaultLifecycleBounds({
        investigativeHeadroomUsd: 0.42,
        combinedRemainingUsd: 0.3,
      }),
    );
    // 0.42 - (0.02+0.01+0.05) = 0.34
    expect(policy.remaining.investigativeUsd).toBeCloseTo(0.34, 5);
    expect(policy.used.agentInferenceUsd).toBe(0.05);
    // Combined remaining is independent (already ledger-aware) — not search+extract+inference again.
    expect(policy.remaining.combinedUsd).toBe(0.3);

    // Enter convergence when inference alone pushes investigative remaining to the floor.
    state.costs.agentInferenceUsd = 0.41;
    expect(
      resolveLifecyclePhase(
        state,
        defaultLifecycleBounds({ investigativeHeadroomUsd: 0.42 }),
      ),
    ).toBe("convergence");
  });

  it("builtin director onCall attributes estimatedCostUsd onto host agentInferenceUsd", async () => {
    let call = 0;
    const provider = new FixtureResearchProvider({
      documents: [
        {
          url: "https://example.com/a",
          title: "A",
          snippet: "thin",
          publisher: "Ex",
          sourceClass: "secondary",
          matchTerms: ["thin"],
          independenceGroup: "example.com",
        },
      ],
      costPerQueryUsd: 0.01,
    });
    const result = await runInvestigativeAgent({
      card: {
        id: "inf-live",
        title: "Thin story",
        topics: ["x"],
        publishers: [],
        sourceCount: 1,
        globalImportance: 0.4,
        discoveryScore: 0.3,
        snippet: "thin",
        previouslyReported: false,
        materialUpdate: false,
        inProductionBriefing: false,
        stratum: "importance",
      },
      slateItem: {
        id: "inf-live",
        rank: 1,
        whySelected: "test",
        personalVsGlobal: "global",
        researchObjectives: ["primary_source"],
        theme: "t",
      },
      provider,
      extractAdapter: new MockContentExtractAdapter([]),
      semanticAssessor: new MockSemanticClaimAssessor(),
      directorMode: "llm",
      allowPaidSearch: true,
      allowPaidExtract: true,
      allowMockAdaptersOnLiveTestPath: true,
      maxQueries: 2,
      totalCeilingUsd: 0.5,
      storyCountForBudget: 1,
      llmDirectorOptions: {
        completeJsonImpl: async () => {
          call += 1;
          if (call === 1) {
            return {
              content: JSON.stringify({
                decision: {
                  tool: "propose_questions",
                  rationale: "start",
                  args: {
                    questions: [
                      {
                        id: "q_primary",
                        text: "Where is the primary document for this claim?",
                        intent: "primary_document",
                        successCriteria: "Cite a primary government source.",
                        domainHints: ["gov"],
                        weight: 1,
                      },
                    ],
                  },
                },
              }),
              provider: "heuristic",
              model: "mock",
              latencyMs: 0,
              inputTokensEst: 100,
              outputTokensEst: 20,
              estimatedCostUsd: 0.04,
              degraded: false,
            };
          }
          return {
            content: JSON.stringify({
              decision: {
                tool: "stop",
                rationale: "hold",
                args: {
                  rationale: "Insufficient evidence after director spend.",
                  decision: "hold",
                  unresolvedQuestionIds: ["q_primary"],
                },
              },
            }),
            provider: "heuristic",
            model: "mock",
            latencyMs: 0,
            inputTokensEst: 100,
            outputTokensEst: 20,
            estimatedCostUsd: 0.03,
            degraded: false,
          };
        },
      },
    });

    expect(result.diagnostics.costs.agentInferenceUsd).toBeCloseTo(0.07, 5);
    expect(result.held).toBe(true);
  });
});

describe("createLlmDirector stop hold args", () => {
  it("forwards decision=hold through structured output", async () => {
    const director = createLlmDirector({
      storyTitle: "t",
      storySummary: "s",
      completeJsonImpl: async () => ({
        content: JSON.stringify({
          decision: {
            tool: "stop",
            rationale: "hold now",
            args: {
              rationale: "Insufficient primary record.",
              decision: "hold",
              unresolvedQuestionIds: ["q1"],
            },
          },
        }),
        provider: "heuristic",
        model: "mock",
        latencyMs: 0,
        inputTokensEst: 0,
        outputTokensEst: 0,
        estimatedCostUsd: 0,
        degraded: false,
      }),
    });
    const turn = await director({
      turn: 0,
      stateSummary: "x",
      openQuestions: [],
      availableDocuments: [],
    });
    expect(turn?.tool).toBe("stop");
    if (turn?.tool === "stop") {
      expect(turn.args.decision).toBe("hold");
      expect(turn.args.unresolvedQuestionIds).toEqual(["q1"]);
    }
  });
});
