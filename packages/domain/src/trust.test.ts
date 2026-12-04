import { describe, expect, it } from "vitest";
import {
  CITATION_NOT_CORRECTNESS,
  dedupeWarningMessages,
  factClaimsSmuggleForecast,
  horizonDistinctFromBriefing,
  partitionWarnings,
  summaryLooksPathologicallyTruncated,
  truncateAtWord,
  warningListKeys,
} from "./trust.js";

describe("trust helpers", () => {
  it("keeps citation≠correctness copy stable", () => {
    expect(CITATION_NOT_CORRECTNESS.toLowerCase()).toContain("does not prove");
  });

  it("routes RSS/HTTP failures to technical diagnostics", () => {
    const { consumer, technical } = partitionWarnings([
      "RSS fetch failed 404 for https://www.reutersagency.com/feed/?taxonomy=best-topics&post_type=best",
      "DEGRADED: Generated without a live LLM API key",
      "Ollama validation fail count=2 latency=4400ms",
    ]);
    expect(technical.some((w) => /404|RSS/i.test(w))).toBe(true);
    expect(technical.some((w) => /Ollama/i.test(w))).toBe(true);
    expect(consumer.some((w) => /unavailable|degraded/i.test(w))).toBe(true);
    expect(consumer.join(" ")).not.toMatch(/reutersagency|404/);
  });

  it("routes registry and ingestion diagnostics to DevPanel only", () => {
    const { consumer, technical } = partitionWarnings([
      "Registry sync: inserted=2 updated=1 safetyDisabled=0 newlyEnabled=0",
      "Held 12 discovery-only (GDELT) item(s) out of raw_articles / clustering.",
      "FIXTURE_MODE:federal_reserve — offline/CI primary samples; not live institutional content.",
      "PRIMARY_SKIPPED:live_edition_without_SIGNAL_PRIMARY_LIVE — refusing fixture primary attachment on live edition.",
      "DEGRADED: Fixture mode — heuristic/demo corpus. Not live news acquisition.",
    ]);
    expect(technical.some((w) => /Registry sync/i.test(w))).toBe(true);
    expect(technical.some((w) => /GDELT|discovery-only/i.test(w))).toBe(true);
    expect(technical.some((w) => /FIXTURE_MODE/i.test(w))).toBe(true);
    expect(technical.some((w) => /PRIMARY_SKIPPED/i.test(w))).toBe(true);
    expect(consumer.join(" ")).not.toMatch(/Registry sync|FIXTURE_MODE|PRIMARY_SKIPPED|GDELT/);
    expect(consumer.some((w) => /DEGRADED|Fixture mode/i.test(w))).toBe(true);
  });

  it("flags forecast language labeled as fact", () => {
    const bad = factClaimsSmuggleForecast([
      {
        id: "1",
        text: "Analysts predict wider adoption next year",
        label: "fact",
        citations: [],
        contradictedBy: [],
      },
      {
        id: "2",
        text: "Rates were held unchanged",
        label: "fact",
        citations: [],
        contradictedBy: [],
      },
    ]);
    expect(bad).toHaveLength(1);
    expect(bad[0]!.id).toBe("1");
  });

  it("detects pathological summary truncation", () => {
    expect(
      summaryLooksPathologicallyTruncated("Short cut…", 500),
    ).toBe(true);
    expect(
      summaryLooksPathologicallyTruncated(
        "A full sentence retained from the source snippet about central banks holding rates as inflation cools for a third month while officials signal patience.",
        160,
      ),
    ).toBe(false);
  });

  it("truncates on word boundaries", () => {
    const out = truncateAtWord("alpha beta gamma delta epsilon", 18);
    expect(out.endsWith("…")).toBe(true);
    expect(out.includes("alp…")).toBe(false);
  });

  it("assigns unique React keys when identical MIT News AI-permission warnings collide", () => {
    const twin =
      "MIT News: aiProcessingPermission=unknown — sanitized RSS/headline fields only; not a license for full-text retention or elevated processing";
    const keyed = warningListKeys([twin, twin, "Other: ok"]);
    expect(new Set(keyed.map((k) => k.key)).size).toBe(3);
    expect(keyed.map((k) => k.warning)).toEqual([twin, twin, "Other: ok"]);
    expect(dedupeWarningMessages([twin, twin, "Other: ok"])).toEqual([
      twin,
      "Other: ok",
    ]);
  });

  it("requires horizon layers distinct from briefing lead", () => {
    const emptyLayers = {
      facts: [] as string[],
      expertPredictions: [] as string[],
      aiAnalysis: [] as string[],
      competingPerspectives: [] as string[],
      uncertainty: [] as string[],
      emergingTrends: [] as string[],
      structuralChanges: [] as string[],
      competingScenarios: [] as string[],
      monitoringSignals: [] as string[],
      forecasts: [] as [],
    };
    expect(
      horizonDistinctFromBriefing("Banks hold rates.", {
        ...emptyLayers,
        facts: ["Banks hold rates."],
      }),
    ).toBe(false);
    expect(
      horizonDistinctFromBriefing("Banks hold rates.", {
        ...emptyLayers,
        facts: ["Policy rate unchanged in latest decision."],
        expertPredictions: ["Some desks expect cuts later this year."],
        aiAnalysis: ["Trajectory depends on incoming inflation prints."],
        uncertainty: ["Snippet-level only."],
        emergingTrends: ["Policy remains data-dependent across major desks."],
      }),
    ).toBe(true);
  });
});
