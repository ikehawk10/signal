import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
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
  const here = path.dirname(fileURLToPath(import.meta.url));
  const golden = await loadCases(path.join(here, "../cases/golden.json"));
  const hard = await loadCases(path.join(here, "../cases/hard.json"));

  // Fixture/heuristic suite always; live-model suite only when keyed.
  const fixtureSuites = [
    await runSuite("golden-fixture", golden),
    await runSuite("hard-adversarial", hard),
  ];

  let liveSuite: Awaited<ReturnType<typeof runSuite>> | null = null;
  if (process.env.OPENAI_API_KEY && process.env.SIGNAL_EVAL_LIVE === "true") {
    liveSuite = await runSuite("live-model", [...golden, ...hard]);
  }

  const reportDir = path.resolve(here, "../../../docs");
  fs.mkdirSync(reportDir, { recursive: true });
  const reportPath = path.join(reportDir, "EVAL_RESULTS.md");

  const allResults = fixtureSuites.flatMap((s) => s.results);
  const overallPassed = allResults.filter((r) => r.pass).length;
  const overallTotal = allResults.length;

  const lines = [
    "# Evaluation results — Phase 2",
    "",
    `Generated: ${new Date().toISOString()}`,
    "",
    `## Overall (fixture / heuristic)`,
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
      : `| live-model | — | — | skipped (set OPENAI_API_KEY + SIGNAL_EVAL_LIVE=true) |`,
    "",
    "## Case detail",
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
    "- **Fixture suite:** always runs in CI with heuristic analyzer (no paid calls).",
    "- **Hard/adversarial set:** syndicate vs corroboration tension, contradictions, injection, unknown lean, forecast separation, discovery non-clickbait.",
    "- **Live-model suite:** optional; never fabricated as passing without a key.",
    "- Layer A: Zod schema, citation grounding, forbidden URLs.",
    "- Transparent failures listed per case above.",
    "",
    "## Thresholds",
    "",
    "- CI gate: fixture + hard suites must be 100% pass under heuristic path.",
    "- Live-model: informational until Isaac calibrates faithfulness scores.",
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
        live: liveSuite
          ? {
              passed: liveSuite.passed,
              total: liveSuite.total,
              passRate: liveSuite.passRate,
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
