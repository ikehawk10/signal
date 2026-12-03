import { describe, expect, it } from "vitest";
import { verifyClaimsAgainstSources, quoteSpanIsVerbatim } from "./evidence-verify.js";

describe("evidence verification", () => {
  const sources = [
    {
      articleId: "a1",
      url: "https://www.reuters.com/fixture/rates",
      publisher: "Reuters",
      title: "Central banks hold interest rates steady",
      snippet: "Officials signaled patience after inflation cooled for a third month.",
    },
  ];

  it("accepts grounded verbatim spans", () => {
    expect(
      quoteSpanIsVerbatim("inflation cooled for a third month", sources[0]!.snippet),
    ).toBe(true);
  });

  it("flags invented quote spans", () => {
    const report = verifyClaimsAgainstSources({
      sources,
      claims: [
        {
          id: "c1",
          text: "Central banks hold interest rates steady",
          label: "fact",
          citations: [
            {
              articleId: "a1",
              url: sources[0]!.url,
              publisher: "Reuters",
              quoteSpan: "The moon is made of cheese according to officials",
            },
          ],
          contradictedBy: [],
        },
      ],
    });
    expect(report.inventedQuoteSuspects.length).toBeGreaterThan(0);
    expect(report.claims[0]!.verbatimSpanOk).toBe(false);
    expect(report.caveat.toLowerCase()).toContain("do not guarantee");
  });

  it("marks unsupported material facts", () => {
    const report = verifyClaimsAgainstSources({
      sources,
      claims: [
        {
          id: "c2",
          text: "Martian colonies declared independence from Earth governments overnight",
          label: "fact",
          citations: [
            {
              articleId: "a1",
              url: sources[0]!.url,
              publisher: "Reuters",
            },
          ],
          contradictedBy: [],
        },
      ],
    });
    expect(report.materialUnsupported.length).toBeGreaterThan(0);
    expect(["insufficient", "irrelevant"]).toContain(
      report.claims[0]!.semanticSupport,
    );
  });
});
