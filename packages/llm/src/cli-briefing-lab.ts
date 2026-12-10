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
import {
  buildSyntheticLabCorpusDump,
  lockedSlateFromLabResult,
  normalizeLabResult,
} from "@signal/domain";
import { loadRootEnv } from "./load-env.js";
import {
  BriefingLabStageError,
  preflightBriefingLab,
  recoverLabAbCompare,
  runBriefingLab,
} from "./briefing-lab.js";

loadRootEnv();

function argValue(flag: string): string | undefined {
  const eq = process.argv.find((a) => a.startsWith(`${flag}=`));
  if (eq) return eq.slice(flag.length + 1);
  const idx = process.argv.indexOf(flag);
  if (idx < 0) return undefined;
  return process.argv[idx + 1];
}

function hasFlag(flag: string): boolean {
  return process.argv.includes(flag);
}

async function loadProductionSearchLedger(): Promise<
  | { ok: true; ledger: import("./research/index.js").CostLedgerStore }
  | { ok: false; error: string }
> {
  if (process.env.SIGNAL_LAB_SKIP_PRODUCTION_LEDGER === "true") {
    return {
      ok: false,
      error: "SIGNAL_LAB_SKIP_PRODUCTION_LEDGER=true",
    };
  }
  try {
    const dbMod = await import("@signal/db");
    const db = await dbMod.getDb();
    return { ok: true, ledger: new dbMod.DrizzleCostLedgerStore(db) };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, error: message };
  }
}

async function main() {
  const preflight = hasFlag("--preflight");
  const recoverAb = hasFlag("--recover-ab-compare");
  const cacheOnly = hasFlag("--cache-only");
  const reconcileV3Nvidia = hasFlag("--reconcile-v3-nvidia-retrieval");
  const outDir = resolve(argValue("--out") ?? "./briefing-lab-out");

  if (reconcileV3Nvidia) {
    // Explicit idempotent maintenance — not a lab run side-effect. Fail closed.
    const { openDurableLabSearchLedger } = await import("./briefing-lab.js");
    const {
      runV3NvidiaRetrievalReconcileMaintenance,
      V3_NVIDIA_MISSED_RETRIEVAL_USD,
    } = await import("./briefing-lab-v3/ledger-reconcile.js");
    const prod = await loadProductionSearchLedger();
    if (!prod.ok && process.env.SIGNAL_LAB_SKIP_PRODUCTION_LEDGER !== "true") {
      console.error(
        `[briefing-lab] reconcile-v3-nvidia-retrieval failed to open production ledger (fail-closed): ${prod.error}`,
      );
      process.exitCode = 1;
      return;
    }
    try {
      const opened = await openDurableLabSearchLedger({
        productionSearchLedger: prod.ok ? prod.ledger : undefined,
        skipProductionLedgerReconcile:
          process.env.SIGNAL_LAB_SKIP_PRODUCTION_LEDGER === "true",
      });
      const result = await runV3NvidiaRetrievalReconcileMaintenance(
        opened.ledger,
      );
      console.log(
        `[briefing-lab] V3 Nvidia retrieval reconcile maintenance complete.`,
      );
      console.log(
        `applied=${result.applied} before=$${result.beforeUsd} after=$${result.afterUsd} delta=$${result.expectedCumulativeDeltaUsd} expected_entry=$${V3_NVIDIA_MISSED_RETRIEVAL_USD}`,
      );
      for (const n of result.notes) console.log(`  ${n}`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(
        `[briefing-lab] reconcile-v3-nvidia-retrieval failed closed: ${message}`,
      );
      process.exitCode = 1;
    }
    return;
  }

  if (recoverAb) {
    const treatmentPath = resolve(
      argValue("--treatment") ?? argValue("--in") ?? "",
    );
    const baselinePath = resolve(argValue("--compare-with") ?? "");
    if (!treatmentPath || !baselinePath || treatmentPath === resolve("")) {
      console.error(
        "Usage: briefing:lab --recover-ab-compare --treatment <lab-result.json> --compare-with <exp-a-lab-result.json> --out <dir>",
      );
      process.exitCode = 1;
      return;
    }
    const treatmentRaw = JSON.parse(readFileSync(treatmentPath, "utf8"));
    const baselineRaw = JSON.parse(readFileSync(baselinePath, "utf8"));
    const recovered = recoverLabAbCompare({
      treatment: treatmentRaw,
      baseline: baselineRaw,
      outDir,
    });
    console.log(
      `[briefing-lab] Recovered A/B compare (no paid calls) → ${outDir}/ab-compare.json`,
    );
    console.log(
      `shared=${recovered.experimentCompare.sharedStoryIds.length} info_gain_avg=${recovered.experimentCompare.averages.informationGain} baseline_normalized=true`,
    );
    return;
  }

  const experimentRaw = (argValue("--experiment") ?? "cached").toLowerCase();
  if (experimentRaw !== "cached" && experimentRaw !== "fresh") {
    console.error('Invalid --experiment. Use "cached" or "fresh".');
    process.exitCode = 1;
    return;
  }
  const experiment = experimentRaw as LabExperiment;

  const researchEngineRaw = (argValue("--research-engine") ?? "v1").toLowerCase();
  if (
    researchEngineRaw !== "v1" &&
    researchEngineRaw !== "v2" &&
    researchEngineRaw !== "v3"
  ) {
    console.error('Invalid --research-engine. Use "v1", "v2", or "v3".');
    process.exitCode = 1;
    return;
  }
  const researchEngine = researchEngineRaw as "v1" | "v2" | "v3";
  if (researchEngine === "v2") {
    console.log(
      "[briefing-lab] Research engine V2 (bounded investigative agent) — Lab-only opt-in.",
    );
  }
  if (researchEngine === "v3") {
    console.log(
      "[briefing-lab] Research engine V3 (staged Scope→Research→Dossier→Journalism→Verify) — Lab-only opt-in. V1/V2 unchanged.",
    );
  }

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
  let compareWith = undefined;
  if (slateFromPath) {
    const prior = JSON.parse(readFileSync(resolve(slateFromPath), "utf8"));
    lockedSlate = lockedSlateFromLabResult(prior);
    console.log(
      `[briefing-lab] Locked slate from ${resolve(slateFromPath)} (${lockedSlate.selected.length} stories)`,
    );
  }
  const comparePath = argValue("--compare-with");
  if (comparePath) {
    compareWith = normalizeLabResult(
      JSON.parse(readFileSync(resolve(comparePath), "utf8")),
    );
    console.log(
      `[briefing-lab] Will compare research quality against ${resolve(comparePath)} (normalized)`,
    );
  }

  const combinedRaw = argValue("--combined-limit");
  const combinedLimitUsd = combinedRaw
    ? Number(combinedRaw)
    : Number(process.env.SIGNAL_LAB_COMBINED_LIMIT_USD ?? 0) || undefined;

  if (preflight) {
    // Read-only: never dispatch paid search/inference.
    if (allowPaidInference || allowPaidSearch) {
      console.warn(
        "[briefing-lab] --preflight ignores --allow-paid-* flags (read-only).",
      );
    }
    let productionSearchLedger = undefined;
    const prod = await loadProductionSearchLedger();
    if (prod.ok) {
      productionSearchLedger = prod.ledger;
      console.log(
        "[briefing-lab] Preflight using production DrizzleCostLedgerStore as authoritative search ledger.",
      );
    } else if (process.env.SIGNAL_LAB_SKIP_PRODUCTION_LEDGER === "true") {
      console.warn(
        "[briefing-lab] Preflight file-ledger only (production skipped by founder override).",
      );
    } else {
      console.error(
        `[briefing-lab] Preflight failed to open production search ledger (fail-closed): ${prod.error}`,
      );
      process.exitCode = 1;
      return;
    }

    const report = await preflightBriefingLab({
      dump,
      lockedSlate,
      combinedLimitUsd:
        combinedLimitUsd && Number.isFinite(combinedLimitUsd)
          ? combinedLimitUsd
          : undefined,
      productionSearchLedger,
      skipProductionLedgerReconcile:
        process.env.SIGNAL_LAB_SKIP_PRODUCTION_LEDGER === "true",
    });

    mkdirSync(outDir, { recursive: true });
    const reportPath = resolve(outDir, "lab-preflight.json");
    writeFileSync(reportPath, JSON.stringify(report, null, 2));
    console.log(`[briefing-lab] Preflight (read-only) → ${reportPath}`);
    console.log(
      `historical_search=$${report.historicalSearchSpentUsd} cumulative_remaining=$${report.cumulativeSearchRemainingUsd} combined_limit=$${report.combinedLimitUsd}`,
    );
    console.log(
      `projected search=$${report.projected.searchWorstCaseUsd} inference=$${report.projected.inferenceWorstCaseUsd} total=$${report.projected.totalWorstCaseUsd}`,
    );
    console.log(
      `can_dispatch_paid_search=${report.canDispatchPaidSearch} can_afford_projected_combined=${report.canAffordProjectedCombined} paid_calls_executed=${report.paidCallsExecuted}`,
    );
    return;
  }

  if (cacheOnly) {
    console.log(
      "[briefing-lab] --cache-only: durable LLM cache hits only; paid search disabled; refuse paid dispatch on cache miss.",
    );
  }

  if ((allowPaidInference || allowPaidSearch) && !cacheOnly) {
    console.warn(
      "[briefing-lab] Paid flags set — requires founder-authorized env (SIGNAL_LLM_PROVIDER=openai / search opt-ins). Agents must not use these flags.",
    );
  }

  // Unified ledger: production DB authoritative; unique file rows imported.
  let productionSearchLedger = undefined;
  if (allowPaidSearch && experiment === "fresh" && !cacheOnly) {
    if (process.env.SIGNAL_LAB_SKIP_PRODUCTION_LEDGER === "true") {
      console.warn(
        "[briefing-lab] SIGNAL_LAB_SKIP_PRODUCTION_LEDGER=true — skipping production DB ledger (founder override).",
      );
    } else {
      const prod = await loadProductionSearchLedger();
      if (!prod.ok) {
        console.error(
          `[briefing-lab] Failed to open production search ledger (fail-closed): ${prod.error}`,
        );
        process.exitCode = 1;
        return;
      }
      productionSearchLedger = prod.ledger;
      console.log(
        "[briefing-lab] Loaded production DrizzleCostLedgerStore as authoritative unified search ledger.",
      );
    }
  }

  const result = await runBriefingLab({
    dump,
    experiment,
    forceHeuristic,
    allowPaidInference: cacheOnly ? true : allowPaidInference,
    allowPaidSearch: cacheOnly ? false : allowPaidSearch,
    cacheOnly,
    outDir,
    lockedSlate,
    compareWith,
    researchEngine,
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

  // runBriefingLab already persists; rewrite is idempotent for CLI convenience.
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
    `candidates=${result._meta.candidatePoolSize} published=${result.publishedStories.length} shared_with_production=${result.compare.sharedCount} provider=${result._meta.provider} paid=${!result._meta.noPaidCalls} completion=${result._meta.completionStatus}`,
  );
  console.log(
    `costs inference=$${result._meta.costs.inference.actualUsd} search=$${result._meta.costs.search.actualUsd} total=$${result._meta.costs.totalActualUsd}`,
  );
  if (result._meta.researchSummary) {
    const rs = result._meta.researchSummary;
    console.log(
      `research live=${rs.liveDispatches} cache_hits=${rs.liveCacheHits} usable=${rs.usableEvidenceStories} synth_skipped=${rs.synthesisSkipped} fixture=${rs.fixtureFallbacks}`,
    );
  }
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
  if (result._meta.completionStatus === "failed_research") {
    console.error(
      "[briefing-lab] completionStatus=failed_research — refusing successful exit.",
    );
    process.exitCode = 1;
  }
}

export async function runBriefingLabCli(
  argv: string[] = process.argv,
): Promise<void> {
  const prevArgv = process.argv;
  const prevExit = process.exitCode;
  process.argv = argv;
  process.exitCode = 0;
  try {
    await main();
    if (process.exitCode && process.exitCode !== 0) {
      throw new BriefingLabStageError(
        "cli",
        `Briefing Lab CLI exited with code ${process.exitCode}`,
      );
    }
  } finally {
    process.argv = prevArgv;
    if (prevExit !== undefined) process.exitCode = prevExit;
  }
}

function isDirectCli(): boolean {
  const entry = process.argv[1] ?? "";
  return entry.includes("cli-briefing-lab");
}

if (isDirectCli()) {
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
}
