import { describe, expect, it } from "vitest";
import { mergeClusterSignificance } from "./research-stores.js";

/**
 * Consecutive edition builds must preserve durable narrative/event/legacy
 * identity when ranking data is rewritten into significanceJson.
 */
describe("consecutive edition identity survival", () => {
  it("keeps identity through two ranking overwrites that previously clobbered keys", () => {
    const seeded = {
      durableNarrativeKey: "nar_border_conflict",
      durableEventKey: "evt_border_conflict",
      legacyDayScopedKey: "legacy_2026-03-01_border",
    };

    // Edition build #1 — former bug: set({ significanceJson: ranking }).
    const afterEdition1 = mergeClusterSignificance(seeded, {
      experience: "briefing",
      rank: 1,
      score: 0.91,
      reasons: ["high global importance"],
    });

    expect(afterEdition1.durableNarrativeKey).toBe("nar_border_conflict");
    expect(afterEdition1.durableEventKey).toBe("evt_border_conflict");
    expect(afterEdition1.legacyDayScopedKey).toBe("legacy_2026-03-01_border");
    expect(afterEdition1.ranking).toMatchObject({ rank: 1, experience: "briefing" });

    // Edition build #2 — new cluster ranking, same durable identity.
    const afterEdition2 = mergeClusterSignificance(afterEdition1, {
      experience: "horizon",
      rank: 3,
      score: 0.77,
      reasons: ["structural trend"],
    });

    expect(afterEdition2.durableNarrativeKey).toBe("nar_border_conflict");
    expect(afterEdition2.durableEventKey).toBe("evt_border_conflict");
    expect(afterEdition2.legacyDayScopedKey).toBe("legacy_2026-03-01_border");
    expect(afterEdition2.ranking).toMatchObject({ rank: 3, experience: "horizon" });
    // Prior edition ranking object is replaced; identity fields are not.
    expect(
      (afterEdition2.ranking as { experience: string }).experience,
    ).toBe("horizon");
  });
});
