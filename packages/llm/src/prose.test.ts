import { describe, expect, it } from "vitest";
import { StoryAnalysisSchema } from "@signal/domain";
import { analyzeStory, heuristicAnalyze } from "./analyze.js";
import {
  cleanNarrativeProse,
  quoteSpanInCorpus,
  stripUngroundedQuoteSpans,
  summarizeFromSources,
} from "./prose.js";

describe("narrative truncation hygiene", () => {
  it("does not leave ellipsis artifacts in cleaned prose", () => {
    const long =
      "Officials signaled patience after fresh data showed consumer prices easing for a third consecutive month amid market speculation about ";
    const cleaned = cleanNarrativeProse(long + long + long, 160);
    expect(cleaned.includes("…")).toBe(false);
    expect(cleaned.endsWith("...")).toBe(false);
    expect(cleaned.length).toBeLessThanOrEqual(160);
  });

  it("summarizeFromSources avoids title+snippet dump with truncation marks", () => {
    const summary = summarizeFromSources(
      "Central banks hold rates",
      "Officials signaled patience after data showed consumer prices easing for a third month while traders debated whether further cuts would arrive before year end in several major economies around the world according to preliminary readings that remain subject to revision and",
      200,
    );
    expect(summary.includes("…")).toBe(false);
    expect(summary.length).toBeGreaterThan(20);
  });
});

describe("narrative grounding and filler", () => {
  it("flags low-overlap invented narrative", async () => {
    const { assessNarrativeGrounding, detectGenericFiller } = await import("./prose.js");
    const assessment = assessNarrativeGrounding(
      "The ancient empire collapsed after volcanic winters destroyed grain routes across three continents without warning.",
      [
        {
          url: "https://www.reuters.com/fixture/rates",
          title: "Central banks hold rates as inflation cools",
          snippet: "Officials signaled patience after data showed consumer prices easing.",
        },
      ],
    );
    expect(assessment.thin).toBe(true);
    expect(detectGenericFiller("This highlights growing concerns across markets.")).toBe(
      true,
    );
    expect(
      detectGenericFiller(
        "The hold keeps borrowing costs elevated for households and firms.",
      ),
    ).toBe(false);
  });
});

describe("semantic quote grounding", () => {
  const sources = [
    {
      articleId: "a1",
      url: "https://www.reuters.com/fixture/rates",
      title: "Central banks hold rates as inflation cools",
      snippet:
        "Officials signaled patience after data showed consumer prices easing for a third month.",
      publisher: "Reuters",
    },
  ];

  it("accepts verbatim quote spans from snippets", () => {
    expect(
      quoteSpanInCorpus("Officials signaled patience", sources[0]!.snippet),
    ).toBe(true);
  });

  it("rejects fabricated quote spans even when URL is allowlisted", () => {
    const { claims, removedQuoteSpans } = stripUngroundedQuoteSpans(
      [
        {
          id: "c1",
          text: "Secret resignation announced",
          label: "fact",
          citations: [
            {
              articleId: "a1",
              url: sources[0]!.url,
              publisher: "Reuters",
              quoteSpan: "The minister resigned amid scandal",
            },
          ],
          contradictedBy: [],
        },
      ],
      sources,
    );
    expect(removedQuoteSpans).toBe(1);
    expect(claims[0]!.citations[0]!.quoteSpan).toBeUndefined();
  });
});

describe("heuristic reasoning quality", () => {
  const input = {
    clusterTitle: "Central banks hold rates",
    topics: ["business"],
    sources: [
      {
        articleId: "a1",
        url: "https://www.reuters.com/fixture/central-banks-hold-rates",
        title: "Major central banks hold interest rates steady as inflation cools",
        snippet:
          "Officials signaled patience after fresh data showed consumer prices easing for a third month while markets debated the path of borrowing costs.",
        publisher: "Reuters",
      },
    ],
  };

  it("keeps whatHappened free of truncation ellipsis", () => {
    const { analysis } = heuristicAnalyze({
      ...input,
      sources: [
        {
          ...input.sources[0]!,
          snippet: `${input.sources[0]!.snippet} ${"additional clause ".repeat(40)}`,
        },
      ],
    });
    expect(analysis.whatHappened.includes("…")).toBe(false);
    expect(StoryAnalysisSchema.parse(analysis).whatHappened.length).toBeGreaterThan(10);
  });

  it("ties whyItMatters and implications to the story focal phrase", () => {
    const { analysis } = heuristicAnalyze(input);
    expect(analysis.whyItMatters.toLowerCase()).toMatch(/central banks|interest rates|inflation/);
    expect(analysis.implications.toLowerCase()).toMatch(
      /inflation|rate|guidance|borrowing|official/,
    );
    expect(analysis.implications).not.toMatch(/^Near-term: watch corroboration of “Major central/);
  });

  it("discovery hooks do not paste raw truncated ellipsis", () => {
    const { analysis } = heuristicAnalyze({
      ...input,
      experienceHints: { discovery: true },
      sources: [
        {
          ...input.sources[0]!,
          snippet: `${"Quiet restoration work continues in the archive wing ".repeat(8)}and then cuts`,
        },
      ],
    });
    expect(analysis.discoveryAngle?.curiosityHook.includes("…")).toBe(false);
  });
});

describe("llm finalize semantic grounding (mocked)", () => {
  it("strips ungrounded quoteSpan on successful ollama analyze", async () => {
    const prev = { ...process.env };
    process.env.SIGNAL_LLM_PROVIDER = "ollama";
    process.env.SIGNAL_LLM_CACHE_DIR = `/tmp/signal-llm-sem-${Date.now()}`;
    delete process.env.SIGNAL_ALLOW_HEURISTIC_FALLBACK;

    const sources = [
      {
        articleId: "a1",
        url: "https://www.reuters.com/fixture/rates",
        title: "Central banks hold rates as inflation cools",
        snippet:
          "Officials signaled patience after data showed consumer prices easing for a third month.",
        publisher: "Reuters",
      },
    ];

    const payload = {
      whatHappened: "Central banks held rates as inflation cooled.",
      whyItMatters: "The hold keeps borrowing costs elevated for households and firms.",
      implications: "Watch the next CPI print and any change in forward guidance.",
      claims: [
        {
          id: "c1",
          text: "Invented resignation",
          label: "fact",
          citations: [
            {
              articleId: "a1",
              url: sources[0]!.url,
              publisher: "Reuters",
              quoteSpan: "The minister resigned immediately",
            },
          ],
        },
      ],
      framing: { tone: "neutral", summary: "Calm coverage" },
    };

    const { vi } = await import("vitest");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL) => {
        const u = String(url);
        if (u.endsWith("/api/tags")) {
          return new Response(JSON.stringify({ models: [{ name: "qwen3:4b" }] }), {
            status: 200,
          });
        }
        return new Response(
          JSON.stringify({ message: { content: JSON.stringify(payload) } }),
          { status: 200 },
        );
      }),
    );

    try {
      const result = await analyzeStory({
        clusterTitle: "Central banks hold rates",
        topics: ["business"],
        sources,
      });
      expect(result.analysis.analysisMode).toBe("llm");
      expect(result.analysis.claims[0]!.citations[0]!.quoteSpan).toBeUndefined();
      expect(
        result.analysis.warnings.some((w) => w.startsWith("SEMANTIC_GROUNDING:")),
      ).toBe(true);
      // URL alone did not keep a fact label with no remaining grounded quote support path —
      // validateClaimCitations may downgrade unsupported facts.
      expect(result.analysis.whatHappened.includes("…")).toBe(false);
    } finally {
      process.env = { ...prev };
      vi.unstubAllGlobals();
    }
  });
});
