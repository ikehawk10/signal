import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  EvidencePacketSchema,
  StoryAnalysisSchema,
  flagMisleadingHeadline,
  sanitizeReaderProse,
  synthesizeBriefingFromPacket,
} from "@signal/domain";

const here = path.dirname(fileURLToPath(import.meta.url));
const casesPath = path.join(here, "../cases/phase5-editorial.json");
const packetPath = path.join(
  here,
  "../../domain/src/fixtures/nvidia-senate-smuggling-packet.synthetic.json",
);

describe("phase5 editorial intelligence evals (synthetic fixtures)", () => {
  it("loads labeled synthetic cases", () => {
    const cases = JSON.parse(fs.readFileSync(casesPath, "utf8")) as Array<{
      id: string;
      _meta?: { label?: string; notLiveReplay?: boolean };
    }>;
    expect(cases.length).toBeGreaterThanOrEqual(2);
    for (const c of cases) {
      expect(c._meta?.label).toBe("synthetic");
      expect(c._meta?.notLiveReplay).toBe(true);
    }
  });

  it("packet synthesis improves reader understanding vs RSS-only (information gain)", () => {
    const cases = JSON.parse(fs.readFileSync(casesPath, "utf8")) as Array<{
      id: string;
      rssAnalysis: {
        whatHappened: string;
        whyItMatters: string;
        implications: string;
      };
      expectations: {
        minInformationGainTokens: string[];
        forbidAppendOnlyLabels: boolean;
        requireOriginalHeadline: boolean;
        forbidPublisherPrefixedNarrative: boolean;
      };
    }>;
    const c = cases.find((x) => x.id === "nvidia_senate_smuggling_packet_synthesis")!;
    const packet = EvidencePacketSchema.parse(
      JSON.parse(fs.readFileSync(packetPath, "utf8")),
    );
    const rss = StoryAnalysisSchema.parse({
      ...c.rssAnalysis,
      claims: [
        {
          id: "c1",
          text: "Senate pressed Nvidia",
          label: "claim",
          citations: [
            {
              articleId: "a1",
              url: "https://www.reuters.com/technology/nvidia-senate-smuggling",
              publisher: "Reuters",
              title: "Nvidia executives face Senate questions",
            },
          ],
        },
      ],
      framing: {
        tone: "neutral",
        emotionalLanguage: [],
        selectiveEmphasis: [],
        coverageDifferences: [],
        summary: "rss",
        confidence: "low",
        evidence: [],
      },
    });

    const before = `${rss.whatHappened} ${rss.whyItMatters} ${rss.implications}`;
    expect(before.toLowerCase()).not.toContain("post-sale diversion");
    expect(before.toLowerCase()).not.toContain("porous");
    expect(before.toLowerCase()).not.toContain("watch next");

    const after = synthesizeBriefingFromPacket(rss, packet);
    // Information gain lands in why/implications — not by replacing whatHappened.
    const gainBlob = `${after.whyItMatters} ${after.implications}`;
    for (const tok of c.expectations.minInformationGainTokens) {
      expect(gainBlob.toLowerCase()).toContain(tok.toLowerCase());
    }
    expect(after.whatHappened).toMatch(/Senate questions|smuggled|restricted AI chips/i);
    expect(after.whatHappened).not.toMatch(/falsified end-user certificates/i);
    if (c.expectations.forbidAppendOnlyLabels) {
      expect(after.whyItMatters).not.toMatch(/\bContext:\s/);
      expect(after.implications).not.toMatch(/\bDisagreement:\s/);
    }
    if (c.expectations.requireOriginalHeadline) {
      expect(after.headline && after.headline.length).toBeGreaterThan(12);
    }
    if (c.expectations.forbidPublisherPrefixedNarrative) {
      expect(after.whatHappened).not.toMatch(/^Reuters:/);
    }
  });

  it("sanitizes dirty prose artifacts (entities, tables, duplication)", () => {
    const cases = JSON.parse(fs.readFileSync(casesPath, "utf8")) as Array<{
      id: string;
      dirtyProse?: string;
    }>;
    const c = cases.find((x) => x.id === "raw_markup_and_entity_cleanup")!;
    const clean = sanitizeReaderProse(c.dirtyProse!, 500);
    expect(clean).not.toMatch(/&amp;|&hellip;|\|/);
    expect(clean.toLowerCase().split("accelerators reach").length).toBeLessThanOrEqual(2);
    expect(clean.toLowerCase()).toContain("accelerators reach");
    expect(clean).not.toMatch(/^Reuters:/);
  });

  it("misleading_headline regression fixture flags clickbait", () => {
    const fixturePath = path.join(here, "../cases/phase4-regression.json");
    const raw = JSON.parse(fs.readFileSync(fixturePath, "utf8")) as Array<{
      id: string;
      sources: Array<{ title: string; snippet: string }>;
    }>;
    const c = raw.find((x) => x.id === "misleading_headline")!;
    const result = flagMisleadingHeadline({
      headline: c.sources[0]!.title,
      body: c.sources[0]!.snippet,
    });
    expect(result.flagged).toBe(true);
  });
});
