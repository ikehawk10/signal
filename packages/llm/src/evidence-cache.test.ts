import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { EvidencePacketSchema } from "@signal/domain";
import { hashEvidencePacketForInferenceCache } from "./evidence-cache.js";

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

describe("hashEvidencePacketForInferenceCache", () => {
  it("is stable for identical packets and research config", () => {
    const cfg = {
      providerId: "tavily" as const,
      searchEnabled: true,
      searchLimitUsd: 1,
      workflowVersion: "phase4-v1",
    };
    expect(hashEvidencePacketForInferenceCache(syntheticPacket, cfg)).toBe(
      hashEvidencePacketForInferenceCache(syntheticPacket, cfg),
    );
  });

  it("invalidates when an excerpt changes even if packetId and document count stay the same", () => {
    const cfg = {
      providerId: "tavily" as const,
      searchEnabled: true,
      searchLimitUsd: 1,
    };
    const baseline = hashEvidencePacketForInferenceCache(syntheticPacket, cfg);
    const mutated = EvidencePacketSchema.parse({
      ...syntheticPacket,
      excerpts: syntheticPacket.excerpts.map((e, i) =>
        i === 0
          ? {
              ...e,
              text: `${e.text} NEW MATERIAL FACT about diversion scale.`,
            }
          : e,
      ),
    });
    expect(mutated.packetId).toBe(syntheticPacket.packetId);
    expect(mutated.documents.length).toBe(syntheticPacket.documents.length);
    expect(hashEvidencePacketForInferenceCache(mutated, cfg)).not.toBe(baseline);
  });

  it("invalidates when research provider configuration changes", () => {
    const a = hashEvidencePacketForInferenceCache(syntheticPacket, {
      providerId: "tavily",
      searchEnabled: true,
      searchLimitUsd: 1,
    });
    const b = hashEvidencePacketForInferenceCache(syntheticPacket, {
      providerId: "exa",
      searchEnabled: true,
      searchLimitUsd: 1,
    });
    expect(a).not.toBe(b);
  });
});
