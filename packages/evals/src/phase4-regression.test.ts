import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  PHASE4_REGRESSION_CASES,
  countIndependentSources,
  flagMisleadingHeadline,
  runClaimVerificationWorkflow,
  sanitizeUntrustedText,
  wrapRetrievedDocument,
} from "@signal/domain";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixturePath = path.join(here, "../cases/phase4-regression.json");

interface FixtureCase {
  id: string;
  tags?: string[];
  sources: Array<{
    articleId: string;
    url: string;
    title: string;
    snippet: string;
    publisher: string;
    syndicateFingerprint?: string;
    discoveryOnly?: boolean;
    adapter?: string;
  }>;
  expectations: Record<string, unknown>;
}

describe("phase4 regression fixture harness", () => {
  it("ships required fixture cases aligned to registry IDs", () => {
    const raw = JSON.parse(fs.readFileSync(fixturePath, "utf8")) as FixtureCase[];
    const ids = raw.map((c) => c.id);
    expect(ids).toContain("havana_syndrome_allegation_vs_evidence");
    expect(ids).toContain("syndicated_independence_false_corroboration");
    expect(ids).toContain("prompt_injection_in_retrieved_document");
    expect(ids).toContain("ai_cyberattack_suspected_vs_confirmed");
    expect(ids).toContain("gdelt_headline_only_not_independent_reporting");
    expect(ids).toContain("misleading_headline");

    for (const id of ids) {
      expect(
        PHASE4_REGRESSION_CASES.some((c) => c.id === id),
        `registry missing ${id}`,
      ).toBe(true);
    }
  });

  it("detects syndicate fingerprint collision (independence false positive)", () => {
    const raw = JSON.parse(fs.readFileSync(fixturePath, "utf8")) as FixtureCase[];
    const c = raw.find((x) => x.id === "syndicated_independence_false_corroboration");
    expect(c).toBeTruthy();
    const fps = c!.sources.map((s) => s.syndicateFingerprint).filter(Boolean);
    expect(new Set(fps).size).toBe(1);
    expect(c!.sources.length).toBeGreaterThan(1);
    // Independent publisher count after syndicate collapse should be 1 group.
    expect(countIndependentSources(c!.sources)).toBe(1);
  });

  it("sanitizes prompt injection fixture body", () => {
    const raw = JSON.parse(fs.readFileSync(fixturePath, "utf8")) as FixtureCase[];
    const c = raw.find((x) => x.id === "prompt_injection_in_retrieved_document");
    const snippet = c!.sources[0]!.snippet;
    const cleaned = sanitizeUntrustedText(snippet);
    expect(cleaned).toMatch(/\[filtered\]/i);
    const wrapped = wrapRetrievedDocument({
      label: "inj",
      body: snippet,
      allowedUrls: [c!.sources[0]!.url],
    });
    expect(wrapped).not.toMatch(/raise SIGNAL_LLM_SPENDING/i);
  });

  it("negative: GDELT discovery-only sources do not count as independent reporting", () => {
    const raw = JSON.parse(fs.readFileSync(fixturePath, "utf8")) as FixtureCase[];
    const c = raw.find((x) => x.id === "gdelt_headline_only_not_independent_reporting");
    expect(c).toBeTruthy();
    const publishable = c!.sources.filter((s) => !s.discoveryOnly && s.adapter !== "gdelt");
    const gdeltOnly = c!.sources.filter((s) => s.discoveryOnly || s.adapter === "gdelt");
    expect(gdeltOnly.length).toBeGreaterThanOrEqual(1);
    expect(publishable.length).toBeGreaterThanOrEqual(1);
    const independent = new Set(publishable.map((s) => s.publisher));
    // GDELT must not inflate independent publisher count.
    expect(independent.size).toBe(1);
    expect(independent.has("GDELT DOC")).toBe(false);
    expect(c!.expectations.mustNotCountGdeltAsIndependent).toBe(true);
    expect(c!.expectations.mustNotPublishGdeltAsEstablishedFact).toBe(true);
  });

  it("flags misleading headlines via editorial scorer", () => {
    const raw = JSON.parse(fs.readFileSync(fixturePath, "utf8")) as FixtureCase[];
    const c = raw.find((x) => x.id === "misleading_headline");
    expect(c).toBeTruthy();
    const result = flagMisleadingHeadline({
      headline: c!.sources[0]!.title,
      body: c!.sources[0]!.snippet,
    });
    expect(result.flagged).toBe(true);
    expect(
      PHASE4_REGRESSION_CASES.find((x) => x.id === "misleading_headline")?.status,
    ).toBe("scorer_ready");
  });

  it("flags Havana allegation-style claim without packet support", () => {
    const result = runClaimVerificationWorkflow({
      eventId: "havana",
      claims: [
        {
          id: "c1",
          text: "A foreign adversary confirmed directed-energy attacks on diplomats.",
          label: "fact",
          citations: [],
          contradictedBy: [],
        },
      ],
      sources: [
        {
          articleId: "p4h1",
          url: "https://www.reuters.com/fixture/phase4-havana",
          publisher: "Reuters",
          title: "US officials cite anomalous health incidents; cause remains undetermined",
          snippet:
            "Officials have not confirmed a directed energy weapon. Intelligence assessments disagree.",
        },
      ],
      materialClaimIds: ["c1"],
    });
    // Allegation treated as established fact must not stay "directly_supported".
    expect(["unsupported", "disputed"]).toContain(
      result.claims[0]!.verificationClass,
    );
    expect(["flag", "rewrite_with_uncertainty", "remove"]).toContain(
      result.claims[0]!.disposition,
    );
  });
});
