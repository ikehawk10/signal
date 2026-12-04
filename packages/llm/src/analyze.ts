import {
  ANALYSIS_STAGE_ORDER,
  StoryAnalysisSchema,
  type AnalysisStageResult,
  type EvidencePacket,
  type StoryAnalysis,
  buildEvidenceIntegrity,
  deriveEditorialHeadline,
  enrichAnalysisFromPacket,
  filterFabricatedHorizonForecasts,
  filterGroundedCitations,
  heuristicFraming,
  lookupSourceLean,
  projectStoryLayers,
  sanitizeReaderProse,
  sanitizeUntrustedText,
  validateClaimCitations,
} from "@signal/domain";
import {
  STORY_ANALYSIS_OLLAMA_FORMAT,
  STORY_ANALYSIS_OPENAI_FORMAT,
  asStringArray,
  joinStringField,
} from "./analysis-json-schema.js";
import { ANALYZE_PROMPT_VERSION, getLlmConfig } from "./config.js";
import { hashEvidencePacketForInferenceCache } from "./evidence-cache.js";
import {
  buildAnalysisRepairUser,
  buildCompactAnalyzeSystem,
  buildCompactAnalyzeUser,
} from "./prompts.js";
import { buildEvidencePack, predictBudgetForDepth, type ReasoningDepth } from "./depth.js";
import { getResearchConfig } from "./research/config.js";
import {
  assessNarrativeGrounding,
  cleanNarrativeProse,
  detectGenericFiller,
  focalPhraseFromTitle,
  stripUngroundedQuoteSpans,
  summarizeFromSources,
} from "./prose.js";
import {
  classifyLlmFailure,
  commitValidatedCache,
  completeJson,
  getCostLedger,
  invalidateCacheEntry,
  recordValidationFailure,
} from "./provider.js";

export interface AnalyzeSource {
  articleId: string;
  url: string;
  title: string;
  snippet: string;
  publisher: string;
}

export interface AnalyzeInput {
  clusterTitle: string;
  sources: AnalyzeSource[];
  topics: string[];
  /** Optional override; otherwise selected deterministically from evidence pack. */
  depth?: ReasoningDepth;
  experienceHints?: {
    horizon?: boolean;
    discovery?: boolean;
  };
  /** Phase 4 evidence packet when research populated one — never invent if absent. */
  evidencePacket?: EvidencePacket | null;
}

export interface AnalyzeResult {
  analysis: StoryAnalysis;
  modelInfo: string;
  stages: AnalysisStageResult[];
}

function stage(
  name: AnalysisStageResult["stage"],
  summary: string,
  status: AnalysisStageResult["status"] = "ok",
  latencyMs?: number,
): AnalysisStageResult {
  return {
    stage: name,
    status,
    summary: `${summary} [single-pass checklist — not a separate model call]`,
    latencyMs,
    execution: "single_pass_checklist",
  };
}

function heuristicAnalyze(input: AnalyzeInput): AnalyzeResult {
  const started = Date.now();
  const primary = input.sources[0]!;
  const allowedUrls = input.sources.map((s) => s.url);
  const framing = heuristicFraming(
    input.sources.map((s) => ({
      publisher: s.publisher,
      title: s.title,
      snippet: s.snippet,
    })),
  );
  const sourceLeans = input.sources.map((s) => lookupSourceLean(s.publisher));

  const pack = buildEvidencePack({
    sources: input.sources,
    topics: input.topics,
    depthOverride: input.depth,
    experienceHints: input.experienceHints,
  });
  const depth = pack.recommendedDepth;
  const short = depth === "short";
  // Agent 2 truncation hygiene — preserve readable prose without ellipsis artifacts.
  const what = summarizeFromSources(
    primary.title,
    primary.snippet,
    short ? 280 : depth === "deep" ? 560 : 480,
    allowedUrls,
  );
  const quoteSpan = cleanNarrativeProse(primary.snippet, 160, allowedUrls);
  const claims = validateClaimCitations(
    [
      {
        id: "c1",
        text: cleanNarrativeProse(primary.title, 200, allowedUrls),
        label: "fact" as const,
        citations: [
          {
            articleId: primary.articleId,
            url: primary.url,
            publisher: primary.publisher,
            ...(quoteSpan ? { quoteSpan } : {}),
            title: primary.title,
          },
        ],
        contradictedBy: [] as string[],
      },
      {
        id: "c2",
        text: `Interpretation only: lasting effects of “${focalPhraseFromTitle(primary.title, 64)}” are not settled by these excerpts alone.`,
        label: "interpretation" as const,
        citations: filterGroundedCitations(
          input.sources.slice(0, 2).map((s) => ({
            articleId: s.articleId,
            url: s.url,
            publisher: s.publisher,
            title: s.title,
          })),
          allowedUrls,
        ),
        uncertaintyNote: "Interpretation synthesized from available snippets only.",
        contradictedBy: [] as string[],
      },
    ],
    allowedUrls,
  );

  const whyItMatters = whyItMattersFor(primary.title, input.topics, primary.snippet);
  const implications = implicationsFor(
    primary.title,
    input.topics,
    primary.snippet,
    short,
    pack.sufficiency,
  );
  const narrativeGround = assessNarrativeGrounding(what, input.sources);
  const heuristicWarnings = [
    "DEGRADED: Generated without a live LLM API key — single-pass heuristic checklist over titles/snippets only. Not a multi-stage LLM pipeline. Not live-validated LLM quality.",
    `REASONING_DEPTH: ${depth} (deterministic evidence pack; publishers=${pack.publisherCount}; sufficiency=${pack.sufficiency}).`,
    "Citation validity ≠ semantic truth — URLs prove grounding, not correctness.",
    ...(pack.sufficiency === "thin"
      ? [
          "INSUFFICIENT_EVIDENCE: Source excerpts are thin; implications are conservative and may omit consequential detail.",
        ]
      : []),
    ...(pack.conflictHints.length
      ? pack.conflictHints.map((h) => `UNCERTAIN: ${h}`)
      : []),
    ...(narrativeGround.thin ? [narrativeGround.detail] : []),
  ];

  const events = input.sources.map(
    (s) => `${s.publisher}: ${cleanNarrativeProse(s.title, 160, allowedUrls)}`,
  );
  const comparisonNotes =
    input.sources.length > 1
      ? input.sources.slice(0, 4).map((s) => `${s.publisher} leads with: ${s.title}`)
      : ["Single-source cluster — cross-outlet comparison unavailable."];

  const evidenceIntegrity = buildEvidenceIntegrity({
    claims,
    allowedUrls,
    sources: input.sources,
    coverageMode: "excerpt",
  });

  const stages: AnalysisStageResult[] = ANALYSIS_STAGE_ORDER.map((name) => {
    switch (name) {
      case "evidence":
        return stage(name, `Collected ${input.sources.length} source snippets; coverage=excerpt.`);
      case "events":
        return stage(name, `Extracted ${events.length} event lines from titles.`);
      case "comparison":
        return stage(name, comparisonNotes[0] ?? "Compared available sources.");
      case "significance":
        return stage(name, whyItMatters.slice(0, 160));
      case "framing":
        return stage(name, framing.summary.slice(0, 160));
      case "implications":
        return stage(name, implications.slice(0, 160));
      case "narrative_continuity":
        return stage(
          name,
          "Heuristic continuity: link to followed narratives happens in worker, not model.",
        );
      case "summary":
        return stage(name, what.slice(0, 160));
      case "verification":
        return stage(
          name,
          `Grounded ${evidenceIntegrity.groundedClaimCount} claims; unsupported ${evidenceIntegrity.unsupportedClaimCount}.`,
        );
      case "editorial_review":
        return stage(
          name,
          "Editorial check: no sensational tone invented; fixture/heuristic labeled.",
        );
      default:
        return stage(name, "ok");
    }
  });

  const derivedHeadline = deriveEditorialHeadline({
    clusterTitle: input.clusterTitle,
    packet: input.evidencePacket,
    whatHappened: what,
    sources: input.sources,
  });
  const analysis = StoryAnalysisSchema.parse({
    whatHappened: what,
    whyItMatters: short
      ? cleanNarrativeProse(whyItMatters.split(".")[0] + ".", 220, allowedUrls)
      : whyItMatters,
    implications,
    headline: derivedHeadline.headline,
    claims,
    framing,
    sourceLeans,
    events,
    comparisonNotes,
    narrativeContinuity:
      "See Following timeline for material changes vs previously reported context.",
    evidenceIntegrity,
    analysisPass: "single_pass_heuristic",
    stages,
    horizonNotes: input.experienceHints?.horizon
      ? {
          facts: [primary.title],
          expertPredictions: predictionLinesFrom(input.sources),
          aiAnalysis: [
            `Heuristic trajectory read for “${primary.title}”: durability hinges on whether independent outlets continue to corroborate the core claim and whether institutions named in snippets act.`,
          ],
          competingPerspectives: framing.coverageDifferences.map(
            (d) => `${d.publisher} emphasizes: ${d.emphasis}`,
          ),
          uncertainty: [
            "Snippet-level evidence only; full articles may contain material caveats.",
            input.sources.length < 2
              ? "Single-source cluster — competing perspectives unavailable."
              : "Multi-source cluster still limited to feed titles/snippets.",
          ],
          forecasts: predictionLinesFrom(input.sources)
            .filter((p) => /predict|forecast|likely/i.test(p))
            .slice(0, 2)
            .map((text, i) => ({
              id: `f-${i + 1}`,
              text,
              horizon: "near-term",
              status: "open" as const,
            })),
        }
      : undefined,
    discoveryAngle: input.experienceHints?.discovery
      ? discoveryAngleFor(primary.title, primary.snippet, input.topics)
      : undefined,
    layers: undefined,
    analysisMode: "heuristic",
    warnings: heuristicWarnings,
  });

  const enriched = enrichAnalysisFromPacket(
    filterFabricatedHorizonForecasts(analysis),
    input.evidencePacket ?? null,
    { runVerification: Boolean(input.evidencePacket) },
  );
  const finalAnalysis = {
    ...enriched.analysis,
    layers:
      enriched.analysis.layers ??
      projectStoryLayers(enriched.analysis, {
        packet: input.evidencePacket ?? null,
      }),
  };

  stages[stages.length - 1] = {
    ...stages[stages.length - 1]!,
    latencyMs: Date.now() - started,
  };

  return {
    analysis: StoryAnalysisSchema.parse(finalAnalysis),
    modelInfo: "heuristic-v2-single-pass",
    stages,
  };
}

function failedAiResult(input: AnalyzeInput, error: string, modelInfo: string): AnalyzeResult {
  const allowedUrls = input.sources.map((s) => s.url);
  const primary = input.sources[0]!;
  const stages = ANALYSIS_STAGE_ORDER.map((name) =>
    stage(name, `AI inference failed: ${error}`, "failed"),
  );
  const analysis = StoryAnalysisSchema.parse({
    whatHappened: `AI analysis unavailable for “${primary.title}”. ${error}`,
    whyItMatters:
      "Model inference did not complete. No heuristic substitute was applied because an AI provider was selected.",
    implications:
      "Retry when the provider is healthy, or set SIGNAL_ALLOW_HEURISTIC_FALLBACK=true to allow explicit degraded heuristic output.",
    claims: [
      {
        id: "c1",
        text: primary.title,
        label: "unknown",
        citations: filterGroundedCitations(
          [
            {
              articleId: primary.articleId,
              url: primary.url,
              publisher: primary.publisher,
              title: primary.title,
            },
          ],
          allowedUrls,
        ),
        uncertaintyNote: "AI inference failed — claim not model-validated.",
        contradictedBy: [],
      },
    ],
    framing: {
      tone: "unknown",
      emotionalLanguage: [],
      selectiveEmphasis: [],
      coverageDifferences: [],
      summary: "Framing not analyzed — AI inference failed.",
      confidence: "unknown",
      evidence: [],
    },
    sourceLeans: input.sources.map((s) => lookupSourceLean(s.publisher)),
    events: [],
    comparisonNotes: [],
    analysisPass: "single_pass_llm",
    stages,
    analysisMode: "llm",
    warnings: [
      `AI_INFERENCE_FAILED: ${error}`,
      "Heuristic analysis was NOT silently substituted.",
    ],
  });
  return { analysis, modelInfo, stages };
}

/**
 * Coerce partial 4B JSON into a Zod-ready shape without inventing facts.
 * Normalizes equivalent representations (e.g. implications array → joined string).
 * Framing/arrays get safe empty defaults; missing core narrative fields still fail Zod.
 */
export function coerceLlmAnalysisJson(raw: unknown): unknown {
  if (!raw || typeof raw !== "object") return raw;
  const o = { ...(raw as Record<string, unknown>) };

  const what = joinStringField(o.whatHappened);
  const why = joinStringField(o.whyItMatters);
  const impl = joinStringField(o.implications);
  const headline = joinStringField(o.headline);
  if (what !== undefined) o.whatHappened = what;
  if (why !== undefined) o.whyItMatters = why;
  if (impl !== undefined) o.implications = impl;
  if (headline !== undefined) o.headline = headline;

  if (!o.framing || typeof o.framing !== "object") {
    o.framing = {
      tone: "unknown",
      emotionalLanguage: [],
      selectiveEmphasis: [],
      coverageDifferences: [],
      summary: "Framing fields incomplete in model output.",
      confidence: "unknown",
      evidence: [],
    };
  } else {
    const f = { ...(o.framing as Record<string, unknown>) };
    f.tone = f.tone ?? "unknown";
    f.emotionalLanguage = asStringArray(f.emotionalLanguage);
    f.selectiveEmphasis = asStringArray(f.selectiveEmphasis);
    f.coverageDifferences = Array.isArray(f.coverageDifferences)
      ? f.coverageDifferences
      : [];
    const summary = joinStringField(f.summary);
    f.summary = summary ?? "";
    f.confidence = f.confidence ?? "unknown";
    f.evidence = asStringArray(f.evidence);
    o.framing = f;
  }
  if (!Array.isArray(o.claims)) o.claims = [];
  o.claims = (o.claims as unknown[]).map((c, i) => {
    if (!c || typeof c !== "object") {
      return {
        id: `c${i + 1}`,
        text: "Malformed claim omitted.",
        label: "unknown",
        citations: [],
        contradictedBy: [],
      };
    }
    const claim = { ...(c as Record<string, unknown>) };
    claim.id = String(claim.id ?? `c${i + 1}`);
    const claimText = joinStringField(claim.text);
    claim.text = claimText || "Empty claim text.";
    claim.label = claim.label ?? "unknown";
    claim.citations = Array.isArray(claim.citations) ? claim.citations : [];
    claim.contradictedBy = Array.isArray(claim.contradictedBy)
      ? claim.contradictedBy
      : [];
    return claim;
  });
  o.sourceLeans = Array.isArray(o.sourceLeans) ? o.sourceLeans : [];
  o.events = asStringArray(o.events);
  o.comparisonNotes = asStringArray(o.comparisonNotes);
  o.warnings = asStringArray(o.warnings);
  o.analysisMode = "llm";
  return o;
}

/** Try parse + coerce + Zod. Returns error message on failure. */
export function tryParseStoryAnalysis(content: string): {
  ok: true;
  analysis: StoryAnalysis;
  normalizedJson: string;
} | {
  ok: false;
  error: string;
} {
  try {
    const parsed = JSON.parse(content) as unknown;
    const withMode = coerceLlmAnalysisJson(parsed);
    const analysis = StoryAnalysisSchema.parse(withMode);
    return {
      ok: true,
      analysis,
      normalizedJson: JSON.stringify(withMode),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/** Packet documents become citation-grounding sources without inventing lean labels. */
export function packetGroundingSources(
  packet: EvidencePacket | null | undefined,
): AnalyzeSource[] {
  if (!packet?.documents?.length) return [];
  return packet.documents.slice(0, 8).map((d) => {
    const excerpt = packet.excerpts.find((e) => e.sourceDocumentId === d.id);
    return {
      articleId: d.id,
      url: d.url,
      title: d.title,
      snippet: (excerpt?.text ?? "").slice(0, 600),
      publisher: d.publisher,
    };
  });
}

function analysisGroundingSources(input: AnalyzeInput): AnalyzeSource[] {
  const packetSources = packetGroundingSources(input.evidencePacket);
  if (!packetSources.length) return input.sources;
  const seen = new Set(input.sources.map((s) => s.url));
  return [
    ...input.sources,
    ...packetSources.filter((s) => {
      if (seen.has(s.url)) return false;
      seen.add(s.url);
      return true;
    }),
  ];
}

function finalizeLlmAnalysis(
  input: AnalyzeInput,
  analysis: StoryAnalysis,
  meta: {
    provider: string;
    model: string;
    latencyMs?: number;
    cacheHit?: boolean;
    repaired?: boolean;
  },
): AnalyzeResult {
  const grounding = analysisGroundingSources(input);
  const allowedUrls = grounding.map((s) => s.url);
  const depth = buildEvidencePack({
    sources: input.sources,
    topics: input.topics,
    depthOverride: input.depth,
    experienceHints: input.experienceHints,
  }).recommendedDepth;
  const maxWhat = depth === "short" ? 280 : depth === "deep" ? 640 : 520;
  const maxWhy = depth === "short" ? 220 : depth === "deep" ? 480 : 420;
  const maxImpl = depth === "short" ? 220 : depth === "deep" ? 480 : 420;

  analysis.whatHappened = sanitizeReaderProse(
    cleanNarrativeProse(analysis.whatHappened, maxWhat, allowedUrls),
    maxWhat,
  );
  analysis.whyItMatters = sanitizeReaderProse(
    cleanNarrativeProse(analysis.whyItMatters, maxWhy, allowedUrls),
    maxWhy,
  );
  analysis.implications = sanitizeReaderProse(
    cleanNarrativeProse(analysis.implications, maxImpl, allowedUrls),
    maxImpl,
  );
  if (analysis.headline) {
    analysis.headline = sanitizeReaderProse(analysis.headline, 120);
  } else {
    const derived = deriveEditorialHeadline({
      clusterTitle: input.clusterTitle,
      packet: input.evidencePacket,
      whatHappened: analysis.whatHappened,
      sources: input.sources,
    });
    analysis.headline = derived.headline;
    if (derived.warnings.length) {
      analysis.warnings = [...(analysis.warnings ?? []), ...derived.warnings];
    }
  }
  if (analysis.discoveryAngle) {
    analysis.discoveryAngle = {
      ...analysis.discoveryAngle,
      whyOverlooked: cleanNarrativeProse(
        analysis.discoveryAngle.whyOverlooked,
        280,
        allowedUrls,
      ),
      curiosityHook: cleanNarrativeProse(
        analysis.discoveryAngle.curiosityHook,
        240,
        allowedUrls,
      ),
      worldviewExpansion: analysis.discoveryAngle.worldviewExpansion
        ? cleanNarrativeProse(
            analysis.discoveryAngle.worldviewExpansion,
            240,
            allowedUrls,
          )
        : analysis.discoveryAngle.worldviewExpansion,
    };
  }

  const grounded = stripUngroundedQuoteSpans(analysis.claims, grounding);
  analysis.claims = validateClaimCitations(
    grounded.claims.map((c) => ({
      ...c,
      citations: filterGroundedCitations(c.citations, allowedUrls),
    })),
    allowedUrls,
  );
  analysis.evidenceIntegrity = buildEvidenceIntegrity({
    claims: analysis.claims,
    allowedUrls,
    sources: grounding,
    // Packet excerpts are still excerpt-tier — never claim "full" retention.
    coverageMode: "excerpt",
  });
  analysis.analysisPass = "single_pass_llm";
  const stages: AnalysisStageResult[] = ANALYSIS_STAGE_ORDER.map((name) =>
    stage(
      name,
      `Mapped from one ${meta.provider} JSON completion`,
      "ok",
      meta.latencyMs,
    ),
  );
  analysis.stages = stages;
  const narrativeGround = assessNarrativeGrounding(
    `${analysis.whatHappened} ${analysis.whyItMatters}`,
    grounding,
  );
  const fillerHit =
    detectGenericFiller(analysis.whyItMatters) ||
    detectGenericFiller(analysis.implications);

  analysis.warnings = [
    ...(analysis.warnings ?? []),
    `Provider ${meta.provider}:${meta.model}; prompt ${ANALYZE_PROMPT_VERSION}; single-pass checklist (not multi-call stages).`,
    "Citation validity ≠ semantic truth — URLs prove grounding, not correctness.",
    ...(grounded.removedQuoteSpans
      ? [
          `SEMANTIC_GROUNDING: removed ${grounded.removedQuoteSpans} quoteSpan(s) not found in provided snippets (URL alone is not evidence).`,
        ]
      : []),
    ...(narrativeGround.thin
      ? [`NARRATIVE_GROUNDING: ${narrativeGround.detail}`]
      : []),
    ...(fillerHit
      ? [
          "QUALITY: Generic filler phrasing detected in why/implications — treat as low-insight until rewritten.",
        ]
      : []),
    ...(meta.cacheHit ? ["Served from persistent inference cache."] : []),
    ...(meta.repaired ? ["Bounded schema repair applied once after initial Zod failure."] : []),
  ];
  // Force unknown lean unless documented helper agrees — small models invent lean.
  analysis.sourceLeans = input.sources.map((s) => lookupSourceLean(s.publisher));

  const enriched = enrichAnalysisFromPacket(
    filterFabricatedHorizonForecasts(analysis),
    input.evidencePacket ?? null,
    { runVerification: Boolean(input.evidencePacket) },
  );
  const finalAnalysis = StoryAnalysisSchema.parse({
    ...enriched.analysis,
    layers:
      enriched.analysis.layers ??
      projectStoryLayers(enriched.analysis, {
        packet: input.evidencePacket ?? null,
      }),
    stages,
  });

  return {
    analysis: finalAnalysis,
    modelInfo: `${meta.provider}:${meta.model}`,
    stages,
  };
}

async function modelAnalyze(input: AnalyzeInput): Promise<AnalyzeResult | null> {
  const cfg = getLlmConfig();
  if (cfg.provider === "heuristic") return null;

  const grounding = analysisGroundingSources(input);
  const allowedUrls = grounding.map((s) => s.url);
  const pack = buildEvidencePack({
    sources: grounding,
    topics: input.topics,
    depthOverride: input.depth,
    experienceHints: input.experienceHints,
  });
  const depth = pack.recommendedDepth;
  const system = buildCompactAnalyzeSystem(depth);
  const user = buildCompactAnalyzeUser({
    clusterTitle: input.clusterTitle,
    topics: input.topics,
    sources: input.sources,
    allowedUrls,
    horizon: input.experienceHints?.horizon,
    discovery: input.experienceHints?.discovery,
    evidencePack: pack,
    evidencePacket: input.evidencePacket,
    depth,
  });

  const formatSchema =
    cfg.provider === "openai"
      ? STORY_ANALYSIS_OPENAI_FORMAT
      : (STORY_ANALYSIS_OLLAMA_FORMAT as unknown as Record<string, unknown>);
  // Adaptive predict budget — do not starve schema completion for speed.
  const numPredict =
    cfg.provider === "openai"
      ? Math.min(cfg.openaiMaxOutputTokens, predictBudgetForDepth(depth, 4096))
      : predictBudgetForDepth(depth, cfg.ollamaNumPredict);

  const researchCfg = getResearchConfig();
  const packetCacheKey = hashEvidencePacketForInferenceCache(
    input.evidencePacket,
    {
      workflowVersion: input.evidencePacket?.workflowVersion,
      providerId: researchCfg.providerId,
      searchEnabled: researchCfg.searchEnabled,
      searchLimitUsd: researchCfg.searchLimitUsd,
    },
  );

  const completion = await completeJson({
    system,
    user,
    operation: "analyze_story_single_pass",
    promptVersion: ANALYZE_PROMPT_VERSION,
    formatSchema,
    numPredict,
    schemaName: "signal_story_analysis",
    cacheParts: [
      input.clusterTitle,
      ...input.sources.map((s) => `${s.url}|${s.title}|${s.snippet}`),
      depth,
      pack.sufficiency,
      // Full synthesis-relevant packet hash (not selective slices).
      packetCacheKey,
    ],
    acceptCached: (content) => tryParseStoryAnalysis(content).ok,
  });

  if (!completion.content) {
    const klass = classifyLlmFailure(completion.error, completion.truncated);
    return failedAiResult(
      input,
      `[${klass}] ${completion.error ?? "empty model response"}`,
      `${completion.provider}:${completion.model}`,
    );
  }

  let parsed = tryParseStoryAnalysis(completion.content);
  let repaired = false;

  // Bounded schema repair: one corrective call only (no inventing facts).
  // Applies to Ollama and authorized OpenAI — never silently swaps providers.
  if (
    !parsed.ok &&
    !completion.cacheHit &&
    (cfg.provider === "ollama" || cfg.provider === "openai")
  ) {
    recordValidationFailure();
    if (completion.fingerprint) {
      invalidateCacheEntry(completion.fingerprint);
    }
    const repairUser = buildAnalysisRepairUser({
      previousJson: completion.content,
      zodError: parsed.error,
    });
    const repair = await completeJson({
      system,
      user: repairUser,
      operation: "analyze_story_schema_repair",
      promptVersion: `${ANALYZE_PROMPT_VERSION}:repair`,
      formatSchema,
      numPredict: Math.max(768, Math.min(numPredict, 1536)),
      schemaName: "signal_story_analysis_repair",
      cacheParts: [
        input.clusterTitle,
        "repair",
        parsed.error.slice(0, 200),
        ...input.sources.map((s) => s.url),
      ],
      acceptCached: (content) => tryParseStoryAnalysis(content).ok,
    });
    if (repair.content && !repair.truncated) {
      const repairedParsed = tryParseStoryAnalysis(repair.content);
      if (repairedParsed.ok) {
        parsed = repairedParsed;
        repaired = true;
        if (repair.fingerprint && repair.promptVersion) {
          commitValidatedCache({
            fingerprint: repair.fingerprint,
            content: repairedParsed.normalizedJson,
            provider: String(repair.provider),
            model: repair.model,
            promptVersion: repair.promptVersion,
          });
        }
        // Also commit under original fingerprint so retries hit valid cache.
        if (completion.fingerprint && completion.promptVersion) {
          commitValidatedCache({
            fingerprint: completion.fingerprint,
            content: repairedParsed.normalizedJson,
            provider: String(repair.provider),
            model: repair.model,
            promptVersion: completion.promptVersion,
          });
        }
        const finalized = finalizeLlmAnalysis(input, repairedParsed.analysis, {
          provider: String(repair.provider),
          model: repair.model,
          latencyMs: (completion.latencyMs ?? 0) + (repair.latencyMs ?? 0),
          repaired: true,
        });
        finalized.analysis.warnings = [
          ...finalized.analysis.warnings,
          `REASONING_DEPTH: ${depth}; sufficiency=${pack.sufficiency}.`,
          ...(pack.sufficiency === "thin"
            ? ["INSUFFICIENT_EVIDENCE: excerpt corpus thin — conservative read."]
            : []),
        ];
        return finalized;
      }
    }
  }

  if (!parsed.ok) {
    recordValidationFailure();
    if (completion.fingerprint) {
      invalidateCacheEntry(completion.fingerprint);
    }
    return failedAiResult(
      input,
      `JSON/Zod validation failed: ${parsed.error}`,
      `${completion.provider}:${completion.model}`,
    );
  }

  // Cache only successfully validated (normalized) responses.
  if (
    !completion.cacheHit &&
    completion.fingerprint &&
    completion.promptVersion
  ) {
    commitValidatedCache({
      fingerprint: completion.fingerprint,
      content: parsed.normalizedJson,
      provider: String(completion.provider),
      model: completion.model,
      promptVersion: completion.promptVersion,
    });
  }

  const finalized = finalizeLlmAnalysis(input, parsed.analysis, {
    provider: String(completion.provider),
    model: completion.model,
    latencyMs: completion.latencyMs,
    cacheHit: completion.cacheHit,
    repaired,
  });
  finalized.analysis.warnings = [
    ...finalized.analysis.warnings,
    `REASONING_DEPTH: ${depth}; sufficiency=${pack.sufficiency}; num_predict=${numPredict}.`,
    ...(pack.sufficiency === "thin"
      ? ["INSUFFICIENT_EVIDENCE: excerpt corpus thin — conservative read."]
      : []),
    ...(completion.evalCount != null
      ? [`DIAG: eval_count=${completion.evalCount}; done_reason=${completion.doneReason ?? "n/a"}`]
      : []),
  ];
  return finalized;
}

/**
 * Single-pass analysis with retrospective checklist.
 * Ollama/OpenAI when configured — does NOT silently fall back to heuristic.
 */
export async function analyzeStory(input: AnalyzeInput): Promise<AnalyzeResult> {
  if (!input.sources.length) {
    throw new Error("analyzeStory requires at least one source");
  }
  const cfg = getLlmConfig();
  if (cfg.provider === "heuristic") {
    return heuristicAnalyze(input);
  }
  const llm = await modelAnalyze(input);
  if (llm) {
    const failed = llm.analysis.warnings.some((w) =>
      w.startsWith("AI_INFERENCE_FAILED"),
    );
    if (failed && cfg.allowHeuristicFallback) {
      const h = heuristicAnalyze(input);
      h.analysis.warnings = [
        ...h.analysis.warnings,
        "EXPLICIT_HEURISTIC_FALLBACK after AI failure (SIGNAL_ALLOW_HEURISTIC_FALLBACK=true).",
        ...(llm.analysis.warnings ?? []),
      ];
      return h;
    }
    return llm;
  }
  return heuristicAnalyze(input);
}

/** Alias — name retained; execution is single-pass + checklist. */
export const analyzeStoryStaged = analyzeStory;

export { heuristicAnalyze, getCostLedger };

function whyItMattersFor(title: string, topics: string[], snippet: string): string {
  const focal = focalPhraseFromTitle(title, 72);
  const t = `${title} ${snippet}`.toLowerCase();
  if (topics.includes("culture") || topics.includes("science")) {
    if (/manuscript|archive|museum|restoration|digitiz|notebook/.test(t) || topics.includes("culture")) {
      return `Around “${focal}”, cultural or knowledge infrastructure work expands what the public can learn or reuse — rarely lead-story material, still consequential.`;
    }
  }
  if (topics.includes("climate") || /\b(climate|emission|reef|heat waves?|carbon|pavement)\b/.test(t)) {
    return `Around “${focal}”, climate adaptation/mitigation choices compound over years; even local or procedural results change later options.`;
  }
  if (topics.includes("business") || /\b(rate|inflation|bank|market|trade)\b/.test(t)) {
    return `Around “${focal}”, the named policy/price signal can reshape borrowing costs, hiring, or household budgets — track the mechanism, not just the headline drama.`;
  }
  if (
    topics.includes("security") ||
    /\b(conflict|border|security council|military|war)\b/.test(t)
  ) {
    return `Around “${focal}”, escalation and civilian-impact risk make calm verification more useful than rumor velocity.`;
  }
  if (topics.includes("health") || /\b(hospital|vaccine|health|medical)\b/.test(t)) {
    return `Around “${focal}”, care access or public risk communication may shift; treat early biomedical claims cautiously until corroborated.`;
  }
  if (topics.includes("technology") || /\b(chip|ai|cyber|software|tech)\b/.test(t)) {
    return `Around “${focal}”, infrastructure shifts may precede visible consumer or security effects that snippets only hint at.`;
  }
  if (/manuscript|archive|museum|restoration|digitiz/.test(t)) {
    return `Around “${focal}”, cultural or knowledge infrastructure work expands what the public can learn or reuse — rarely lead-story material, still consequential.`;
  }
  const topicBit = topics.length ? topics.join(", ") : "current affairs";
  return `“${focal}” intersects ${topicBit} enough to deserve a short, sourced look without sensational framing.`;
}

function implicationsFor(
  title: string,
  topics: string[],
  snippet: string,
  short: boolean,
  sufficiency: "thin" | "adequate" = "adequate",
): string {
  const focal = focalPhraseFromTitle(title, 72);
  const t = `${title} ${snippet}`.toLowerCase();
  const topicHint = topics[0] ?? "the beat named in sources";

  let near =
    "Near-term: watch whether independent outlets repeat the same concrete claim with matching details.";
  if (/\b(rate|inflation|cpi|fed|central bank)\b/.test(t)) {
    near =
      "Near-term: watch the next official inflation/rate communication and whether guidance matches this hold/cut signal.";
  } else if (/\b(ceasefire|election|vote|bill|court|ruling)\b/.test(t)) {
    near =
      "Near-term: watch the next scheduled procedural step (vote, hearing, filing, or implementation date) named or implied in sources.";
  } else if (/\b(breach|cyber|hack|leak)\b/.test(t)) {
    near =
      "Near-term: watch for confirmed scope, attribution, and whether affected institutions issue incident updates.";
  } else if (/\b(climate|emission|storm|heat|flood)\b/.test(t)) {
    near =
      "Near-term: watch follow-on measurements, agency advisories, or funding/implementation moves tied to this report.";
  }

  if (sufficiency === "thin") {
    return `${near} Evidence is thin for “${focal}” — abstain from broader forecasts until fuller corroboration.`;
  }
  if (short) {
    return `${near} Do not extrapolate beyond excerpt evidence for “${focal}”.`;
  }
  return `${near} Medium-term: effects on ${topicHint} hinge on follow-through described in sources around “${focal}”, not on unverified extrapolation. Monitor: corroboration quality, named institutional next steps, and whether early interpretations hold.`;
}

function predictionLinesFrom(sources: AnalyzeSource[]): string[] {
  const lines: string[] = [];
  for (const s of sources) {
    if (/predict|forecast|expected to|will likely/i.test(s.snippet)) {
      const excerpt = cleanNarrativeProse(s.snippet, 140, [s.url]);
      lines.push(
        `${s.publisher} snippet contains predictive language — treat as prediction, not fact: “${excerpt}”`,
      );
    }
  }
  if (!lines.length) {
    lines.push("No explicit expert forecast located in provided snippets; none invented.");
  }
  return lines;
}

function discoveryAngleFor(
  title: string,
  snippet: string,
  topics: string[],
): {
  whyOverlooked: string;
  curiosityHook: string;
  positiveOrConstructive: boolean;
  worldviewExpansion: string;
} {
  const constructive = /restor|digitiz|recover|community|pilot|online for public|reflective/i.test(
    `${title} ${snippet}`,
  );
  const hookDetail = cleanNarrativeProse(snippet || title, 160, []);
  return {
    whyOverlooked: `“${focalPhraseFromTitle(title, 100)}” sits outside breaking-news tempo${topics.length ? ` (${topics.join(", ")})` : ""}, so aggregators under-weight it relative to conflict and markets.`,
    curiosityHook: constructive
      ? `Constructive detail worth noticing: ${hookDetail}`
      : `An under-covered angle: ${hookDetail}`,
    positiveOrConstructive: constructive,
    worldviewExpansion: constructive
      ? "Shows constructive capacity outside the usual conflict/markets frame."
      : "Offers an unfamiliar angle that counters a narrow news diet.",
  };
}
