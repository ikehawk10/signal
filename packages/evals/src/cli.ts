import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadRootEnv } from "@signal/llm";
import { runCase, summarizeResults, type EvalCase, type CaseResult } from "./scorers.js";

async function loadCases(file: string): Promise<EvalCase[]> {
  const raw = fs.readFileSync(file, "utf8");
  return JSON.parse(raw) as EvalCase[];
}

async function runSuite(name: string, cases: EvalCase[]) {
  const results: CaseResult[] = [];
  for (const evalCase of cases) {
    results.push(await runCase(evalCase));
  }
  return { name, ...summarizeResults(results) };
}

async function main() {
  loadRootEnv();
  const here = path.dirname(fileURLToPath(import.meta.url));
  const golden = await loadCases(path.join(here, "../cases/golden.json"));
  const hard = await loadCases(path.join(here, "../cases/hard.json"));
  const phase3 = await loadCases(path.join(here, "../cases/phase3.json"));
  const horizon = await loadCases(path.join(here, "../cases/horizon.json"));

  // Deterministic fixture/heuristic suite always runs under heuristic provider.
  const prevProvider = process.env.SIGNAL_LLM_PROVIDER;
  process.env.SIGNAL_LLM_PROVIDER = "heuristic";
  const fixtureSuites = [
    await runSuite("golden-fixture", golden),
    await runSuite("hard-adversarial", hard),
    await runSuite("phase3-quality", phase3),
    await runSuite("horizon-intelligence", horizon),
  ];
  if (prevProvider === undefined) delete process.env.SIGNAL_LLM_PROVIDER;
  else process.env.SIGNAL_LLM_PROVIDER = prevProvider;

  let liveSuite: Awaited<ReturnType<typeof runSuite>> | null = null;
  if (process.env.OPENAI_API_KEY && process.env.SIGNAL_EVAL_LIVE === "true") {
    process.env.SIGNAL_LLM_PROVIDER = "openai";
    liveSuite = await runSuite("live-openai", [...golden, ...hard, ...phase3, ...horizon]);
  }

  let ollamaSuite: Awaited<ReturnType<typeof runSuite>> | null = null;
  if (process.env.SIGNAL_EVAL_OLLAMA === "true") {
    process.env.SIGNAL_LLM_PROVIDER = "ollama";
    ollamaSuite = await runSuite("live-ollama", [...golden, ...hard, ...phase3, ...horizon]);
  }

  const reportDir = path.resolve(here, "../../../docs");
  fs.mkdirSync(reportDir, { recursive: true });
  const reportPath = path.join(reportDir, "EVAL_RESULTS.md");

  const allResults = fixtureSuites.flatMap((s) => s.results);
  const overallPassed = allResults.filter((r) => r.pass).length;
  const overallTotal = allResults.length;

  const lines = [
    "# Evaluation results — Phase 3",
    "",
    `Generated: ${new Date().toISOString()}`,
    "",
    `## Overall (fixture / heuristic — deterministic)`,
    "",
    `Pass rate: **${overallPassed}/${overallTotal}** (${overallTotal ? ((overallPassed / overallTotal) * 100).toFixed(0) : 0}%)`,
    "",
    `| Suite | Passed | Total | Pass rate |`,
    `| --- | --- | --- | --- |`,
    ...fixtureSuites.map(
      (s) =>
        `| ${s.name} | ${s.passed} | ${s.total} | ${(s.passRate * 100).toFixed(0)}% |`,
    ),
    liveSuite
      ? `| ${liveSuite.name} | ${liveSuite.passed} | ${liveSuite.total} | ${(liveSuite.passRate * 100).toFixed(0)}% |`
      : `| live-openai | — | — | skipped (OPENAI_API_KEY + SIGNAL_EVAL_LIVE=true) |`,
    ollamaSuite
      ? `| ${ollamaSuite.name} | ${ollamaSuite.passed} | ${ollamaSuite.total} | ${(ollamaSuite.passRate * 100).toFixed(0)}% |`
      : `| live-ollama | — | — | skipped (SIGNAL_EVAL_OLLAMA=true + local Ollama) |`,
    "",
    "## Case detail (deterministic)",
    "",
    "| Suite | Case | Pass | Mode | Failed checks |",
    "| --- | --- | --- | --- | --- |",
    ...fixtureSuites.flatMap((s) =>
      s.results.map((r) => {
        const failed =
          r.checks.filter((c) => !c.pass).map((c) => c.name).join(", ") || "—";
        return `| ${s.name} | ${r.id} | ${r.pass ? "yes" : "no"} | ${r.analysisMode} | ${failed} |`;
      }),
    ),
    "",
    "## Methodology",
    "",
    "- **Fixture suite:** always runs in CI with heuristic analyzer (no paid/local model calls).",
    "- **Hard/adversarial set:** syndicate vs corroboration, contradictions, injection, unknown lean, forecast separation, discovery.",
    "- **Phase 3 quality set:** grounding/trust notes, horizon distinctness, depth/non-truncation, epistemic injection, discovery.",
    "- **Horizon set:** trend vs isolated event, attribution honesty, Briefing redundancy exclusions.",
    "- **Live OpenAI suite:** optional; never fabricated.",
    "- **Live Ollama suite:** optional founder-side (`pnpm eval:ollama`); agents must not claim founder MacBook access or invent pass rates.",
    "- Deterministic, mocked-provider, and real-model results are kept separate.",
    "",
    "## Thresholds",
    "",
    "- CI gate: fixture + hard + phase3 + horizon suites must be 100% pass under heuristic path.",
    "- Live Ollama/OpenAI: informational until founder calibrates with human rubric (docs/PHASE_2_1.md / docs/PHASE_3.md).",
    "",
  ];
  fs.writeFileSync(reportPath, lines.join("\n"));

  console.log(
    JSON.stringify(
      {
        overall: { passed: overallPassed, total: overallTotal },
        suites: fixtureSuites.map((s) => ({
          name: s.name,
          passed: s.passed,
          total: s.total,
          passRate: s.passRate,
        })),
        liveOpenAi: liveSuite
          ? {
              passed: liveSuite.passed,
              total: liveSuite.total,
              passRate: liveSuite.passRate,
            }
          : "skipped",
        liveOllama: ollamaSuite
          ? {
              passed: ollamaSuite.passed,
              total: ollamaSuite.total,
              passRate: ollamaSuite.passRate,
            }
          : "skipped",
      },
      null,
      2,
    ),
  );
  console.log(`Wrote ${reportPath}`);
  if (overallPassed < overallTotal) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
