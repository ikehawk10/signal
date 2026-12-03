import { describe, expect, it } from "vitest";
import {
  analyzePrimaryCandidateRelevance,
  buildPrimaryOnlyEvidencePacket,
  candidateToPrimaryDocument,
  createPrimaryConnectorAdapter,
  discoverAllPrimary,
  discoverPrimary,
  filterPrimaryCandidatesForEvent,
  interpretPrimaryDocument,
  isPrimaryCandidateRelevantForEvent,
  isPrimaryLiveEnabled,
  parseFeedItems,
  PRIMARY_CONNECTOR_CATALOG,
  primaryConnectorsForTopics,
  primaryOnlyPacketId,
  scorePrimaryCandidateForEvent,
} from "./primary-sources.js";
import { DiscoveryCandidateSchema } from "./phase4/discovery.js";

describe("primary-source connectors", () => {
  it("catalog prioritizes a small solid set", () => {
    expect(PRIMARY_CONNECTOR_CATALOG.length).toBe(4);
    expect(PRIMARY_CONNECTOR_CATALOG.map((c) => c.id).sort()).toEqual([
      "arxiv",
      "congress_gov",
      "federal_reserve",
      "sec_edgar",
    ]);
  });

  it("fixture discover never invents empty catalogs", async () => {
    const result = await discoverPrimary("arxiv", { mode: "fixture", limit: 2 });
    expect(result.mode).toBe("fixture");
    expect(result.costUsd).toBe(0);
    expect(result.candidates.length).toBeGreaterThan(0);
    expect(result.candidates[0]!.isFixture).toBe(true);
    expect(result.candidates[0]!.provenance?.adapter).toBe("primary_connector");
    expect(result.warnings.some((w) => /FIXTURE_MODE|caveat|Primary/i.test(w))).toBe(
      true,
    );
  });

  it("discoverAllPrimary aggregates fixture connectors", async () => {
    const all = await discoverAllPrimary({ mode: "fixture", limitPerConnector: 1 });
    expect(all.candidates.length).toBe(4);
    expect(all.primaryDocumentCount).toBe(4);
    expect(all.warnings.length).toBeGreaterThan(0);
  });

  it("adapter refuses paid allowPaid path", async () => {
    const adapter = createPrimaryConnectorAdapter("federal_reserve", {
      defaultMode: "fixture",
    });
    expect(adapter.kind).toBe("primary_connector");
    const paid = await adapter.discover({ allowPaid: true, limit: 2 });
    expect(paid.candidates).toEqual([]);
    expect(paid.warnings[0]).toMatch(/REFUSED_PAID/);
  });

  it("maps candidates to primary EvidenceDocuments", async () => {
    const { candidates } = await discoverPrimary("sec_edgar", { mode: "fixture" });
    const doc = candidateToPrimaryDocument(candidates[0]!);
    expect(doc.sourceClass).toBe("primary");
    const interp = interpretPrimaryDocument(doc);
    expect(interp.caveat).toMatch(/not open-world/i);
    expect(interp.attribution).toMatch(/Securities and Exchange/i);
  });

  it("parses RSS/Atom without inventing missing titles", () => {
    const xml = `<?xml version="1.0"?>
      <rss><channel>
        <item>
          <title>Official release</title>
          <link>https://example.gov/a</link>
          <description>Body excerpt</description>
          <pubDate>Mon, 01 Jan 2024 12:00:00 GMT</pubDate>
        </item>
        <item><description>orphan</description></item>
      </channel></rss>`;
    const items = parseFeedItems(xml);
    expect(items).toHaveLength(1);
    expect(items[0]!.title).toBe("Official release");
    expect(items[0]!.link).toBe("https://example.gov/a");
  });

  it("health check succeeds in fixture mode", async () => {
    const adapter = createPrimaryConnectorAdapter("congress_gov");
    const health = await adapter.health();
    expect(health.ok).toBe(true);
    expect(health.articlesReturned).toBeGreaterThan(0);
  });

  it("maps topics to connectors without inventing catch-alls", () => {
    expect(primaryConnectorsForTopics(["economics", "rates"])).toContain(
      "federal_reserve",
    );
    expect(primaryConnectorsForTopics(["business"])).toContain("sec_edgar");
    expect(primaryConnectorsForTopics(["technology", "ai"])).toContain("arxiv");
    expect(primaryConnectorsForTopics(["politics"])).toContain("congress_gov");
    expect(primaryConnectorsForTopics(["sports", "local"])).toEqual([]);
  });

  it("live fetch failure does not silently substitute fixtures", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response("gone", { status: 503 })) as typeof fetch;
    try {
      const result = await discoverPrimary("federal_reserve", {
        mode: "live",
        limit: 2,
      });
      expect(result.mode).toBe("live");
      expect(result.candidates).toEqual([]);
      expect(result.candidates.every((c) => !c.isFixture)).toBe(true);
      expect(result.warnings.some((w) => /LIVE_FETCH_FAILED/i.test(w))).toBe(
        true,
      );
      expect(result.warnings.some((w) => /no fixture substitute/i.test(w))).toBe(
        true,
      );
      expect(result.warnings.some((w) => /falling back to fixtures/i.test(w))).toBe(
        false,
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("discoverAllPrimary reports failed live connectors explicitly", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      throw new Error("network down");
    }) as typeof fetch;
    try {
      const all = await discoverAllPrimary({
        mode: "live",
        ids: ["arxiv"],
        limitPerConnector: 1,
      });
      expect(all.candidates).toEqual([]);
      expect(all.failedConnectors).toContain("arxiv");
      expect(
        all.warnings.some((w) => /CONNECTOR_FAILED:arxiv/i.test(w)),
      ).toBe(true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("isPrimaryLiveEnabled accepts true/yes/on, not only 1", () => {
    expect(isPrimaryLiveEnabled({ SIGNAL_PRIMARY_LIVE: "1" })).toBe(true);
    expect(isPrimaryLiveEnabled({ SIGNAL_PRIMARY_LIVE: "true" })).toBe(true);
    expect(isPrimaryLiveEnabled({ SIGNAL_PRIMARY_LIVE: "yes" })).toBe(true);
    expect(isPrimaryLiveEnabled({ SIGNAL_PRIMARY_LIVE: "on" })).toBe(true);
    expect(isPrimaryLiveEnabled({ SIGNAL_PRIMARY_LIVE: "" })).toBe(false);
    expect(isPrimaryLiveEnabled({})).toBe(false);
  });

  it("preserves isFixture on primary EvidenceDocuments", async () => {
    const { candidates } = await discoverPrimary("federal_reserve", {
      mode: "fixture",
    });
    const doc = candidateToPrimaryDocument(candidates[0]!);
    expect(doc.isFixture).toBe(true);
    expect(doc.sourceClass).toBe("primary");
  });

  it("requires event-specific relevance before attaching primary docs", async () => {
    const { candidates } = await discoverPrimary("federal_reserve", {
      mode: "fixture",
    });
    const fed = candidates[0]!;
    const related = filterPrimaryCandidatesForEvent([fed], {
      title: "Federal Reserve holds rates after FOMC meeting",
      summary: "The Fed kept the federal funds target range unchanged.",
      entities: ["Federal Reserve", "FOMC"],
      topics: ["economics"],
    });
    expect(related.accepted).toHaveLength(1);

    const unrelated = filterPrimaryCandidatesForEvent([fed], {
      title: "Eurozone factory PMI rises on export rebound",
      summary: "Manufacturing output improved across the currency bloc.",
      entities: ["Eurozone"],
      topics: ["economics"],
    });
    expect(unrelated.accepted).toHaveLength(0);
    expect(unrelated.warnings.some((w) => /PRIMARY_RELEVANCE/i.test(w))).toBe(
      true,
    );
    const relatedScore = analyzePrimaryCandidateRelevance(fed, {
      title: "Federal Reserve holds rates after FOMC meeting",
      summary: "The Fed kept the federal funds target range unchanged.",
      entities: ["Federal Reserve", "FOMC"],
    });
    const unrelatedScore = analyzePrimaryCandidateRelevance(fed, {
      title: "Eurozone factory PMI rises on export rebound",
      summary: "Manufacturing output improved across the currency bloc.",
    });
    expect(relatedScore.contentOverlap).toBeGreaterThan(
      unrelatedScore.contentOverlap,
    );
    expect(relatedScore.score).toBeGreaterThan(unrelatedScore.score);
    expect(scorePrimaryCandidateForEvent(fed, {
      title: "Federal Reserve holds rates after FOMC meeting",
      summary: "The Fed kept the federal funds target range unchanged.",
    })).toBeGreaterThan(0);
  });

  it("does not accept a different Fed decision that only shares FOMC/institution terms", () => {
    const otherDecision = DiscoveryCandidateSchema.parse({
      externalId: "fed-other-decision",
      url: "https://www.federalreserve.gov/newsevents/pressreleases/monetary20240320a.htm",
      title: "FOMC announces balance-sheet runoff pace adjustment",
      snippet:
        "The Federal Open Market Committee will slow Treasury runoff and revise reinvestment caps.",
      publisher: "Federal Reserve",
      sourceId: "primary:federal_reserve",
      retrievedAt: new Date().toISOString(),
      language: "en",
      coverageMode: "excerpt",
      topics: ["economics"],
      isFixture: true,
      provenance: {
        adapter: "primary_connector",
        rawRef: "https://www.federalreserve.gov/feeds/press_all.xml",
      },
    });

    // Event is about holding the funds rate — not QT/runoff.
    const event = {
      title: "Federal Reserve holds rates after FOMC meeting",
      summary: "Officials maintained the target range for the federal funds rate.",
      entities: ["FOMC", "Federal Reserve"],
      topics: ["economics"],
    };

    const breakdown = analyzePrimaryCandidateRelevance(otherDecision, event);
    expect(breakdown.institutionOverlap).toBeGreaterThan(0);
    expect(breakdown.contentOverlap).toBeLessThan(2);
    expect(isPrimaryCandidateRelevantForEvent(otherDecision, event)).toBe(
      false,
    );

    const institutionOnly = DiscoveryCandidateSchema.parse({
      ...otherDecision,
      externalId: "fed-institution-only",
      title: "FOMC statement",
      snippet: "Federal Reserve press release from the Committee.",
    });
    expect(
      isPrimaryCandidateRelevantForEvent(institutionOnly, {
        title: "FOMC officials meet in Washington",
        entities: ["FOMC"],
        topics: ["economics"],
      }),
    ).toBe(false);

    const { accepted } = filterPrimaryCandidatesForEvent(
      [otherDecision, institutionOnly],
      event,
    );
    expect(accepted).toEqual([]);
  });

  it("primary-only packets are keyed by durable event identity, not connector set", async () => {
    const { candidates } = await discoverPrimary("federal_reserve", {
      mode: "fixture",
    });
    const docs = candidates.map((c) => candidateToPrimaryDocument(c));
    const a = buildPrimaryOnlyEvidencePacket({
      durableEventKey: "evt_rates_hold_2024",
      documents: docs,
      coverageLabel: "fixture",
    });
    const b = buildPrimaryOnlyEvidencePacket({
      durableEventKey: "evt_unrelated_housing_2024",
      documents: docs,
      coverageLabel: "fixture",
    });
    expect(a.eventId).toBe("evt_rates_hold_2024");
    expect(b.eventId).toBe("evt_unrelated_housing_2024");
    expect(a.durableEventKey).toBe("evt_rates_hold_2024");
    expect(a.packetId).toBe(primaryOnlyPacketId("evt_rates_hold_2024"));
    expect(a.packetId).not.toBe(b.packetId);
    expect(a.packetId).not.toMatch(/primary_enrichment/);
    expect(a.eventId).not.toBe("primary_enrichment");
  });
});
