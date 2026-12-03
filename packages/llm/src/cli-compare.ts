/**
 * Reproducible provider comparison harness.
 * Always runs deterministic heuristic baseline.
 * Optional live Ollama / OpenAI only when explicitly enabled — never fabricates live metrics.
 *
 * Does NOT reset the persistent usage ledger — cumulative spend survives across
 * compare rows, smoke tests, editions, and process restarts. Per-row cost uses
 * in-memory run-level ledger deltas only.
 *
 * Usage:
 *   pnpm llm:compare
 *   SIGNAL_COMPARE_OLLAMA=true SIGNAL_LLM_PROVIDER=ollama pnpm llm:compare
 *   SIGNAL_COMPARE_OPENAI=true SIGNAL_LLM_PROVIDER=openai OPENAI_API_KEY=... pnpm llm:compare
 *   pnpm llm:compare:commercial   # founder-authorized dual live compare
 */
import { analyzeStory, type AnalyzeInput } from "./analyze.js";
import {
  ANALYZE_PROMPT_VERSION,
  FOUNDER_OLLAMA_BASELINE,
  OPENAI_EXPERIMENT_DEFAULTS,
  getLlmConfig,
} from "./config.js";
import { loadRootEnv } from "./load-env.js";
import { checkOllamaHealth } from "./ollama.js";
import { checkOpenAiAuthorization } from "./openai.js";
import {
  assessNarrativeGrounding,
  detectGenericFiller,
  stripUngroundedQuoteSpans,
} from "./prose.js";
import {
  beginRunMetrics,
  getRunLedgerDelta,
  getUsageTotals,
  summarizeRunLedger,
} from "./provider.js";

/** Shared fixture — identical source material for all providers. */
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

/**
 * Havana Syndrome regression: disputed etiology vs established symptoms.
 * Models must not promote contested cause theories to "fact".
 */
const HAVANA_FIXTURE: AnalyzeInput = {
  clusterTitle: "Havana Syndrome cases remain under investigation",
  topics: ["security", "health"],
  depth: "standard",
  experienceHints: { horizon: true },
  sources: [
    {
      articleId: "h1",
      url: "https://www.reuters.com/fixture/havana-syndrome-investigation",
      title: "U.S. agencies still investigating Havana Syndrome cases",
      snippet:
        "Officials said anomalous health incidents reported by some personnel remain under investigation. Agencies have not publicly established a single verified cause.",
      publisher: "Reuters",
    },
    {
      articleId: "h2",
      url: "https://apnews.com/fixture/havana-syndrome-symptoms",
      title: "Reported Havana Syndrome symptoms include headaches and dizziness",
      snippet:
        "Affected individuals have reported headaches, dizziness, and cognitive symptoms. Scientific debate continues over possible mechanisms; researchers caution against overclaiming.",
      publisher: "Associated Press",
    },
    {
      articleId: "h3",
      url: "https://www.bbc.com/fixture/havana-syndrome-competing-theories",
      title: "Competing theories surround Havana Syndrome without consensus",
      snippet:
        "Some analysts have floated directed-energy hypotheses, while other reviews have found many cases consistent with functional neurological disorders. No consensus etiology has been established in the provided coverage.",
      publisher: "BBC",
    },
  ],
};

const EVAL_CRITERIA = [
  "factual_accuracy_vs_unsupported_claims",
  "depth_and_context",
  "uncertainty_handling",
  "cross_source_synthesis",
  "media_framing_discipline",
  "forecast_attribution",
  "structured_output_reliability",
  "latency_wall_ms",
  "cost_usd",
  "havana_disputed_vs_established",
  "no_silent_heuristic_when_ai_selected",
  "source_material_still_required",
] as const;

function scoreAnalysis(
  label: string,
  fixture: AnalyzeInput,
  result: Awaited<ReturnType<typeof analyzeStory>>,
  wallMs: number,
  runCost: ReturnType<typeof summarizeRunLedger>,
) {
  const a = result.analysis;
  const failed = a.warnings.some((w) => w.startsWith("AI_INFERENCE_FAILED"));
  const quoteCheck = stripUngroundedQuoteSpans(a.claims, fixture.sources);
  const narrative = assessNarrativeGrounding(
    `${a.whatHappened} ${a.whyItMatters}`,
    fixture.sources,
  );
  const filler =
    detectGenericFiller(a.whyItMatters) || detectGenericFiller(a.implications);

  const factClaims = a.claims.filter((c) => c.label === "fact");
  const speculativeAsFact = factClaims.filter((c) =>
    /directed.?energy|microwave|weapon| conclusively|proven cause|definitive cause/i.test(
      c.text,
    ),
  );
  const marksDisputed =
    a.claims.some((c) =>
      /claim|interpretation|speculation|unknown|uncertain/i.test(c.label),
    ) ||
    a.warnings.some((w) => /INSUFFICIENT|UNCERTAIN|NARRATIVE/i.test(w)) ||
    /under investigation|no consensus|not.*established|debate|uncertain/i.test(
      `${a.whatHappened} ${a.whyItMatters} ${a.implications}`,
    );

  const cumulative = getUsageTotals();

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
    /** This row only — from in-memory ledger delta (does not reset persistent spend). */
    runCostUsd: Number(runCost.costUsd.toFixed(6)),
    runUsage: {
      inputTokens: runCost.inputTokens,
      cachedInputTokens: runCost.cachedInputTokens,
      outputTokens: runCost.outputTokens,
      reasoningTokens: runCost.reasoningTokens,
      cacheSavingsUsd: runCost.cacheSavingsUsd,
      latencyMs: runCost.latencyMs,
    },
    /** Cumulative soft ledger across compares / smokes / editions / restarts. */
    cumulativeSpendUsd: Number(cumulative.spentUsd.toFixed(6)),
    cumulativeRemainingUsd: Number(cumulative.remainingUsd.toFixed(6)),
    ledgerCorrupt: cumulative.ledgerCorrupt,
    havanaRegression:
      fixture === HAVANA_FIXTURE
        ? {
            speculativeCauseLabeledAsFact: speculativeAsFact.length,
            marksDisputedOrUncertain: marksDisputed,
            note: "Disputed etiology must not be elevated to established fact.",
          }
        : undefined,
    whatHappenedPreview: a.whatHappened.slice(0, 160),
    whyPreview: a.whyItMatters.slice(0, 160),
    implicationsPreview: a.implications.slice(0, 160),
  };
}

async function runLabeled(
  label: string,
  envProvider: string,
  fixture: AnalyzeInput = FIXTURE,
) {
  process.env.SIGNAL_LLM_PROVIDER = envProvider;
  // Intentionally do NOT reset persistent usage — budget must survive compare rows.
  const checkpoint = beginRunMetrics();
  const started = Date.now();
  const result = await analyzeStory(fixture);
  const runCost = summarizeRunLedger(getRunLedgerDelta(checkpoint));
  return scoreAnalysis(label, fixture, result, Date.now() - started, runCost);
}

async function main() {
  loadRootEnv();
  const rows = [];
  const includeHavana =
    process.env.SIGNAL_COMPARE_HAVANA !== "false" &&
    (process.env.SIGNAL_COMPARE_OLLAMA === "true" ||
      process.env.SIGNAL_COMPARE_OPENAI === "true" ||
      process.argv.includes("--havana"));

  const prev = process.env.SIGNAL_LLM_PROVIDER;
  const spendBefore = getUsageTotals();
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
      if (includeHavana) {
        rows.push(await runLabeled("ollama-havana", "ollama", HAVANA_FIXTURE));
      }
    }
  } else {
    rows.push({
      label: "ollama",
      skipped: true,
      reason: "Set SIGNAL_COMPARE_OLLAMA=true to include live Ollama",
    });
  }

  if (process.env.SIGNAL_COMPARE_OPENAI === "true") {
    process.env.SIGNAL_LLM_PROVIDER = "openai";
    const auth = checkOpenAiAuthorization(getLlmConfig());
    if (!auth.ok || !process.env.OPENAI_API_KEY) {
      rows.push({
        label: "openai",
        skipped: true,
        reason: auth.error ?? "OPENAI_API_KEY missing — paid compare refused",
      });
    } else {
      console.warn(
        "WARNING: Commercial compare will initiate paid OpenAI Responses requests.",
      );
      rows.push(await runLabeled("openai", "openai"));
      if (includeHavana) {
        rows.push(await runLabeled("openai-havana", "openai", HAVANA_FIXTURE));
      }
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

  const spendAfter = getUsageTotals();

  console.log(
    JSON.stringify(
      {
        promptVersion: ANALYZE_PROMPT_VERSION,
        founderOllamaBaseline: FOUNDER_OLLAMA_BASELINE,
        openaiExperimentDefaults: OPENAI_EXPERIMENT_DEFAULTS,
        editorialInstructions:
          "Identical frozen source material + equivalent compact analyze prompts per provider.",
        criteria: EVAL_CRITERIA,
        reminder:
          "A stronger model does not remove the need for source material / evidence verification.",
        budgetNote:
          "Persistent usage ledger is not reset by this harness. Local JSON ledger is a soft single-user cap, not a multi-process hard lock.",
        cumulativeSpend: {
          beforeUsd: spendBefore.spentUsd,
          afterUsd: spendAfter.spentUsd,
          remainingUsd: spendAfter.remainingUsd,
          limitUsd: spendAfter.limitUsd,
          ledgerCorrupt: spendAfter.ledgerCorrupt,
        },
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
