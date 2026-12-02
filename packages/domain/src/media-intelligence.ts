import type { EditorialLean, FramingAnalysis, SourceLeanIndicator } from "./schemas.js";

/**
 * Documented publisher lean table for Phase 1 demo.
 * Only includes lean when we have an explicit documented note; otherwise unknown.
 * Political lean ≠ factual reliability.
 */
const DOCUMENTED_LEANS: Record<
  string,
  { lean: EditorialLean; evidence: string[] }
> = {
  reuters: {
    lean: "center",
    evidence: ["Wire service; commonly rated center / least biased in media charts."],
  },
  "associated press": {
    lean: "center",
    evidence: ["Wire service; commonly rated center in media bias charts."],
  },
  ap: {
    lean: "center",
    evidence: ["Associated Press wire; commonly rated center."],
  },
  "npr": {
    lean: "center_left",
    evidence: ["Public media; frequently rated center-left on editorial tone."],
  },
  "bbc news": {
    lean: "center",
    evidence: ["Public broadcaster; often rated center with mild UK institutional lean."],
  },
  bbc: {
    lean: "center",
    evidence: ["Public broadcaster; often rated center."],
  },
  "the guardian": {
    lean: "center_left",
    evidence: ["Guardian editorial pages historically center-left / progressive."],
  },
  guardian: {
    lean: "center_left",
    evidence: ["Guardian editorial pages historically center-left / progressive."],
  },
  "washington post": {
    lean: "center_left",
    evidence: ["Often rated center-left in US media bias surveys."],
  },
  "wall street journal": {
    lean: "center_right",
    evidence: ["Newsroom center-ish; opinion pages historically center-right."],
  },
  wsj: {
    lean: "center_right",
    evidence: ["WSJ opinion historically center-right; news separate."],
  },
  // Al Jazeera intentionally omitted: evidence is insufficient for a confident
  // documented lean — lookupSourceLean returns explicit unknown.
};

export function lookupSourceLean(publisher: string): SourceLeanIndicator {
  const key = publisher.trim().toLowerCase();
  const hit = DOCUMENTED_LEANS[key];
  if (!hit) {
    return {
      publisher,
      lean: "unknown",
      reliabilityNote:
        "Political lean is not a proxy for factual reliability. No documented classification applied.",
      evidence: [],
      documented: false,
    };
  }
  return {
    publisher,
    lean: hit.lean,
    reliabilityNote:
      "Political lean is not a proxy for factual reliability. Classification is approximate and contestable.",
    evidence: hit.evidence,
    documented: true,
  };
}

const EMOTIONAL = [
  "shocking",
  "explosive",
  "devastating",
  "slams",
  "destroys",
  "chaos",
  "crisis",
  "outrage",
  "bombshell",
  "meltdown",
  "terror",
  "war on",
];

export function heuristicFraming(
  titlesAndSnippets: Array<{ publisher: string; title: string; snippet: string }>,
): FramingAnalysis {
  const emotionalLanguage: string[] = [];
  for (const item of titlesAndSnippets) {
    const text = `${item.title} ${item.snippet}`.toLowerCase();
    for (const word of EMOTIONAL) {
      if (text.includes(word) && !emotionalLanguage.includes(word)) {
        emotionalLanguage.push(word);
      }
    }
  }

  const coverageDifferences = titlesAndSnippets.slice(0, 4).map((item) => ({
    publisher: item.publisher,
    emphasis: item.title,
  }));

  const tone =
    emotionalLanguage.length >= 2
      ? ("alarmist" as const)
      : emotionalLanguage.length === 1
        ? ("adversarial" as const)
        : ("neutral" as const);

  return {
    tone,
    emotionalLanguage,
    selectiveEmphasis: emotionalLanguage.map((w) => `Use of “${w}” in headline/snippet`),
    coverageDifferences,
    summary:
      titlesAndSnippets.length > 1
        ? "Sources emphasize different angles of the same developing story; compare headlines before treating any single frame as complete."
        : "Single-source coverage — framing differences unavailable until additional outlets report.",
    confidence: titlesAndSnippets.length > 1 ? "medium" : "low",
    evidence: titlesAndSnippets.map((t) => `${t.publisher}: ${t.title}`),
  };
}
