import {
  ANALYSIS_STAGE_ORDER,
  StoryAnalysisSchema,
  type AnalysisStageResult,
  type StoryAnalysis,
  buildEvidenceIntegrity,
  filterGroundedCitations,
  heuristicFraming,
  lookupSourceLean,
  sanitizeUntrustedText,
  wrapUntrustedContext,
  validateClaimCitations,
} from "@signal/domain";
import { ANALYZE_PROMPT_VERSION, getLlmConfig } from "./config.js";
import {
  buildCompactAnalyzeSystem,
  buildCompactAnalyzeUser,
} from "./prompts.js";
import {
  completeJson,
  getCostLedger,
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
  depth?: "short" | "standard";
  experienceHints?: {
    horizon?: boolean;
    discovery?: boolean;
  };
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

  const what = sanitizeUntrustedText(
    `${primary.title}. ${primary.snippet}`.trim(),
    500,
    allowedUrls,
  );
  const claims = validateClaimCitations(
    [
      {
        id: "c1",
        text: primary.title,
        label: "fact" as const,
        citations: [
          {
            articleId: primary.articleId,
            url: primary.url,
            publisher: primary.publisher,
            quoteSpan: sanitizeUntrustedText(primary.snippet, 180, allowedUrls),
            title: primary.title,
          },
        ],
        contradictedBy: [] as string[],
      },
      {
        id: "c2",
        text: "Broader implications remain contingent on follow-on reporting and official confirmation.",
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

  const topicHint = input.topics[0] ?? "public affairs";
  const short = input.depth === "short";
  const whyItMatters = whyItMattersFor(primary.title, input.topics, primary.snippet);
  const implications = short
    ? `Watch corroboration of the core claim; avoid extrapolating beyond snippets.`
    : `Near-term: watch corroboration of “${primary.title.slice(0, 80)}”. Medium-term: effects on ${topicHint} depend on follow-through described in sources, not on unverified extrapolation.`;

  const events = input.sources.map(
    (s) => `${s.publisher}: ${sanitizeUntrustedText(s.title, 160, allowedUrls)}`,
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

  const analysis = StoryAnalysisSchema.parse({
    whatHappened: short ? what.slice(0, 280) : what,
    whyItMatters: short ? whyItMatters.split(".")[0] + "." : whyItMatters,
    implications,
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
    analysisMode: "heuristic",
    warnings: [
      "DEGRADED: Generated without a live LLM API key — single-pass heuristic checklist over titles/snippets only. Not a multi-stage LLM pipeline. Not live-validated LLM quality.",
    ],
  });

  stages[stages.length - 1] = {
    ...stages[stages.length - 1]!,
    latencyMs: Date.now() - started,
  };

  return { analysis, modelInfo: "heuristic-v2-single-pass", stages };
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
 * Framing/arrays get safe empty defaults; missing core narrative fields still fail Zod.
 */
export function coerceLlmAnalysisJson(raw: unknown): unknown {
  if (!raw || typeof raw !== "object") return raw;
  const o = { ...(raw as Record<string, unknown>) };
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
    f.emotionalLanguage = f.emotionalLanguage ?? [];
    f.selectiveEmphasis = f.selectiveEmphasis ?? [];
    f.coverageDifferences = f.coverageDifferences ?? [];
    f.summary = f.summary ?? "";
    f.confidence = f.confidence ?? "unknown";
    f.evidence = f.evidence ?? [];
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
    claim.text = String(claim.text ?? "").trim() || "Empty claim text.";
    claim.label = claim.label ?? "unknown";
    claim.citations = Array.isArray(claim.citations) ? claim.citations : [];
    claim.contradictedBy = Array.isArray(claim.contradictedBy)
      ? claim.contradictedBy
      : [];
    return claim;
  });
  o.sourceLeans = Array.isArray(o.sourceLeans) ? o.sourceLeans : [];
  o.events = Array.isArray(o.events) ? o.events : [];
  o.comparisonNotes = Array.isArray(o.comparisonNotes) ? o.comparisonNotes : [];
  o.warnings = Array.isArray(o.warnings) ? o.warnings : [];
  o.analysisMode = "llm";
  return o;
}

async function modelAnalyze(input: AnalyzeInput): Promise<AnalyzeResult | null> {
  const cfg = getLlmConfig();
  if (cfg.provider === "heuristic") return null;

  const allowedUrls = input.sources.map((s) => s.url);
  // Keep untrusted wrapping for injection resistance while using compact JSON payload.
  const wrapped = input.sources
    .slice(0, 4)
    .map((s, i) =>
      wrapUntrustedContext(
        `s${i}`,
        JSON.stringify({
          articleId: s.articleId,
          url: s.url,
          publisher: s.publisher,
          title: s.title.slice(0, 160),
          snippet: s.snippet.slice(0, 280),
        }),
        allowedUrls,
      ),
    )
    .join("\n");

  const system = buildCompactAnalyzeSystem(input.depth ?? "standard");
  const user =
    buildCompactAnalyzeUser({
      clusterTitle: input.clusterTitle,
      topics: input.topics,
      sources: input.sources,
      allowedUrls,
      horizon: input.experienceHints?.horizon,
      discovery: input.experienceHints?.discovery,
    }) + `\n\nWrapped sources:\n${wrapped}`;

  const completion = await completeJson({
    system,
    user,
    operation: "analyze_story_single_pass",
    promptVersion: ANALYZE_PROMPT_VERSION,
    cacheParts: [
      input.clusterTitle,
      ...input.sources.map((s) => `${s.url}|${s.title}|${s.snippet}`),
      input.depth ?? "standard",
    ],
  });

  if (!completion.content) {
    return failedAiResult(
      input,
      completion.error ?? "empty model response",
      `${completion.provider}:${completion.model}`,
    );
  }

  try {
    const parsed = JSON.parse(completion.content) as unknown;
    const withMode = coerceLlmAnalysisJson(parsed);
    const analysis = StoryAnalysisSchema.parse(withMode);
    analysis.claims = validateClaimCitations(
      analysis.claims.map((c) => ({
        ...c,
        citations: filterGroundedCitations(c.citations, allowedUrls),
      })),
      allowedUrls,
    );
    analysis.evidenceIntegrity = buildEvidenceIntegrity({
      claims: analysis.claims,
      allowedUrls,
      sources: input.sources,
      coverageMode: "excerpt",
    });
    analysis.analysisPass = "single_pass_llm";
    const stages: AnalysisStageResult[] = ANALYSIS_STAGE_ORDER.map((name) =>
      stage(
        name,
        `Mapped from one ${completion.provider} JSON completion`,
        "ok",
        completion.latencyMs,
      ),
    );
    analysis.stages = stages;
    analysis.warnings = [
      ...(analysis.warnings ?? []),
      `Provider ${completion.provider}:${completion.model}; prompt ${ANALYZE_PROMPT_VERSION}; single-pass checklist (not multi-call stages).`,
      "Citation validity ≠ semantic truth — URLs prove grounding, not correctness.",
      ...(completion.cacheHit ? ["Served from persistent inference cache."] : []),
    ];
    // Force unknown lean unless documented helper agrees — small models invent lean.
    analysis.sourceLeans = input.sources.map((s) => lookupSourceLean(s.publisher));
    return {
      analysis,
      modelInfo: `${completion.provider}:${completion.model}`,
      stages,
    };
  } catch (err) {
    recordValidationFailure();
    return failedAiResult(
      input,
      `JSON/Zod validation failed: ${err instanceof Error ? err.message : String(err)}`,
      `${completion.provider}:${completion.model}`,
    );
  }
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
  const t = `${title} ${snippet}`.toLowerCase();
  if (topics.includes("culture") || topics.includes("science")) {
    if (/manuscript|archive|museum|restoration|digitiz|notebook/.test(t) || topics.includes("culture")) {
      return `Quiet cultural and knowledge infrastructure work rarely leads feeds, yet expands what the public can learn and reuse.`;
    }
  }
  if (topics.includes("climate") || /\b(climate|emission|reef|heat waves?|carbon|pavement)\b/.test(t)) {
    return `Climate adaptation and mitigation choices compound over years; procedural or local results still change what is possible later.`;
  }
  if (topics.includes("business") || /\b(rate|inflation|bank|market|trade)\b/.test(t)) {
    return `Policy and price signals here can reshape borrowing costs, hiring, and household budgets — worth tracking even without dramatic headlines.`;
  }
  if (
    topics.includes("security") ||
    /\b(conflict|border|security council|military|war)\b/.test(t)
  ) {
    return `Escalation risk and civilian impact make this globally consequential; calm verification beats rumor velocity.`;
  }
  if (topics.includes("health") || /\b(hospital|vaccine|health|medical)\b/.test(t)) {
    return `Health-system and biomedical updates can affect care access and public risk communication; treat early claims cautiously.`;
  }
  if (topics.includes("technology") || /\b(chip|ai|cyber|software|tech)\b/.test(t)) {
    return `Infrastructure and capability shifts in technology often precede visible consumer or security effects.`;
  }
  if (/manuscript|archive|museum|restoration|digitiz/.test(t)) {
    return `Quiet cultural and knowledge infrastructure work rarely leads feeds, yet expands what the public can learn and reuse.`;
  }
  return `This item intersects ${topics.join(", ") || "current affairs"} enough to deserve a short, sourced look without sensational framing.`;
}

function predictionLinesFrom(sources: AnalyzeSource[]): string[] {
  const lines: string[] = [];
  for (const s of sources) {
    if (/predict|forecast|expected to|will likely/i.test(s.snippet)) {
      lines.push(
        `${s.publisher} snippet contains predictive language — treat as prediction, not fact: “${s.snippet.slice(0, 140)}”`,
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
  return {
    whyOverlooked: `“${title}” sits outside breaking-news tempo${topics.length ? ` (${topics.join(", ")})` : ""}, so aggregators under-weight it relative to conflict and markets.`,
    curiosityHook: constructive
      ? `Constructive detail worth noticing: ${snippet.slice(0, 160) || title}`
      : `An under-covered angle: ${snippet.slice(0, 160) || title}`,
    positiveOrConstructive: constructive,
    worldviewExpansion: constructive
      ? "Shows constructive capacity outside the usual conflict/markets frame."
      : "Offers an unfamiliar angle that counters a narrow news diet.",
  };
}
