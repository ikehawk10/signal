import { describe, expect, it } from "vitest";
import { EvidencePacketSchema } from "./phase4/evidence-packet.js";
import {
  candidateToPrimaryDocument,
  discoverPrimary,
  filterPrimaryCandidatesForEvent,
  isPrimaryLiveEnabled,
} from "./primary-sources.js";
import { partitionWarnings } from "./trust.js";

/**
 * Regression: live editions must never absorb synthetic fixture evidence, and
 * routine registry/ingest diagnostics stay off the reader surface.
 */
describe("live / fixture isolation regressions", () => {
  it("live mode without SIGNAL_PRIMARY_LIVE must not treat fixtures as attachable", async () => {
    expect(isPrimaryLiveEnabled({ SIGNAL_PRIMARY_LIVE: undefined })).toBe(
      false,
    );
    const { candidates } = await discoverPrimary("federal_reserve", {
      mode: "fixture",
    });
    expect(candidates.every((c) => c.isFixture)).toBe(true);
    // Live attach path filters isFixture candidates even if discover was forced.
    const liveSafe = candidates.filter((c) => !c.isFixture);
    expect(liveSafe).toEqual([]);
  });

  it("fixture primary docs retain isFixture when mapped into packets", async () => {
    const { candidates } = await discoverPrimary("sec_edgar", {
      mode: "fixture",
    });
    const docs = candidates.map((c) => candidateToPrimaryDocument(c));
    const packet = EvidencePacketSchema.parse({
      packetId: "pkt_iso_1",
      eventId: "evt_iso_1",
      createdAt: new Date().toISOString(),
      documents: docs,
      coverageLabel: "fixture",
      primarySourceCoverage: true,
      sufficiency: "partial",
    });
    expect(packet.documents.every((d) => d.isFixture === true)).toBe(true);

    // Live packet merge policy: drop fixture docs.
    const liveDocs = packet.documents.filter((d) => !d.isFixture);
    expect(liveDocs).toHaveLength(0);
  });

  it("unrelated primary candidates fail event relevance gate", async () => {
    const fed = (
      await discoverPrimary("federal_reserve", { mode: "fixture" })
    ).candidates[0]!;
    const { accepted, warnings } = filterPrimaryCandidatesForEvent([fed], {
      title: "Senate advances unrelated housing bill",
      summary: "Lawmakers debated housing subsidies.",
      topics: ["politics_policy", "economics"],
      entities: ["Senate"],
    });
    // Topic overlap alone is insufficient without event-specific tokens.
    expect(accepted).toHaveLength(0);
    expect(warnings.some((w) => /PRIMARY_RELEVANCE/i.test(w))).toBe(true);
  });

  it("shared institution tokens alone never clear primary relevance", async () => {
    const fed = (
      await discoverPrimary("federal_reserve", { mode: "fixture" })
    ).candidates[0]!;
    // Same institution, different subject — only FOMC/Fed overlap.
    const { accepted } = filterPrimaryCandidatesForEvent([fed], {
      title: "FOMC signals separate discussion on digital dollar research",
      summary: "Governors reviewed exploratory CBDC workstreams.",
      entities: ["FOMC", "Federal Reserve"],
      topics: ["economics"],
    });
    expect(accepted).toHaveLength(0);
  });

  it("reader partition hides registry/ingest ops noise", () => {
    const { consumer } = partitionWarnings([
      "Registry sync: inserted=3 updated=0 safetyDisabled=1 newlyEnabled=0",
      "Authoritative safety disable applied to reuters-world (stale DB enabled flag cleared).",
      "AI processing prohibited for Example Corp — stored title/URL only.",
      "DEGRADED: heuristic analysis labeled for consumers",
    ]);
    expect(consumer.join(" ")).not.toMatch(
      /Registry sync|Authoritative safety|AI processing prohibited/i,
    );
    expect(consumer.some((w) => /DEGRADED|heuristic/i.test(w))).toBe(true);
  });
});
