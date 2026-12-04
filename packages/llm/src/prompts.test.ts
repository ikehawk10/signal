import { describe, expect, it } from "vitest";
import { EvidencePacketSchema } from "@signal/domain";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ANALYZE_PROMPT_VERSION } from "./config.js";
import { buildCompactAnalyzeSystem, buildCompactAnalyzeUser } from "./prompts.js";

const here = path.dirname(fileURLToPath(import.meta.url));
/** Synthetic packet — not a live edition-v5 replay. */
const syntheticPacket = EvidencePacketSchema.parse(
  JSON.parse(
    readFileSync(
      path.join(
        here,
        "../../domain/src/fixtures/nvidia-senate-smuggling-packet.synthetic.json",
      ),
      "utf8",
    ),
  ),
);

describe("packet-aware analyze prompts", () => {
  it("embeds researched evidence packet content for Senate chip-smuggling leads", () => {
    const system = buildCompactAnalyzeSystem("standard");
    expect(system).toContain(ANALYZE_PROMPT_VERSION);
    expect(system).toMatch(/EVIDENCE_PACKET|researched packet/i);

    const user = buildCompactAnalyzeUser({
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
      allowedUrls: [
        "https://www.reuters.com/technology/nvidia-senate-smuggling",
        ...syntheticPacket.documents.map((d) => d.url),
      ],
      evidencePacket: syntheticPacket,
      depth: "standard",
    });

    expect(user).toContain("EVIDENCE_PACKET");
    expect(user).toMatch(/smuggl|transshipment|export control|diversion/i);
    expect(user).toMatch(/porous|non-U\.S\. suppliers|disputed/i);
    expect(user).toContain(syntheticPacket.packetId);
    expect(user).not.toMatch(/EVIDENCE_PACKET: none/);
  });

  it("states when no packet is available so models do not invent research", () => {
    const user = buildCompactAnalyzeUser({
      clusterTitle:
        "Nvidia executives face Senate questions on AI chip smuggling",
      topics: ["technology"],
      sources: [
        {
          articleId: "a1",
          url: "https://example.com/chips",
          title:
            "Nvidia executives face Senate questions on AI chip smuggling",
          snippet: "Lawmakers pressed executives on diversion risks.",
          publisher: "Example",
        },
      ],
      allowedUrls: ["https://example.com/chips"],
      evidencePacket: null,
    });
    expect(user).toMatch(/EVIDENCE_PACKET: none/i);
  });
});
