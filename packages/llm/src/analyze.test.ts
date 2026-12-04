import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { EvidencePacketSchema, StoryAnalysisSchema } from "@signal/domain";
import { heuristicAnalyze, packetGroundingSources } from "./analyze.js";

/** Synthetic Senate chip-smuggling packet — not a live edition-v5 replay. */
const syntheticPacket = EvidencePacketSchema.parse(
  JSON.parse(
    readFileSync(
      path.join(
        path.dirname(fileURLToPath(import.meta.url)),
        "../../domain/src/fixtures/nvidia-senate-smuggling-packet.synthetic.json",
      ),
      "utf8",
    ),
  ),
);

describe("llm analyze", () => {
  const input = {
    clusterTitle: "Central banks hold rates",
    topics: ["business"],
    sources: [
      {
        articleId: "a1",
        url: "https://www.reuters.com/fixture/central-banks-hold-rates",
        title: "Major central banks hold interest rates steady as inflation cools",
        snippet: "Officials signaled patience after fresh data showed consumer prices easing.",
        publisher: "Reuters",
      },
      {
        articleId: "a2",
        url: "https://apnews.com/fixture/central-banks-hold",
        title: "Central banks keep rates unchanged amid cooling inflation",
        snippet: "Policy makers left benchmarks unchanged.",
        publisher: "Associated Press",
      },
    ],
  };

  it("produces schema-valid heuristic analysis with grounded citations", () => {
    const { analysis, stages } = heuristicAnalyze(input);
    const parsed = StoryAnalysisSchema.parse(analysis);
    expect(parsed.claims.some((c) => c.label === "fact")).toBe(true);
    for (const claim of parsed.claims) {
      for (const c of claim.citations) {
        expect(input.sources.map((s) => s.url)).toContain(c.url);
      }
    }
    expect(parsed.sourceLeans[0]?.lean).not.toBeUndefined();
    expect(stages.length).toBeGreaterThanOrEqual(8);
    expect(parsed.analysisPass).toBe("single_pass_heuristic");
    expect(stages.every((s) => s.execution === "single_pass_checklist")).toBe(true);
    expect(parsed.evidenceIntegrity?.groundedClaimCount).toBeGreaterThan(0);
    expect(parsed.warnings.some((w) => /DEGRADED/i.test(w))).toBe(true);
  });

  it("consumes synthetic Senate smuggling packet into heuristic briefing layers", () => {
    const without = heuristicAnalyze({
      clusterTitle:
        "Nvidia executives face Senate questions on AI chip smuggling",
      topics: ["technology", "security"],
      sources: [
        {
          articleId: "a1",
          url: "https://www.reuters.com/technology/nvidia-senate-smuggling",
          title:
            "Nvidia executives face Senate questions on AI chip smuggling",
          snippet:
            "Lawmakers pressed company leaders on diversion of restricted accelerators.",
          publisher: "Reuters",
        },
      ],
    });
    const withPacket = heuristicAnalyze({
      clusterTitle:
        "Nvidia executives face Senate questions on AI chip smuggling",
      topics: ["technology", "security"],
      sources: [
        {
          articleId: "a1",
          url: "https://www.reuters.com/technology/nvidia-senate-smuggling",
          title:
            "Nvidia executives face Senate questions on AI chip smuggling",
          snippet:
            "Lawmakers pressed company leaders on diversion of restricted accelerators.",
          publisher: "Reuters",
        },
      ],
      evidencePacket: syntheticPacket,
    });

    expect(without.analysis.warnings.some((w) => /PACKET_INSUFFICIENT/.test(w))).toBe(
      true,
    );
    expect(
      withPacket.analysis.warnings.some((w) => /RESEARCH_PACKET_CONSUMED/.test(w)),
    ).toBe(true);
    expect(withPacket.analysis.layers?.context?.[0] ?? "").toMatch(
      /diversion|smuggl|export/i,
    );
    expect(
      (withPacket.analysis.whyItMatters + withPacket.analysis.implications).length,
    ).toBeGreaterThan(
      (without.analysis.whyItMatters + without.analysis.implications).length,
    );
    expect(packetGroundingSources(syntheticPacket).map((s) => s.url)).toContain(
      syntheticPacket.documents[0]!.url,
    );
  });

  it("rejects malformed llm-shaped payloads via zod", () => {
    expect(() =>
      StoryAnalysisSchema.parse({
        whatHappened: "x",
        // missing required fields
      }),
    ).toThrow();
  });
});
