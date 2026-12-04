import { describe, expect, it } from "vitest";
import { EvidencePacketSchema } from "@signal/domain";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ANALYZE_PROMPT_VERSION } from "./config.js";
import { buildCompactAnalyzeSystem, buildCompactAnalyzeUser } from "./prompts.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const nvidiaPacket = EvidencePacketSchema.parse(
  JSON.parse(
    readFileSync(
      path.join(
        here,
        "../../domain/src/fixtures/nvidia-research-packet.v5.json",
      ),
      "utf8",
    ),
  ),
);

describe("packet-aware analyze prompts", () => {
  it("embeds researched evidence packet content for Nvidia-like leads", () => {
    const system = buildCompactAnalyzeSystem("standard");
    expect(system).toContain(ANALYZE_PROMPT_VERSION);
    expect(system).toMatch(/EVIDENCE_PACKET|researched packet/i);

    const user = buildCompactAnalyzeUser({
      clusterTitle: "Chipmakers race to expand AI fabrication capacity",
      topics: ["technology", "business"],
      sources: [
        {
          articleId: "a1",
          url: "https://www.theguardian.com/technology/nvidia-ai-fab",
          title: "Chipmakers race to expand AI fabrication capacity",
          snippet:
            "Leading foundries outlined multi-year investment plans for advanced packaging.",
          publisher: "The Guardian",
        },
      ],
      allowedUrls: [
        "https://www.theguardian.com/technology/nvidia-ai-fab",
        ...nvidiaPacket.documents.map((d) => d.url),
      ],
      evidencePacket: nvidiaPacket,
      depth: "standard",
    });

    expect(user).toContain("EVIDENCE_PACKET");
    expect(user).toMatch(/CoWoS|advanced packaging|power delivery/i);
    expect(user).toMatch(/overbuild|power-grid|bottleneck/i);
    expect(user).toContain(nvidiaPacket.packetId);
    expect(user).not.toMatch(/EVIDENCE_PACKET: none/);
  });

  it("states when no packet is available so models do not invent research", () => {
    const user = buildCompactAnalyzeUser({
      clusterTitle: "Chipmakers race to expand AI fabrication capacity",
      topics: ["technology"],
      sources: [
        {
          articleId: "a1",
          url: "https://example.com/chips",
          title: "Chipmakers race to expand AI fabrication capacity",
          snippet: "Foundries outline investment plans.",
          publisher: "Example",
        },
      ],
      allowedUrls: ["https://example.com/chips"],
      evidencePacket: null,
    });
    expect(user).toMatch(/EVIDENCE_PACKET: none/i);
  });
});
