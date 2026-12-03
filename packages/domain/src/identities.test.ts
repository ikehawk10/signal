import { describe, expect, it } from "vitest";
import {
  durableEventId,
  durableForecastId,
  durableNarrativeId,
  durableSourceId,
  durableTrendId,
} from "./identities.js";

describe("durable identities", () => {
  it("is stable for the same event inputs across publication days", () => {
    const a = durableEventId({
      canonicalTitle: "Central banks hold rates",
      primaryUrl: "https://www.reuters.com/world/rates?utm_source=x",
      firstSeenDay: "2026-12-02",
    });
    const b = durableEventId({
      canonicalTitle: "Central banks hold rates",
      primaryUrl: "https://www.reuters.com/world/rates",
      firstSeenDay: "2026-12-05",
    });
    expect(a).toBe(b);
    expect(a.startsWith("evt_")).toBe(true);
  });

  it("namespaces narrative / trend / forecast / source ids", () => {
    expect(durableNarrativeId({ topicKey: "rates", entityKeys: ["fed"] }).startsWith("nar_")).toBe(
      true,
    );
    expect(durableTrendId({ theme: "inflation-cooling", windowDays: 30 }).startsWith("trd_")).toBe(
      true,
    );
    expect(
      durableForecastId({
        text: "Cuts possible later this year",
        attribution: "desk analysts",
      }).startsWith("fc_"),
    ).toBe(true);
    expect(
      durableSourceId({ publisher: "Reuters World RSS" }).startsWith("src_"),
    ).toBe(true);
  });
});
