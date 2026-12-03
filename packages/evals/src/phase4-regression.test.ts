import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  PHASE4_REGRESSION_CASES,
  countIndependentSources,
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
