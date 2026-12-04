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
import type { BriefingLabDump, LabExperiment, LabResult } from "@signal/domain";
import {
  buildSyntheticLabCorpusDump,
  lockedSlateFromLabResult,
} from "@signal/domain";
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

  const slateFromPath = argValue("--slate-from");
  let lockedSlate = undefined;
  let compareWith: LabResult | undefined;
  if (slateFromPath) {
    const prior = JSON.parse(readFileSync(resolve(slateFromPath), "utf8"));
    lockedSlate = lockedSlateFromLabResult(prior);
    console.log(
      `[briefing-lab] Locked slate from ${resolve(slateFromPath)} (${lockedSlate.selected.length} stories)`,
    );
  }
  const comparePath = argValue("--compare-with");
  if (comparePath) {
    compareWith = JSON.parse(
      readFileSync(resolve(comparePath), "utf8"),
    ) as LabResult;
    console.log(
      `[briefing-lab] Will compare research quality against ${resolve(comparePath)}`,
    );
  }

  const combinedRaw = argValue("--combined-limit");
  const combinedLimitUsd = combinedRaw
    ? Number(combinedRaw)
    : Number(process.env.SIGNAL_LAB_COMBINED_LIMIT_USD ?? 0) || undefined;

  if (allowPaidInference || allowPaidSearch) {
    console.warn(
      "[briefing-lab] Paid flags set — requires founder-authorized env (SIGNAL_LLM_PROVIDER=openai / search opt-ins). Agents must not use these flags.",
    );
  }

  // Reconcile production DB search history with the Lab file ledger for paid fresh runs.
  let productionSearchLedger = undefined;
  if (allowPaidSearch && experiment === "fresh") {
    if (process.env.SIGNAL_LAB_SKIP_PRODUCTION_LEDGER === "true") {
      console.warn(
        "[briefing-lab] SIGNAL_LAB_SKIP_PRODUCTION_LEDGER=true — skipping production DB ledger reconcile (founder override).",
      );
    } else {
      try {
        const dbMod = await import("@signal/db");
        const db = await dbMod.getDb();
        productionSearchLedger = new dbMod.DrizzleCostLedgerStore(db);
        console.log(
          "[briefing-lab] Loaded production DrizzleCostLedgerStore for search-history reconcile.",
        );
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.error(
          `[briefing-lab] Failed to open production search ledger (fail-closed): ${message}`,
        );
        process.exitCode = 1;
        return;
      }
    }
  }

  const result = await runBriefingLab({
    dump,
    experiment,
    forceHeuristic,
    allowPaidInference,
    allowPaidSearch,
    outDir,
    lockedSlate,
    compareWith,
    combinedLimitUsd:
      combinedLimitUsd && Number.isFinite(combinedLimitUsd)
        ? combinedLimitUsd
        : undefined,
    productionSearchLedger,
    skipProductionLedgerReconcile:
      process.env.SIGNAL_LAB_SKIP_PRODUCTION_LEDGER === "true",
    acceptLedgerMaxOnDivergence:
      process.env.SIGNAL_LAB_ACCEPT_LEDGER_MAX === "true",
  });

  mkdirSync(outDir, { recursive: true });
  writeFileSync(resolve(outDir, "lab-result.json"), JSON.stringify(result, null, 2));
  writeFileSync(resolve(outDir, "briefing.md"), result.markdown);
  if (result.experimentCompare) {
    writeFileSync(
      resolve(outDir, "ab-compare.json"),
      JSON.stringify(result.experimentCompare, null, 2),
    );
  }

  console.log(
    `Briefing Lab (${experiment}) → ${outDir}/briefing.md + lab-result.json`,
  );
  console.log(
    `candidates=${result._meta.candidatePoolSize} published=${result.publishedStories.length} shared_with_production=${result.compare.sharedCount} provider=${result._meta.provider} paid=${!result._meta.noPaidCalls}`,
  );
  console.log(
    `costs inference=$${result._meta.costs.inference.actualUsd} search=$${result._meta.costs.search.actualUsd} total=$${result._meta.costs.totalActualUsd}`,
  );
  if (result.experimentCompare) {
    console.log(
      `A/B info_gain_avg=${result.experimentCompare.averages.informationGain} depth_avg=${result.experimentCompare.averages.researchDepth} → ${outDir}/ab-compare.json`,
    );
  }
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
