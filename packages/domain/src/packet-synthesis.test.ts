import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { EvidencePacketSchema } from "./phase4/evidence-packet.js";
import { StoryAnalysisSchema } from "./schemas.js";
import {
  assessFollowingFromPacket,
  enrichAnalysisFromPacket,
  filterFabricatedHorizonForecasts,
  liftBriefingFromPacket,
  scoreDiscoveryWorldview,
} from "./packet-synthesis.js";
import { buildNarrativeKnowledge } from "./narrative-memory.js";
import { briefingDigest } from "./story-layers.js";

/** Synthetic Senate chip-smuggling packet — not a live edition-v5 replay. */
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

function baseAnalysis() {
  return StoryAnalysisSchema.parse({
    whatHappened: "Researchers released an open toolkit for reef monitoring.",
    whyItMatters: "Coastal communities gain shared measurement methods.",
    implications: "Watch adoption by marine labs and NGOs.",
    claims: [
      {
        id: "c1",
        text: "Toolkit released under open license",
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
      summary: "Constructive science coverage.",
      confidence: "medium",
      evidence: [],
    },
    horizonNotes: {
      facts: ["Toolkit released"],
      expertPredictions: ["Dr. Invented predicts total reef recovery"],
      aiAnalysis: ["Signal scenario: broader open science tooling"],
      competingPerspectives: [],
      uncertainty: ["Uptake unknown"],
      forecasts: [
        {
          id: "f-bad",
          text: "Experts say markets will boom",
          kind: "expert",
          attribution: "expert",
          status: "open",
        },
        {
          id: "f-ok",
          text: "Observed trend: open tooling diffusion",
          kind: "observed_trend",
          attribution: "signal_analysis",
          status: "open",
        },
      ],
    },
  });
}

describe("packet synthesis", () => {
  it("enriches analysis from a partial packet and runs verification", () => {
    const packet = EvidencePacketSchema.parse({
      packetId: "pkt-reef",
      eventId: "evt-reef",
      createdAt: new Date().toISOString(),
      sufficiency: "partial",
      coverageLabel: "partial_research",
      primarySourceCoverage: true,
      supportingEvidence: ["Repo README: Apache-2.0 toolkit"],
      conflictingEvidence: [],
      historicalContext: ["Prior closed datasets limited reuse"],
      unresolvedQuestions: ["Will agencies standardize on the schema?"],
      documents: [
        {
          id: "d1",
          url: "https://example.org/reef",
          title: "Reef toolkit",
          publisher: "Lab",
          retrievedAt: new Date().toISOString(),
          sourceClass: "primary",
        },
      ],
      excerpts: [
        {
          id: "e1",
          sourceDocumentId: "d1",
          text: "Apache-2.0 toolkit for reef monitoring",
          retrievedAt: new Date().toISOString(),
        },
      ],
    });

    const enriched = enrichAnalysisFromPacket(baseAnalysis(), packet);
    expect(enriched.usedPacket).toBe(true);
    expect(enriched.primaryDocumentCount).toBe(1);
    expect(enriched.analysis.layers?.evidence.some((e) => /Apache/i.test(e))).toBe(
      true,
    );
    expect(enriched.verification).toBeTruthy();
  });

  it("marks empty packets honestly", () => {
    const enriched = enrichAnalysisFromPacket(baseAnalysis(), null);
    expect(enriched.usedPacket).toBe(false);
    expect(enriched.warnings.some((w) => /PACKET_INSUFFICIENT/.test(w))).toBe(true);
  });

  it("strips fabricated expert forecasts without sources", () => {
    const cleaned = filterFabricatedHorizonForecasts(baseAnalysis());
    expect(cleaned.horizonNotes?.forecasts?.map((f) => f.id)).toEqual(["f-ok"]);
    expect(cleaned.horizonNotes?.expertPredictions ?? []).toEqual([]);
  });

  it("scores constructive discovery higher than alarming headlines", () => {
    const good = scoreDiscoveryWorldview({
      title: "Open-source reef restoration toolkit reaches peer-reviewed milestone",
      topics: ["science", "climate"],
      discoveryAngle: {
        whyOverlooked: "Outside politics lead set",
        curiosityHook: "Shared measurement",
        positiveOrConstructive: true,
        worldviewExpansion: "Constructive environmental science",
      },
    });
    const bad = scoreDiscoveryWorldview({
      title: "Shocking chaos as markets face apocalypse meltdown",
      topics: ["business"],
    });
    expect(good.constructive).toBe(true);
    expect(good.alarming).toBe(false);
    expect(good.score).toBeGreaterThan(bad.score);
    expect(bad.alarming).toBe(true);
  });

  it("synthetic Senate smuggling packet: before/after briefing understanding lift", () => {
    // Correct event theme for edition-v5 Nvidia lead (Senate testimony / chip
    // smuggling). Fixture is explicitly synthetic — not a persisted live replay.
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
              title:
                "Nvidia executives face Senate questions on AI chip smuggling",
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

    const before = briefingDigest(rssOnly);
    expect(before.significance).not.toMatch(
      /transshipment|falsified end-user|porous|non-U\.S\. suppliers/i,
    );
    expect(before.implications).not.toMatch(/Disagreement:|Watch: How large/i);

    const lifted = liftBriefingFromPacket(rssOnly, syntheticPacket);
    // whatHappened preserves the original event — not replaced by primary excerpt.
    expect(lifted.whatHappened).toMatch(/Senate questions|smuggled|restricted AI chips/i);
    expect(lifted.whatHappened).not.toMatch(/falsified end-user certificates/i);
    expect(lifted.whyItMatters).toMatch(/diversion|smuggl|export|transshipment/i);
    expect(lifted.implications).toMatch(/porous|disputed|Watch next/i);
    expect(lifted.headline).toBeTruthy();
    expect(lifted.whyItMatters).not.toMatch(/\bContext:\s/);

    const after = enrichAnalysisFromPacket(rssOnly, syntheticPacket);
    expect(after.usedPacket).toBe(true);
    expect(after.analysis.warnings.some((w) => /RESEARCH_PACKET_CONSUMED/.test(w))).toBe(
      true,
    );
    expect(after.analysis.headline).toBeTruthy();
    expect(after.analysis.whatHappened).toMatch(/Senate questions|smuggled|restricted AI chips/i);
    expect(after.analysis.layers?.context?.[0] ?? "").toMatch(
      /diversion|smuggl|export/i,
    );
    expect(
      after.analysis.layers?.evidence.some((e) =>
        /transshipment|know-your-customer|smuggl/i.test(e),
      ),
    ).toBe(true);
    const afterGain = `${after.analysis.whyItMatters} ${after.analysis.implications}`;
    expect(afterGain.length).toBeGreaterThan(before.significance.length);
    expect(afterGain).toMatch(/transshipment|porous|diversion|Watch next/i);
  });

  it("following assessment uses packet conflicts", () => {
    const knowledge = buildNarrativeKnowledge("n1", [
      {
        kind: "material_update",
        summary: "Border talks continued without agreement",
        changeKind: "factual_development",
        createdAt: new Date().toISOString(),
      },
    ]);
    const packet = EvidencePacketSchema.parse({
      packetId: "pkt-n",
      eventId: "evt-n",
      createdAt: new Date().toISOString(),
      sufficiency: "partial",
      supportingEvidence: ["New ceasefire proposal filed"],
      conflictingEvidence: ["Prior claim of collapse contradicted by filing"],
      coverageLabel: "partial_research",
    });
    const assessment = assessFollowingFromPacket(
      knowledge,
      {
        clusterId: "c-new",
        title: "Ceasefire proposal filed after border talks",
        topics: ["security", "world"],
        summary: "New filing contradicts earlier collapse narrative",
        globalImportance: 0.8,
      },
      packet,
    );
    expect(assessment.packetBacked).toBe(true);
    expect(assessment.materialChangeKinds).toContain("contradiction");
    expect(assessment.rationale).toMatch(/Packet pkt-n/);
  });
});
