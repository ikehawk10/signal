import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { EvidencePacketSchema } from "./phase4/evidence-packet.js";
import { StoryAnalysisSchema } from "./schemas.js";
import {
  decodeHtmlEntities,
  dedupeNarrativeParagraphs,
  deriveEditorialHeadline,
  flagMisleadingHeadline,
  researchQueriesForTier,
  researchTierForCluster,
  sanitizeReaderProse,
  stripRawMarkupArtifacts,
  synthesizeBriefingFromPacket,
} from "./editorial-synthesis.js";

/** Synthetic packet — not a live edition-v6 replay (none persisted on worker VMs). */
const syntheticPacket = EvidencePacketSchema.parse(
  JSON.parse(
    readFileSync(
      path.join(
        path.dirname(fileURLToPath(import.meta.url)),
        "fixtures/nvidia-senate-smuggling-packet.synthetic.json",
      ),
      "utf8",
    ),
  ),
);

describe("editorial synthesis quality (Phase 5)", () => {
  it("strips HTML entities, markdown tables, and publisher prefixes", () => {
    const dirty = [
      "Reuters: Chips diverted via &amp; third-country routes&hellip;",
      "",
      "| Metric | Value |",
      "| --- | --- |",
      "| GPUs | 100 |",
      "",
      "Reuters: Chips diverted via &amp; third-country routes&hellip;",
    ].join("\n");
    const clean = sanitizeReaderProse(dirty, 400);
    expect(clean).not.toMatch(/&amp;|&hellip;|\|/);
    expect(clean).toMatch(/Chips diverted/i);
    expect(clean.toLowerCase().split("chips diverted").length).toBeLessThanOrEqual(2);
    expect(clean.toLowerCase()).toContain("chips diverted");
  });

  it("decodeHtmlEntities and stripRawMarkupArtifacts are stable helpers", () => {
    expect(decodeHtmlEntities("A &amp; B &#39;quote&#39;")).toBe("A & B 'quote'");
    expect(
      stripRawMarkupArtifacts("<nav>x</nav>\n| a | b |\n| - | - |\n| 1 | 2 |\n"),
    ).not.toMatch(/nav|\|/);
    expect(dedupeNarrativeParagraphs("Same sentence. Same sentence. Extra detail here.")).toBe(
      "Same sentence. Extra detail here.",
    );
  });

  it("derives Signal headlines from packet primary docs, not clickbait RSS", () => {
    const result = deriveEditorialHeadline({
      clusterTitle: "You won't believe what Nvidia told senators",
      packet: syntheticPacket,
      whatHappened:
        "Witnesses told the Senate that AI accelerators reach restricted users via third-country transshipment.",
    });
    expect(result.misleading).toBe(true);
    expect(result.headline.toLowerCase()).not.toMatch(/you won't believe/);
    expect(result.headline).toMatch(/Senate|smuggl|diversion|semiconductor|chip/i);
  });

  it("flagMisleadingHeadline catches clickbait and ungrounded titles", () => {
    const clickbait = flagMisleadingHeadline({
      headline: "Shocking twist you won't believe",
      body: "A routine earnings call reiterated prior guidance.",
    });
    expect(clickbait.flagged).toBe(true);

    const ok = flagMisleadingHeadline({
      headline: "Senate hearing on AI chip diversion routes",
      body: "Senators heard testimony on AI chip diversion and smuggling corridors.",
    });
    expect(ok.flagged).toBe(false);
  });

  it("coherent synthesis beats append-only Context:/Disagreement: dumps (synthetic v5/v6 theme)", () => {
    const rssOnly = StoryAnalysisSchema.parse({
      whatHappened:
        "Nvidia executives faced Senate questions on whether restricted AI chips are being smuggled to barred buyers.",
      whyItMatters:
        "Export-control credibility and AI accelerator access both hinge on diversion enforcement.",
      implications: "Watch follow-up legislation and company compliance disclosures.",
      claims: [
        {
          id: "c1",
          text: "Senate pressed Nvidia on AI chip smuggling",
          label: "claim",
          citations: [
            {
              articleId: "a1",
              url: "https://www.reuters.com/technology/nvidia-senate-smuggling",
              publisher: "Reuters",
              title: "Nvidia executives face Senate questions on AI chip smuggling",
            },
          ],
        },
      ],
      framing: {
        tone: "neutral",
        emotionalLanguage: [],
        selectiveEmphasis: [],
        coverageDifferences: [],
        summary: "Hearing-focused framing.",
        confidence: "low",
        evidence: [],
      },
    });

    const before = `${rssOnly.whatHappened} ${rssOnly.whyItMatters} ${rssOnly.implications}`;
    expect(before).not.toMatch(/transshipment|falsified end-user|porous/i);

    const synth = synthesizeBriefingFromPacket(rssOnly, syntheticPacket);
    expect(synth.whatHappened).toMatch(/transshipment|enforcement gaps|restricted/i);
    expect(synth.whyItMatters).toMatch(/diversion|export|smuggl/i);
    expect(synth.implications).toMatch(/porous|disputed|Watch next/i);
    expect(synth.headline).toBeTruthy();
    // Coherent prose — not bolted-on labeled dumps.
    expect(synth.whyItMatters).not.toMatch(/\bContext:\s/);
    expect(synth.implications).not.toMatch(/\bDisagreement:\s/);
    expect(synth.whatHappened).not.toMatch(/^Reuters:/);
  });

  it("allocates research queries by editorial tier", () => {
    expect(researchQueriesForTier("briefing_lead", 8)).toBe(8);
    expect(researchQueriesForTier("discovery", 8)).toBe(3);
    expect(researchQueriesForTier("other", 8)).toBe(2);
    expect(researchQueriesForTier("horizon", 4)).toBe(4); // capped by config
    expect(
      researchTierForCluster("c1", {
        briefing: ["c1", "c2"],
        horizon: ["c3"],
        discovery: ["c4"],
      }),
    ).toBe("briefing_lead");
    expect(
      researchTierForCluster("c4", {
        briefing: ["c1"],
        horizon: ["c3"],
        discovery: ["c4"],
      }),
    ).toBe("discovery");
  });
});
