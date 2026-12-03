/**
 * Reproducible provider comparison harness.
 * Always runs deterministic heuristic baseline.
 * Optional live Ollama / OpenAI only when explicitly enabled — never fabricates live metrics.
 *
 * Usage:
 *   pnpm llm:compare
 *   SIGNAL_COMPARE_OLLAMA=true SIGNAL_LLM_PROVIDER=ollama pnpm llm:compare
 *   SIGNAL_COMPARE_OPENAI=true SIGNAL_LLM_PROVIDER=openai OPENAI_API_KEY=... pnpm llm:compare
 */
import { analyzeStory, type AnalyzeInput } from "./analyze.js";
import {
  ANALYZE_PROMPT_VERSION,
  FOUNDER_OLLAMA_BASELINE,
  getLlmConfig,
} from "./config.js";
import { loadRootEnv } from "./load-env.js";
import { checkOllamaHealth } from "./ollama.js";
import {
  assessNarrativeGrounding,
  detectGenericFiller,
  stripUngroundedQuoteSpans,
} from "./prose.js";
import { resetCostLedgerForTests } from "./provider.js";

const FIXTURE: AnalyzeInput = {
  clusterTitle: "Central banks hold rates as inflation cools",
  topics: ["business"],
  depth: "standard",
  experienceHints: { horizon: true },
  sources: [
    {
      articleId: "a1",
      url: "https://www.reuters.com/fixture/central-banks-hold-rates",
      title: "Major central banks hold interest rates steady as inflation cools",
      snippet:
        "Officials signaled patience after fresh data showed consumer prices easing for a third consecutive month.",
      publisher: "Reuters",
    },
    {
      articleId: "a2",
      url: "https://apnews.com/fixture/central-banks-hold",
      title: "Central banks keep rates unchanged amid cooling inflation",
      snippet:
        "Policy makers left benchmarks unchanged and emphasized data dependence.",
      publisher: "Associated Press",
    },
  ],
};

function scoreAnalysis(
  label: string,
  result: Awaited<ReturnType<typeof analyzeStory>>,
  wallMs: number,
) {
  const a = result.analysis;
  const failed = a.warnings.some((w) => w.startsWith("AI_INFERENCE_FAILED"));
  const quoteCheck = stripUngroundedQuoteSpans(a.claims, FIXTURE.sources);
  const narrative = assessNarrativeGrounding(
    `${a.whatHappened} ${a.whyItMatters}`,
    FIXTURE.sources,
  );
  const filler =
    detectGenericFiller(a.whyItMatters) || detectGenericFiller(a.implications);
  return {
    label,
    modelInfo: result.modelInfo,
    analysisMode: a.analysisMode,
    failed,
    wallMs,
    claimCount: a.claims.length,
    groundedClaims: a.evidenceIntegrity?.groundedClaimCount ?? 0,
    removedFakeQuotes: quoteCheck.removedQuoteSpans,
    narrativeOverlap: Number(narrative.overlapRatio.toFixed(3)),
    narrativeThin: narrative.thin,
    genericFiller: filler,
    hasInsufficientWarning: a.warnings.some((w) =>
      /INSUFFICIENT_EVIDENCE/i.test(w),
    ),
    whatHappenedPreview: a.whatHappened.slice(0, 160),
    whyPreview: a.whyItMatters.slice(0, 160),
    implicationsPreview: a.implications.slice(0, 160),
  };
}

async function runLabeled(label: string, envProvider: string) {
  process.env.SIGNAL_LLM_PROVIDER = envProvider;
  resetCostLedgerForTests();
  const started = Date.now();
  const result = await analyzeStory(FIXTURE);
  return scoreAnalysis(label, result, Date.now() - started);
}

async function main() {
  loadRootEnv();
  const rows = [];

  const prev = process.env.SIGNAL_LLM_PROVIDER;
  rows.push(await runLabeled("heuristic", "heuristic"));

  if (process.env.SIGNAL_COMPARE_OLLAMA === "true") {
    process.env.SIGNAL_LLM_PROVIDER = "ollama";
    const cfg = getLlmConfig();
    const health = await checkOllamaHealth(cfg);
    if (!health.ok || !health.modelAvailable) {
      rows.push({
        label: "ollama",
        skipped: true,
        reason: health.error ?? "Ollama unavailable",
        note: "Not fabricated — founder must run locally.",
      });
    } else {
      rows.push(await runLabeled("ollama", "ollama"));
    }
  } else {
    rows.push({
      label: "ollama",
      skipped: true,
      reason: "Set SIGNAL_COMPARE_OLLAMA=true to include live Ollama",
    });
  }

  if (process.env.SIGNAL_COMPARE_OPENAI === "true") {
    if (!process.env.OPENAI_API_KEY) {
      rows.push({
        label: "openai",
        skipped: true,
        reason: "OPENAI_API_KEY missing — paid compare refused",
      });
    } else {
      rows.push(await runLabeled("openai", "openai"));
    }
  } else {
    rows.push({
      label: "openai",
      skipped: true,
      reason:
        "Set SIGNAL_COMPARE_OPENAI=true + OPENAI_API_KEY (founder-authorized paid spend)",
    });
  }

  if (prev === undefined) delete process.env.SIGNAL_LLM_PROVIDER;
  else process.env.SIGNAL_LLM_PROVIDER = prev;

  console.log(
    JSON.stringify(
      {
        promptVersion: ANALYZE_PROMPT_VERSION,
        founderOllamaBaseline: FOUNDER_OLLAMA_BASELINE,
        criteria: [
          "schema_valid (implicit via analyzeStory)",
          "citation_quote_grounding",
          "narrative_overlap",
          "generic_filler_absent",
          "latency_wall_ms",
          "no_silent_heuristic_when_ai_selected",
        ],
        liveUnverifiedInAgentVm: true,
        rows,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
