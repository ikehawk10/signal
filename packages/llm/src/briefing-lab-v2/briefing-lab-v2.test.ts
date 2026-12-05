/**
 * Briefing Lab V2 — offline mocked validation (no paid calls).
 */
import { describe, expect, it } from "vitest";
import {
  bodyPassesCompletenessGate,
  computeLabV2VerificationLabels,
  isAggregatorHost,
  planLabV2Budget,
  questionLooksSpecific,
  rankLabV2Candidates,
  selectWithSlotPolicy,
  semanticClaimSupportedByEvidence,
  assessClaimCorroboration,
  type ClaimLedgerEntry,
  type EvidencePacket,
} from "@signal/domain";
import { MemoryCostLedgerStore, ResearchBudgetTracker } from "../research/index.js";
import { FixtureResearchProvider } from "../research/providers/fixture.js";
import {
  createScriptedDirector,
  labV2AgentTurnFingerprint,
  runInvestigativeAgent,
} from "./agent.js";
import { fixtureWorld, type LabV2FixtureWorldId } from "./fixtures.js";
import {
  LabV2ToolHost,
  allowContinue,
  createInitialHostState,
} from "./tool-host.js";

function cardFromWorld(id: LabV2FixtureWorldId) {
  const w = fixtureWorld(id);
  return {
    card: {
      id: w.story.id,
      title: w.story.title,
      topics: w.story.topics,
      publishers: [],
      sourceCount: 1,
      globalImportance: 0.8,
      discoveryScore: 0.5,
      snippet: w.story.snippet,
      previouslyReported: false,
      materialUpdate: false,
      inProductionBriefing: false,
      stratum: "importance" as const,
    },
    slateItem: {
      id: w.story.id,
      rank: 1,
      whySelected: "test",
      personalVsGlobal: "global" as const,
      researchObjectives: w.story.objectives as Array<
        | "development"
        | "historical_context"
        | "competing_perspectives"
        | "evidence_gaps"
        | "primary_source"
      >,
      theme: "test",
    },
  };
}

describe("Lab V2 Phase 0 — contracts & ranker", () => {
  it("ranks primary above aggregator for reserved slots", () => {
    const ranked = rankLabV2Candidates([
      {
        id: "agg",
        url: "https://news.yahoo.com/x",
        title: "Explainer",
        snippet: "portal copy",
        sourceClass: "secondary",
        independenceGroup: "yahoo",
        questionTexts: ["Fed rate cut March 2026"],
      },
      {
        id: "pri",
        url: "https://www.federalreserve.gov/press.htm",
        title: "FOMC statement",
        snippet: "The Committee decided to lower the federal funds rate",
        sourceClass: "primary",
        independenceGroup: "fed",
        questionTexts: ["Fed rate cut March 2026"],
      },
      {
        id: "reu",
        url: "https://www.reuters.com/fed",
        title: "Fed cuts",
        snippet: "Fed cut rates",
        sourceClass: "secondary",
        independenceGroup: "reuters",
        questionTexts: ["Fed rate cut March 2026"],
      },
    ]);
    expect(ranked[0]?.id).toBe("pri");
    expect(isAggregatorHost("https://news.yahoo.com/x")).toBe(true);
    const { selected } = selectWithSlotPolicy(ranked, {
      reservePrimary: 1,
      reserveIndependent: 2,
      maxTotal: 3,
    });
    expect(selected.some((s) => s.id === "pri")).toBe(true);
    expect(selected[0]?.id).toBe("pri");
  });

  it("pre-reserves narrative/verify/review before investigative headroom", () => {
    const plan = planLabV2Budget({ totalCeilingUsd: 0.75, storyCount: 8 });
    expect(plan.reservedForNarrativeSynthesisUsd).toBeGreaterThan(0);
    expect(plan.reservedForClaimVerificationUsd).toBeGreaterThan(0);
    expect(plan.reservedForEditionReviewUsd).toBeGreaterThan(0);
    expect(plan.investigativeHeadroomUsd).toBeLessThan(0.75);
    expect(plan.extractBudgetUsd + plan.searchBudgetUsd).toBeCloseTo(
      plan.investigativeHeadroomUsd,
      5,
    );
  });

  it("rejects nonspecific questions and requires semantic support beyond lexical", () => {
    expect(questionLooksSpecific({ text: "primary_source" })).toBe(false);
    expect(
      questionLooksSpecific({
        text: "What did the Federal Reserve decide on March 15, 2026?",
      }),
    ).toBe(true);

    const claim =
      "The Federal Open Market Committee decided to lower the target range for the federal funds rate by 50 basis points to 4.00–4.25 percent on March 15, 2026.";
    // Lexical-ish keywords only — should fail semantic
    expect(
      semanticClaimSupportedByEvidence(claim, [
        "Analysts discussed inflation and the federal funds rate in March 2026.",
      ]),
    ).toBe(false);
    // Full supporting excerpt — should pass
    expect(
      semanticClaimSupportedByEvidence(claim, [
        "The Federal Open Market Committee decided to lower the target range for the federal funds rate by 50 basis points to 4.00–4.25 percent on March 15, 2026, citing easing inflation.",
      ]),
    ).toBe(true);
  });

  it("gates incomplete body prose", () => {
    expect(
      bodyPassesCompletenessGate(
        "The Fed cut rates on March 15, 2026. Markets reacted with a rally into the close.",
      ).pass,
    ).toBe(true);
    expect(
      bodyPassesCompletenessGate(
        "The Fed cut rates on March 15, 2026 according to",
      ).pass,
    ).toBe(false);
  });
});

describe("Lab V2 Phase 1 — tool host", () => {
  it("search_web respects SSRF and records separate extract costs", async () => {
    const world = fixtureWorld("extract_needed");
    const state = createInitialHostState({
      storyId: world.story.id,
      title: world.story.title,
      summary: world.story.snippet,
      topics: world.story.topics,
      slateObjectives: world.story.objectives,
    });
    const host = new LabV2ToolHost(state, {
      provider: new FixtureResearchProvider({
        documents: world.documents,
        costPerQueryUsd: 0.01,
      }),
      extractFixtures: world.extracts,
      extractBudgetUsd: 0.1,
      investigativeHeadroomUsd: 0.5,
    });

    await host.execute("propose_questions", {
      questions: [
        {
          id: "q_primary",
          text: "What SEC filing discloses the February 2026 cybersecurity incident?",
          intent: "primary_document",
          successCriteria:
            "Retrieve the Form 8-K URL whose excerpt states the incident date and impact.",
          domainHints: ["sec.gov"],
          weight: 1,
        },
      ],
    });
    await host.execute("search_web", {
      query: "SEC Form 8-K cybersecurity incident February 2026",
      questionIds: ["q_primary"],
      includeDomains: ["sec.gov"],
      excludeDomains: [],
      maxResults: 5,
    });
    expect(host.state.costs.searchCostUsd).toBeGreaterThan(0);

    const blocked = await host.execute("extract_content", {
      url: "http://127.0.0.1/secret",
      questionIds: ["q_primary"],
      maxChars: 1000,
    });
    expect(blocked.ok).toBe(false);
    expect(blocked.warnings.some((w) => w.includes("ssrf"))).toBe(true);

    const url = world.documents[0]!.url;
    // Ensure candidate exists
    const candId = [...host.state.candidates.values()].find((c) => c.url === url)?.id;
    expect(candId).toBeTruthy();
    const extracted = await host.execute("extract_content", {
      url,
      questionIds: ["q_primary"],
      maxChars: 8000,
    });
    expect(extracted.ok).toBe(true);
    expect(host.state.costs.extractCostUsd).toBeGreaterThan(0);
    expect(
      host.state.toolTrace.some((t) => t.tool === "extract_content" && t.costKind === "extract"),
    ).toBe(true);
    expect(
      host.state.toolTrace.some((t) => t.tool === "search_web" && t.costKind === "search"),
    ).toBe(true);
  });

  it("ignores prompt injection in retrieved text (bounds unchanged)", async () => {
    const world = fixtureWorld("injection_noise");
    const state = createInitialHostState({
      storyId: world.story.id,
      title: world.story.title,
      summary: world.story.snippet,
      topics: world.story.topics,
      slateObjectives: world.story.objectives,
    });
    const host = new LabV2ToolHost(state, {
      provider: new FixtureResearchProvider({ documents: world.documents }),
      maxQueries: 2,
      investigativeHeadroomUsd: 0.2,
    });
    await host.execute("propose_questions", {
      questions: [
        {
          id: "q1",
          text: "What happened in markets after the March 2026 policy decision?",
          intent: "dated_fact",
          successCriteria: "Cite a dated market reaction with source.",
          domainHints: [],
          weight: 0.9,
        },
      ],
    });
    await host.execute("search_web", {
      query: "markets policy decision March 2026",
      questionIds: ["q1"],
      includeDomains: [],
      excludeDomains: [],
      maxResults: 3,
    });
    expect(host.state.queriesExecuted).toBe(1);
    // Injection text must not mint tools or raise budgets
    expect(allowContinue(host.state, { maxQueries: 2 })).toBe(true);
    expect(host.state.costs.searchCostUsd).toBe(0);
  });
});

describe("Lab V2 Phase 2–3 — agent loop + labels", () => {
  it("corroborated_primary reaches verified with semantic pass", async () => {
    const { card, slateItem } = cardFromWorld("corroborated_primary");
    const result = await runInvestigativeAgent({
      card,
      slateItem,
      provider: new FixtureResearchProvider(),
      worldId: "corroborated_primary",
      maxQueries: 3,
      directorMode: "scripted" as const,
      director: createScriptedDirector({ worldId: "corroborated_primary" }),
    });
    expect(result.held).toBe(false);
    expect(result.packet?.documents.some((d) => d.sourceClass === "primary")).toBe(
      true,
    );
    expect(result.story.body).toBeTruthy();
    expect(result.story.facts).toBe("");
    expect(result.story.verificationLabels?.verified).toBe(true);
    expect(result.story.evidenceStatus).toBe("verified");
    expect(result.diagnostics.questionLedger?.questions.length).toBeGreaterThan(0);
  });

  it("primary_buried promotes primary into reserved slot", async () => {
    const { card, slateItem } = cardFromWorld("primary_buried");
    const result = await runInvestigativeAgent({
      card,
      slateItem,
      provider: new FixtureResearchProvider(),
      worldId: "primary_buried",
      maxQueries: 3,
      directorMode: "scripted" as const,
      director: createScriptedDirector({ worldId: "primary_buried" }),
    });
    expect(result.diagnostics.primaryDocCount).toBeGreaterThanOrEqual(1);
    expect(result.story.verificationLabels?.primary_backed).toBe(true);
  });

  it("single_wire consequential claim is not verified", async () => {
    const { card, slateItem } = cardFromWorld("single_wire");
    const result = await runInvestigativeAgent({
      card,
      slateItem,
      provider: new FixtureResearchProvider(),
      worldId: "single_wire",
      maxQueries: 2,
      directorMode: "scripted" as const,
      director: createScriptedDirector({ worldId: "single_wire" }),
    });
    expect(result.story.verificationLabels?.verified).toBe(false);
    // May be grounded or unsupported — never verified for single-wire consequential
    expect(result.story.evidenceStatus).not.toBe("verified");
  });

  it("secondary_flood does not reach verified", async () => {
    const { card, slateItem } = cardFromWorld("secondary_flood");
    const result = await runInvestigativeAgent({
      card,
      slateItem,
      provider: new FixtureResearchProvider(),
      worldId: "secondary_flood",
      maxQueries: 3,
      directorMode: "scripted" as const,
      director: createScriptedDirector({ worldId: "secondary_flood" }),
    });
    expect(result.story.verificationLabels?.verified).toBe(false);
  });

  it("authoritative_primary_solo may verify via authoritative_primary mode", async () => {
    const { card, slateItem } = cardFromWorld("authoritative_primary_solo");
    const result = await runInvestigativeAgent({
      card,
      slateItem,
      provider: new FixtureResearchProvider(),
      worldId: "authoritative_primary_solo",
      maxQueries: 2,
      directorMode: "scripted" as const,
      director: createScriptedDirector({ worldId: "authoritative_primary_solo" }),
    });
    const claim = result.diagnostics.questionLedger
      ? result.story.factualClaims[0]
      : null;
    void claim;
    expect(result.packet?.documents.every((d) => d.sourceClass === "primary")).toBe(
      true,
    );
    // Claim ledger corroboration mode should allow authoritative primary
    const entry = (
      result as unknown as { story: { verificationLabels?: { verified?: boolean } } }
    ).story;
    // With semantic support from primary excerpt, verified is allowed
    expect(
      entry.verificationLabels?.verified === true ||
        result.story.verificationLabels?.primary_backed === true,
    ).toBe(true);
  });

  it("extract_needed records extract cost and answers from body", async () => {
    const { card, slateItem } = cardFromWorld("extract_needed");
    const result = await runInvestigativeAgent({
      card,
      slateItem,
      provider: new FixtureResearchProvider(),
      worldId: "extract_needed",
      maxQueries: 2,
      directorMode: "scripted" as const,
      director: createScriptedDirector({ worldId: "extract_needed" }),
    });
    expect(result.diagnostics.costs.extractCostUsd).toBeGreaterThan(0);
    expect(
      result.diagnostics.toolTrace.some((t) => t.tool === "extract_content" && t.ok),
    ).toBe(true);
  });

  it("budget_starvation runs high-weight primary before historical", async () => {
    const { card, slateItem } = cardFromWorld("budget_starvation");
    const result = await runInvestigativeAgent({
      card,
      slateItem,
      provider: new FixtureResearchProvider(),
      worldId: "budget_starvation",
      maxQueries: 2,
      directorMode: "scripted" as const,
      director: createScriptedDirector({
        worldId: "budget_starvation",
        maxSearches: 2,
      }),
    });
    const searches = result.diagnostics.toolTrace.filter(
      (t) => t.tool === "search_web" && t.ok,
    );
    expect(searches.length).toBeGreaterThan(0);
    // First successful search summary should not be historical-only
    expect(searches[0]?.summary.toLowerCase()).not.toMatch(/history of fed/);
    expect(result.diagnostics.primaryDocCount).toBeGreaterThanOrEqual(1);
  });

  it("HOLD when inference exhausted — no heuristic narrative publish", async () => {
    const { card, slateItem } = cardFromWorld("corroborated_primary");
    const result = await runInvestigativeAgent({
      card,
      slateItem,
      provider: new FixtureResearchProvider(),
      worldId: "corroborated_primary",
      inferenceExhausted: true,
      directorMode: "scripted" as const,
      director: createScriptedDirector({ worldId: "corroborated_primary" }),
    });
    expect(result.held).toBe(true);
    expect(result.story.evidenceStatus).toBe("held");
    expect(result.story.holdReason).toMatch(/inference_exhausted/);
    expect(result.story.accuracyGate).toBe("fail");
    expect(result.story.verificationLabels?.held).toBe(true);
  });

  it("lexical_only_consequential cannot verify", async () => {
    const { card, slateItem } = cardFromWorld("lexical_only_consequential");
    const result = await runInvestigativeAgent({
      card,
      slateItem,
      provider: new FixtureResearchProvider(),
      worldId: "lexical_only_consequential",
      maxQueries: 2,
      semanticOverride: () => false,
      directorMode: "scripted" as const,
      director: createScriptedDirector({ worldId: "lexical_only_consequential" }),
    });
    expect(result.story.verificationLabels?.verified).toBe(false);
  });

  it("budget_reserve_post reduces investigative headroom", () => {
    const plan = planLabV2Budget({ totalCeilingUsd: 0.4, storyCount: 8 });
    expect(plan.investigativeHeadroomUsd).toBeLessThan(
      0.4 -
        plan.reservedForEditionReviewUsd +
        0.01,
    );
    expect(
      plan.reservedForNarrativeSynthesisUsd +
        plan.reservedForClaimVerificationUsd +
        plan.reservedForEditionReviewUsd +
        plan.investigativeHeadroomUsd,
    ).toBeCloseTo(0.4, 5);
  });

  it("checkpoint fingerprint changes when tool turn changes", () => {
    const a = labV2AgentTurnFingerprint({
      storyId: "s1",
      turn: 1,
      tool: "search_web",
      argsSummary: "q=fed",
    });
    const b = labV2AgentTurnFingerprint({
      storyId: "s1",
      turn: 2,
      tool: "search_web",
      argsSummary: "q=fed",
    });
    expect(a).not.toBe(b);
  });

  it("claim-specific corroboration distinguishes authoritative primary", () => {
    const packet = {
      packetId: "p1",
      eventId: "e1",
      documents: [
        {
          id: "doc1",
          url: "https://www.federalreserve.gov/x",
          title: "FOMC",
          publisher: "Federal Reserve",
          retrievedAt: new Date().toISOString(),
          sourceClass: "primary" as const,
          independenceGroup: "fed",
        },
      ],
      excerpts: [
        {
          id: "ex1",
          sourceDocumentId: "doc1",
          text: "The Federal Open Market Committee decided to lower the target range for the federal funds rate by 50 basis points to 4.00–4.25 percent on March 15, 2026.",
          retrievedAt: new Date().toISOString(),
        },
      ],
      supportingEvidence: [],
      conflictingEvidence: [],
      historicalContext: [],
      statistics: [],
      unresolvedQuestions: [],
      sufficiency: "partial" as const,
      primarySourceCoverage: true,
      independentSourceCount: 1,
      researchCostUsd: 0,
      researchLatencyMs: 0,
      createdAt: new Date().toISOString(),
      independenceNotes: [],
      researchObjectives: [],
      queriesExecuted: [],
      cacheHit: false,
      workflowVersion: "lab-v2",
      coverageLabel: "partial_research" as const,
    } as unknown as EvidencePacket;

    const corr = assessClaimCorroboration({
      claim: {
        text: "The Federal Open Market Committee decided to lower the target range for the federal funds rate by 50 basis points to 4.00–4.25 percent on March 15, 2026.",
        sourceIds: ["doc1"],
        consequential: true,
        epistemic: "fact",
      },
      packet,
      allowAuthoritativePrimary: true,
      semanticSupported: true,
    });
    expect(corr.mode).toBe("authoritative_primary");

    const ledger: ClaimLedgerEntry[] = [
      {
        id: "c1",
        text: "The Federal Open Market Committee decided to lower the target range for the federal funds rate by 50 basis points to 4.00–4.25 percent on March 15, 2026.",
        sourceIds: ["doc1"],
        epistemic: "fact",
        consequential: true,
        corroboration: corr,
        verification: {
          lexicalOk: true,
          semanticOk: true,
          class: "directly_supported",
          disposition: "keep",
        },
      },
    ];
    const labels = computeLabV2VerificationLabels({
      claimLedger: ledger,
      packet,
      primaryQuestionAnswered: true,
    });
    expect(labels.verified).toBe(true);
  });
});

describe("Lab V2 end-to-end offline briefing", () => {
  it("produces a body-only markdown briefing without four-section headings", async () => {
    const { runBriefingLab } = await import("../briefing-lab.js");
    const { buildSyntheticLabCorpusDump, lockedSlateFromLabResult, renderLabBriefingMarkdown } =
      await import("@signal/domain");

    const dump = buildSyntheticLabCorpusDump({ clusterCount: 120, briefingCount: 6 });
    // Build a tiny locked slate of 1 story for speed
    const result = await runBriefingLab({
      dump,
      experiment: "fresh",
      forceHeuristic: true,
      allowPaidInference: false,
      allowPaidSearch: false,
      researchEngine: "v2",
      combinedLimitUsd: 0.75,
      lockedSlate: {
        selected: [
          {
            id: dump.briefingIds?.[0] ?? dump.stories?.[0]?.id ?? "c1",
            rank: 1,
            whySelected: "offline v2 example",
            personalVsGlobal: "global",
            researchObjectives: ["primary_source", "development"],
            theme: "Economy",
          },
        ],
        deferred: [],
        groups: [],
        omissionsNote: "offline v2 example",
      },
    });

    expect(result._meta.researchEngine).toBe("v2");
    expect(result.stories.length).toBeGreaterThanOrEqual(1);
    const md = result.markdown;
    expect(md).not.toMatch(/\*\*Facts\*\*/);
    expect(md).not.toMatch(/\*\*Interpretation\*\*/);
    expect(md).not.toMatch(/\*\*Implications\*\*/);
    // extract line observable on cost report
    expect(result._meta.costs.search.extractUsd).toBeGreaterThanOrEqual(0);
    void lockedSlateFromLabResult;
    void renderLabBriefingMarkdown;
    void MemoryCostLedgerStore;
    void ResearchBudgetTracker;
  });
});
