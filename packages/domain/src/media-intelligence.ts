import type { EditorialLean, FramingAnalysis, SourceLeanIndicator } from "./schemas.js";

/**
 * Documented publisher lean table.
 * Only includes lean when we have an explicit documented note; otherwise unknown.
 * Political lean ≠ factual reliability.
 *
 * Keep keys lowercase. Matching is substring/alias aware via lookupSourceLean.
 * See docs/SOURCE_ORIENTATION.md.
 */
const DOCUMENTED_LEANS: Array<{
  match: RegExp;
  lean: EditorialLean;
  evidence: string[];
}> = [
  {
    match: /\breuters\b/i,
    lean: "center",
    evidence: ["Wire service; commonly rated center / least biased in media charts."],
  },
  {
    match: /\bassociated press\b|\bap\b/i,
    lean: "center",
    evidence: ["Wire service; commonly rated center in media bias charts."],
  },
  {
    match: /\bnpr\b/i,
    lean: "center_left",
    evidence: ["Public media; frequently rated center-left on editorial tone."],
  },
  {
    match: /\bbbc\b/i,
    lean: "center",
    evidence: ["Public broadcaster; often rated center with mild UK institutional lean."],
  },
  {
    match: /\bthe guardian\b|\bguardian\b/i,
    lean: "center_left",
    evidence: ["Guardian editorial pages historically center-left / progressive."],
  },
  {
    match: /\bwashington post\b|\bwapo\b/i,
    lean: "center_left",
    evidence: ["Often rated center-left in US media bias surveys."],
  },
  {
    match: /\bnew york times\b|\bnytimes\b|\bnyt\b/i,
    lean: "center_left",
    evidence: ["Newsroom often rated center-left in US media bias surveys; opinion pages separate."],
  },
  {
    match: /\bwall street journal\b|\bwsj\b/i,
    lean: "center_right",
    evidence: ["Newsroom center-ish; opinion pages historically center-right."],
  },
  {
    match: /\bfox news\b/i,
    lean: "center_right",
    evidence: ["US cable outlet frequently rated right / center-right on political coverage charts."],
  },
  {
    match: /\bsky news\b/i,
    lean: "center",
    evidence: ["UK/AU broadcast brand; often rated center with outlet-specific variation — treat as approximate."],
  },
  {
    match: /\bbloomberg\b/i,
    lean: "center",
    evidence: ["Financial newswire; commonly rated center on political charts."],
  },
  {
    match: /\bars technica\b/i,
    lean: "center_left",
    evidence: ["Tech publication; commonly rated mild center-left on media charts."],
  },
  {
    match: /\btechcrunch\b/i,
    lean: "center",
    evidence: ["Tech/business trade press; commonly rated center on political charts."],
  },
  {
    match: /\bnasa\b/i,
    lean: "center",
    evidence: ["US government science agency releases; institutional, not a partisan newsroom."],
  },
  // Al Jazeera intentionally omitted: evidence is insufficient for a confident
  // documented lean — lookupSourceLean returns explicit unknown.
];

export function lookupSourceLean(publisher: string): SourceLeanIndicator {
  const raw = publisher.trim();
  if (!raw) {
    return {
      publisher: raw || "unknown",
      lean: "unknown",
      reliabilityNote:
        "Political lean is not a proxy for factual reliability. No publisher name supplied.",
      evidence: [],
      documented: false,
    };
  }

  for (const entry of DOCUMENTED_LEANS) {
    if (entry.match.test(raw)) {
      return {
        publisher: raw,
        lean: entry.lean,
        reliabilityNote:
          "Political lean is not a proxy for factual reliability. Classification is approximate and contestable.",
        evidence: entry.evidence,
        documented: true,
      };
    }
  }

  return {
    publisher: raw,
    lean: "unknown",
    reliabilityNote:
      "Political lean is not a proxy for factual reliability. No documented classification applied.",
    evidence: [],
    documented: false,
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
