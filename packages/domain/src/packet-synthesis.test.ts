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

const nvidiaPacket = EvidencePacketSchema.parse(
  JSON.parse(
    readFileSync(
      path.join(
        path.dirname(fileURLToPath(import.meta.url)),
        "fixtures/nvidia-research-packet.v5.json",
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

  it("Nvidia saved evidence: before/after briefing understanding lift", () => {
    const rssOnly = StoryAnalysisSchema.parse({
      whatHappened:
        "Leading foundries outlined multi-year investment plans for advanced packaging and power delivery due to demand for training clusters.",
      whyItMatters:
        "AI chip supply shapes who can train frontier models and at what cost.",
      implications: "Watch foundry capex and customer allocation updates.",
      claims: [
        {
          id: "c1",
          text: "Foundries expanding AI packaging capacity",
          label: "claim",
          citations: [
            {
              articleId: "a1",
              url: "https://www.theguardian.com/technology/nvidia-ai-fab",
              publisher: "The Guardian",
              title: "Chipmakers race to expand AI fabrication capacity",
            },
          ],
        },
      ],
      framing: {
        tone: "neutral",
        emotionalLanguage: [],
        selectiveEmphasis: [],
        coverageDifferences: [],
        summary: "Capacity race framing.",
        confidence: "low",
        evidence: [],
      },
    });

    const before = briefingDigest(rssOnly);
    expect(before.significance).not.toMatch(/CoWoS|substrate|power-grid|overbuild/i);
    expect(before.implications).not.toMatch(/Disagreement:|Watch: Will packaging/i);

    const lifted = liftBriefingFromPacket(rssOnly, nvidiaPacket);
    expect(lifted.whyItMatters).toMatch(/packaging|substrate|constraint|2023/i);
    expect(lifted.implications).toMatch(/overbuild|power-grid|Watch:/i);

    const after = enrichAnalysisFromPacket(rssOnly, nvidiaPacket);
    expect(after.usedPacket).toBe(true);
    expect(after.analysis.warnings.some((w) => /RESEARCH_PACKET_CONSUMED/.test(w))).toBe(
      true,
    );
    expect(after.analysis.layers?.context?.[0] ?? "").toMatch(/packaging|constraint/i);
    expect(after.analysis.layers?.evidence.some((e) => /CoWoS|NVIDIA/i.test(e))).toBe(
      true,
    );
    expect(after.analysis.whyItMatters.length).toBeGreaterThan(
      before.significance.length,
    );
    // Reader-visible delta: mechanism + disagreement + concrete watchpoint.
    expect(after.analysis.whyItMatters + after.analysis.implications).toMatch(
      /CoWoS|substrate|overbuild|power-grid|packaging expansions/i,
    );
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
