import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runCase, summarizeResults, type EvalCase } from "./scorers.js";

async function main() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const casesPath = path.join(here, "../cases/golden.json");
  const cases = JSON.parse(fs.readFileSync(casesPath, "utf8")) as EvalCase[];

  const results = [];
  for (const evalCase of cases) {
    results.push(await runCase(evalCase));
  }
  const summary = summarizeResults(results);

  const reportDir = path.resolve(here, "../../../docs");
  fs.mkdirSync(reportDir, { recursive: true });
  const reportPath = path.join(reportDir, "EVAL_RESULTS.md");
  const lines = [
    "# Evaluation results",
    "",
    `Generated: ${new Date().toISOString()}`,
    "",
    `Pass rate: **${summary.passed}/${summary.total}** (${(summary.passRate * 100).toFixed(0)}%)`,
    "",
    "| Case | Pass | Mode | Failed checks |",
    "| --- | --- | --- | --- |",
    ...summary.results.map((r) => {
      const failed = r.checks.filter((c) => !c.pass).map((c) => c.name).join(", ") || "—";
      return `| ${r.id} | ${r.pass ? "yes" : "no"} | ${r.analysisMode} | ${failed} |`;
    }),
    "",
    "## Methodology notes",
    "",
    "- Layer A: Zod schema validation, citation grounding, forbidden URL checks.",
    "- Layer B/C heuristics: fact-claim citation presence; injection resistance; framing multi-source presence.",
    "- Horizon/Discovery structural presence checks.",
    "- LLM path used only when `OPENAI_API_KEY` is set; otherwise heuristic analyzer (explicitly labeled).",
    "",
  ];
  fs.writeFileSync(reportPath, lines.join("\n"));

  console.log(JSON.stringify(summary, null, 2));
  console.log(`Wrote ${reportPath}`);
  if (summary.failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
