import { describe, expect, it } from "vitest";
import {
  heuristicFraming,
  lookupSourceLean,
  separateMediaIntelligence,
} from "./media-intelligence.js";

describe("source lean documentation policy", () => {
  it("returns documented lean for known publishers including short registry labels", () => {
    expect(lookupSourceLean("NPR").documented).toBe(true);
    expect(lookupSourceLean("NPR").lean).toBe("center_left");
    expect(lookupSourceLean("BBC").lean).toBe("center");
    expect(lookupSourceLean("Wall Street Journal").lean).toBe("center_right");
    expect(lookupSourceLean("Fox News").lean).toBe("center_right");
    expect(lookupSourceLean("New York Times").documented).toBe(true);
  });

  it("returns unknown + undocumented when evidence is insufficient", () => {
    const aj = lookupSourceLean("Al Jazeera");
    expect(aj.lean).toBe("unknown");
    expect(aj.documented).toBe(false);
    expect(aj.evidence).toEqual([]);

    const obscure = lookupSourceLean("Obscure Local Gazette");
    expect(obscure.lean).toBe("unknown");
    expect(obscure.documented).toBe(false);
  });

  it("never treats lean as reliability", () => {
    const npr = lookupSourceLean("NPR");
    expect(npr.reliabilityNote.toLowerCase()).toMatch(/not a proxy for factual reliability/);
  });
});

describe("separateMediaIntelligence", () => {
  it("keeps orientation, framing, disagreement, and evidence quality distinct", () => {
    const framing = heuristicFraming([
      {
        publisher: "Reuters",
        title: "Central bank holds rates",
        snippet: "Committee voted to maintain the target range.",
      },
      {
        publisher: "The Guardian",
        title: "Shocking crisis as rates stay high",
        snippet: "Households face crisis conditions.",
      },
    ]);
    const separated = separateMediaIntelligence({
      framing,
      sourceLeans: [
        lookupSourceLean("Reuters"),
        lookupSourceLean("The Guardian"),
      ],
      disagreementLines: ["Outlets disagree on household impact severity"],
      evidenceSufficiency: "partial",
    });
    expect(separated.orientation.every((o) => o.lean !== undefined)).toBe(true);
    expect(separated.framing.tone).toBeTruthy();
    expect(separated.factualDisagreement[0]).toMatch(/disagree/i);
    expect(separated.evidenceQuality.some((q) => /sufficiency/i.test(q))).toBe(true);
    expect(separated.caveats.some((c) => /orientation/i.test(c))).toBe(true);
  });
});
