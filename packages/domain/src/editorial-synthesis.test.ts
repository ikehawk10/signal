import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { EvidencePacketSchema } from "./phase4/evidence-packet.js";
import { StoryAnalysisSchema } from "./schemas.js";
import {
  accountEditionResearchSpend,
  decodeHtmlEntities,
  dedupeNarrativeParagraphs,
  deriveEditorialHeadline,
  flagMisleadingHeadline,
  looksLikeAllegation,
  researchQueriesForTier,
  researchTierForCluster,
  sanitizeReaderProse,
  shouldIssuePaidResearch,
  stripRawMarkupArtifacts,
  synthesizeBriefingFromPacket,
} from "./editorial-synthesis.js";
import {
  enrichAnalysisFromPacket,
  isGenericDiscoveryCopy,
} from "./packet-synthesis.js";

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
    // Preserve original event; lift research into why/implications.
    expect(synth.whatHappened).toMatch(/Senate questions|smuggled|restricted AI chips/i);
    expect(synth.whatHappened).not.toMatch(/falsified end-user certificates/i);
    expect(synth.whyItMatters).toMatch(/diversion|export|smuggl/i);
    expect(synth.implications).toMatch(/porous|disputed|Watch next/i);
    expect(synth.headline).toBeTruthy();
    // Coherent prose — not bolted-on labeled dumps.
    expect(synth.whyItMatters).not.toMatch(/\bContext:\s/);
    expect(synth.implications).not.toMatch(/\bDisagreement:\s/);
    expect(synth.whatHappened).not.toMatch(/^Reuters:/);
  });

  it("does not replace whatHappened with an unrelated primary excerpt", () => {
    const analysis = StoryAnalysisSchema.parse({
      whatHappened:
        "The Federal Reserve held rates steady and cited sticky services inflation.",
      whyItMatters: "Borrowing costs stay restrictive for households and firms.",
      implications: "Watch the next CPI print and FOMC dots.",
      claims: [
        {
          id: "c1",
          text: "Fed held rates",
          label: "fact",
          citations: [
            {
              articleId: "a1",
              url: "https://www.federalreserve.gov/fixture/hold",
              publisher: "Federal Reserve",
              title: "Rates held",
            },
          ],
        },
      ],
      framing: {
        tone: "neutral",
        emotionalLanguage: [],
        selectiveEmphasis: [],
        coverageDifferences: [],
        summary: "policy",
        confidence: "medium",
        evidence: [],
      },
    });
    const unrelated = EvidencePacketSchema.parse({
      packetId: "pkt_unrelated_primary",
      eventId: "evt_unrelated",
      createdAt: new Date().toISOString(),
      sufficiency: "partial",
      coverageLabel: "partial_research",
      primarySourceCoverage: true,
      supportingEvidence: [
        "Witnesses told the committee that advanced AI accelerators continue to reach restricted end users.",
      ],
      conflictingEvidence: [],
      historicalContext: ["Prior export-control debates focused on node bans."],
      unresolvedQuestions: ["How large is diversion?"],
      documents: [
        {
          id: "d1",
          url: "https://www.commerce.senate.gov/fixture/unrelated",
          title: "Senate hearing on chip diversion",
          publisher: "Senate",
          retrievedAt: new Date().toISOString(),
          sourceClass: "primary",
        },
      ],
      excerpts: [
        {
          id: "e1",
          sourceDocumentId: "d1",
          text: "Witnesses told the committee that advanced AI accelerators continue to reach restricted end users through third-country transshipment.",
          retrievedAt: new Date().toISOString(),
        },
      ],
    });
    const synth = synthesizeBriefingFromPacket(analysis, unrelated);
    expect(synth.whatHappened).toMatch(/Federal Reserve|rates steady|services inflation/i);
    expect(synth.whatHappened).not.toMatch(/transshipment|AI accelerators/i);
    expect(synth.warnings.some((w) => /not_merged_low_overlap|preserved original/i.test(w))).toBe(
      true,
    );
  });

  it("does not promote attributed allegations into established fact", () => {
    const analysis = StoryAnalysisSchema.parse({
      whatHappened:
        "Investigators said some reports remain unexplained; no directed-energy weapon has been confirmed.",
      whyItMatters: "Public claims outrun established evidence on cause.",
      implications: "Watch peer-reviewed assessments before treating cause as settled.",
      claims: [
        {
          id: "c1",
          text: "Cause undetermined",
          label: "claim",
          citations: [
            {
              articleId: "a1",
              url: "https://www.reuters.com/fixture/allegation",
              publisher: "Reuters",
              title: "Cause undetermined",
            },
          ],
        },
      ],
      framing: {
        tone: "neutral",
        emotionalLanguage: [],
        selectiveEmphasis: [],
        coverageDifferences: [],
        summary: "uncertain",
        confidence: "low",
        evidence: [],
      },
    });
    const packet = EvidencePacketSchema.parse({
      packetId: "pkt_allegation",
      eventId: "evt_allegation",
      createdAt: new Date().toISOString(),
      sufficiency: "partial",
      coverageLabel: "partial_research",
      primarySourceCoverage: true,
      supportingEvidence: [
        "Advocacy groups alleged a covert directed-energy weapon was used against diplomats.",
      ],
      conflictingEvidence: [
        "Intelligence assessments disagree on whether a foreign adversary was involved.",
      ],
      historicalContext: [],
      unresolvedQuestions: ["Has a causal mechanism been established?"],
      documents: [
        {
          id: "d1",
          url: "https://example.org/allegation",
          title: "Allegation filing",
          publisher: "Advocacy Org",
          retrievedAt: new Date().toISOString(),
          sourceClass: "primary",
        },
      ],
      excerpts: [
        {
          id: "e1",
          sourceDocumentId: "d1",
          text: "The group alleged a covert weapon caused the incidents.",
          retrievedAt: new Date().toISOString(),
        },
      ],
    });
    const synth = synthesizeBriefingFromPacket(analysis, packet);
    expect(synth.whatHappened).toMatch(/unexplained|not been confirmed|undetermined/i);
    expect(synth.whatHappened).not.toMatch(/^The group alleged/i);
    expect(synth.implications).toMatch(/disagree|Watch next|assessments/i);
    expect(looksLikeAllegation("Advocacy groups alleged a covert weapon")).toBe(true);
  });

  it("accounts edition research spend separately for cache hits vs new spend", () => {
    expect(
      accountEditionResearchSpend({ packetCostUsd: 0.12, cacheHit: true }),
    ).toEqual({ newSpendUsd: 0, cachedPacketCostUsd: 0.12 });
    expect(
      accountEditionResearchSpend({ packetCostUsd: 0.08, cacheHit: false }),
    ).toEqual({ newSpendUsd: 0.08, cachedPacketCostUsd: 0 });
    expect(
      shouldIssuePaidResearch({
        paidResearchAllowed: true,
        editionCapUsd: 0.1,
        newSpendUsd: 0.1,
      }),
    ).toBe(false);
    expect(
      shouldIssuePaidResearch({
        paidResearchAllowed: true,
        editionCapUsd: 0.1,
        newSpendUsd: 0.05,
      }),
    ).toBe(true);
    expect(
      shouldIssuePaidResearch({
        paidResearchAllowed: false,
        editionCapUsd: 0.1,
        newSpendUsd: 0.1,
      }),
    ).toBe(true);
  });

  it("scrubs generic discovery fallback copy instead of inventing text", () => {
    expect(
      isGenericDiscoveryCopy(
        "“Reef toolkit” sits outside breaking-news tempo (science), so aggregators under-weight it relative to conflict and markets.",
      ),
    ).toBe(true);
    expect(
      isGenericDiscoveryCopy(
        "A concrete under-covered detail from available excerpts — not a teaser.",
      ),
    ).toBe(true);
    const scrubbed = enrichAnalysisFromPacket(
      StoryAnalysisSchema.parse({
        whatHappened: "Open toolkit released for reef monitoring.",
        whyItMatters: "Shared methods help coastal labs.",
        implications: "Watch agency uptake.",
        claims: [
          {
            id: "c1",
            text: "Toolkit released",
            label: "fact",
            citations: [
              {
                articleId: "a1",
                url: "https://example.org/reef",
                publisher: "Nature News",
                title: "Reef toolkit",
              },
            ],
          },
        ],
        framing: {
          tone: "optimistic",
          emotionalLanguage: [],
          selectiveEmphasis: [],
          coverageDifferences: [],
          summary: "science",
          confidence: "medium",
          evidence: [],
        },
        discoveryAngle: {
          whyOverlooked:
            "Item sits outside breaking-news tempo, so aggregators under-weight it relative to conflict and markets.",
          curiosityHook: "Curiosity",
          positiveOrConstructive: true,
          worldviewExpansion:
            "Offers an unfamiliar angle that counters a narrow news diet.",
        },
      }),
      null,
    );
    expect(scrubbed.analysis.discoveryAngle).toBeUndefined();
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
