#!/usr/bin/env node
/**
 * Briefing Lab — isolated experimental editorial workflow.
 *
 * Paths must be absolute when invoked via `pnpm --filter` (package cwd).
 * See docs/briefing-lab.md for founder commands.
 *
 * Never opens a UI; never mutates production editions.
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import type { BriefingLabDump, LabExperiment } from "@signal/domain";
import { buildSyntheticLabCorpusDump } from "@signal/domain";
import { loadRootEnv } from "./load-env.js";
import { BriefingLabStageError, runBriefingLab } from "./briefing-lab.js";

loadRootEnv();

function argValue(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx < 0) return undefined;
  return process.argv[idx + 1];
}

function hasFlag(flag: string): boolean {
  return process.argv.includes(flag);
}

async function main() {
  const experimentRaw = (argValue("--experiment") ?? "cached").toLowerCase();
  if (experimentRaw !== "cached" && experimentRaw !== "fresh") {
    console.error('Invalid --experiment. Use "cached" or "fresh".');
    process.exitCode = 1;
    return;
  }
  const experiment = experimentRaw as LabExperiment;

  const outDir = resolve(argValue("--out") ?? "./briefing-lab-out");
  const useSynthetic = hasFlag("--synthetic");
  const allowPaidInference = hasFlag("--allow-paid-inference");
  const allowPaidSearch = hasFlag("--allow-paid-search");
  const forceHeuristic =
    hasFlag("--heuristic") ||
    (!allowPaidInference && process.env.SIGNAL_LLM_PROVIDER !== "ollama");

  let dump: BriefingLabDump;
  if (useSynthetic) {
    const count = Number(argValue("--clusters") ?? "120");
    dump = buildSyntheticLabCorpusDump({
      clusterCount: Number.isFinite(count) ? count : 120,
    });
  } else {
    const inPath = resolve(argValue("--in") ?? "edition-export.json");
    dump = JSON.parse(readFileSync(inPath, "utf8")) as BriefingLabDump;
  }

  if (allowPaidInference || allowPaidSearch) {
    console.warn(
      "[briefing-lab] Paid flags set — requires founder-authorized env (SIGNAL_LLM_PROVIDER=openai / search opt-ins). Agents must not use these flags.",
    );
  }

  const result = await runBriefingLab({
    dump,
    experiment,
    forceHeuristic,
    allowPaidInference,
    allowPaidSearch,
    outDir,
  });

  mkdirSync(outDir, { recursive: true });
  writeFileSync(resolve(outDir, "lab-result.json"), JSON.stringify(result, null, 2));
  writeFileSync(resolve(outDir, "briefing.md"), result.markdown);

  console.log(
    `Briefing Lab (${experiment}) → ${outDir}/briefing.md + lab-result.json`,
  );
  console.log(
    `candidates=${result._meta.candidatePoolSize} published=${result.publishedStories.length} shared_with_production=${result.compare.sharedCount} provider=${result._meta.provider} paid=${!result._meta.noPaidCalls}`,
  );
  if (result.editionReview.removed.length) {
    console.log(
      `removed=${result.editionReview.removed.length}: ${result.editionReview.removed.map((r) => r.id).join(", ")}`,
    );
  }
}

main().catch((err) => {
  if (err instanceof BriefingLabStageError) {
    console.error(err.message);
    if (err.diagnostics) {
      console.error(
        `[briefing-lab] diagnostics: ${JSON.stringify(err.diagnostics)}`,
      );
    }
    if (err.failureArtifactPath) {
      console.error(
        `[briefing-lab] failure artifact (includes token/cost usage): ${err.failureArtifactPath}`,
      );
    }
  } else {
    console.error(err);
  }
  process.exitCode = 1;
});
