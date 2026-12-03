import type {
  EditorialLean,
  FramingAnalysis,
  SourceLeanIndicator,
} from "./schemas.js";
import {
  canonicalPublisherName,
  publisherLookupKeys,
} from "./publishers.js";

/**
 * Documented publisher orientation registry.
 * Political orientation ≠ factual reliability.
 * Only apply lean when methodology + provenance are recorded; otherwise unknown.
 */
export interface DocumentedOrientation {
  lean: EditorialLean;
  /** Short human-readable provenance (charts, public editor statements, etc.). */
  evidence: string[];
  methodology: string;
  uncertainty: string;
  /** Separate from lean — never infer reliability from orientation. */
  factualReliabilityNote: string;
}

const DOCUMENTED_ORIENTATIONS: Record<string, DocumentedOrientation> = {
  reuters: {
    lean: "center",
    evidence: [
      "Wire-service newsroom norms; commonly rated center / least-biased in public media-bias charts (AllSides/MBFC-style summaries).",
    ],
    methodology:
      "Secondary synthesis of widely cited media-bias chart placements + wire-service editorial norms. Not a Signal-original content audit.",
    uncertainty:
      "Chart methodologies differ; story-level framing can diverge from outlet averages.",
    factualReliabilityNote:
      "Orientation is not a reliability score. Wire corroboration still requires independent checking.",
  },
  "associated press": {
    lean: "center",
    evidence: [
      "AP wire; commonly rated center in public media-bias chart summaries.",
    ],
    methodology:
      "Secondary synthesis of public media-bias chart placements + wire norms.",
    uncertainty: "Individual AP stories may carry sourced partisan quotes.",
    factualReliabilityNote:
      "Orientation is not a reliability score.",
  },
  ap: {
    lean: "center",
    evidence: ["Alias of Associated Press."],
    methodology: "Alias map → Associated Press entry.",
    uncertainty: "Same as Associated Press.",
    factualReliabilityNote: "Orientation is not a reliability score.",
  },
  npr: {
    lean: "center_left",
    evidence: [
      "US public media; frequently rated center-left on editorial/tone charts.",
    ],
    methodology: "Secondary synthesis of public media-bias chart placements.",
    uncertainty: "Local member stations vary; news vs opinion differs.",
    factualReliabilityNote: "Orientation is not a reliability score.",
  },
  "bbc news": {
    lean: "center",
    evidence: [
      "UK public broadcaster; often rated center with mild institutional lean in charts.",
    ],
    methodology: "Secondary synthesis of public media-bias chart placements.",
    uncertainty: "UK vs international desks can differ in emphasis.",
    factualReliabilityNote: "Orientation is not a reliability score.",
  },
  bbc: {
    lean: "center",
    evidence: ["Alias of BBC News."],
    methodology: "Alias map → BBC News entry.",
    uncertainty: "Same as BBC News.",
    factualReliabilityNote: "Orientation is not a reliability score.",
  },
  "the guardian": {
    lean: "center_left",
    evidence: [
      "Guardian editorial pages historically center-left / progressive in public ratings.",
    ],
    methodology: "Secondary synthesis of public media-bias chart placements.",
    uncertainty: "News reporting vs opinion pages differ.",
    factualReliabilityNote: "Orientation is not a reliability score.",
  },
  guardian: {
    lean: "center_left",
    evidence: ["Alias of The Guardian."],
    methodology: "Alias map → The Guardian entry.",
    uncertainty: "Same as The Guardian.",
    factualReliabilityNote: "Orientation is not a reliability score.",
  },
  "washington post": {
    lean: "center_left",
    evidence: ["Often rated center-left in US media-bias survey summaries."],
    methodology: "Secondary synthesis of public media-bias chart placements.",
    uncertainty: "Newsroom vs opinion separation matters.",
    factualReliabilityNote: "Orientation is not a reliability score.",
  },
  "wall street journal": {
    lean: "center_right",
    evidence: [
      "Newsroom often rated center-ish; opinion pages historically center-right.",
    ],
    methodology:
      "Secondary synthesis noting news/opinion split in public commentary.",
    uncertainty: "Collapsing news+opinion into one lean is imprecise.",
    factualReliabilityNote: "Orientation is not a reliability score.",
  },
  wsj: {
    lean: "center_right",
    evidence: ["Alias of Wall Street Journal."],
    methodology: "Alias map → Wall Street Journal entry.",
    uncertainty: "Same as Wall Street Journal.",
    factualReliabilityNote: "Orientation is not a reliability score.",
  },
};

export function lookupDocumentedOrientation(
  publisher: string,
): DocumentedOrientation | null {
  for (const key of publisherLookupKeys(publisher)) {
    const hit = DOCUMENTED_ORIENTATIONS[key];
    if (hit) return hit;
  }
  return null;
}

export function lookupSourceLean(publisher: string): SourceLeanIndicator {
  const display = canonicalPublisherName(publisher);
  const hit = lookupDocumentedOrientation(publisher);
  if (!hit) {
    return {
      publisher: display,
      lean: "unknown",
      reliabilityNote:
        "Political lean is not a proxy for factual reliability. No documented classification applied — using unknown.",
      evidence: [],
      documented: false,
    };
  }
  return {
    publisher: display,
    lean: hit.lean,
    reliabilityNote: `${hit.factualReliabilityNote} Methodology: ${hit.methodology} Uncertainty: ${hit.uncertainty}`,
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

/**
 * Article-level framing from observable title/snippet evidence only.
 * Does not infer author intent. Does not invent omissions without comparison.
 */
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

  const independentPublishers = new Set(
    titlesAndSnippets.map((t) => canonicalPublisherName(t.publisher).toLowerCase()),
  );
  const canCompare = independentPublishers.size >= 2;

  const coverageDifferences = canCompare
    ? titlesAndSnippets.slice(0, 4).map((item) => ({
        publisher: canonicalPublisherName(item.publisher),
        emphasis: item.title,
      }))
    : [];

  const tone =
    emotionalLanguage.length >= 2
      ? ("alarmist" as const)
      : emotionalLanguage.length === 1
        ? ("adversarial" as const)
        : ("neutral" as const);

  const selectiveEmphasis = emotionalLanguage.map(
    (w) => `Observable lexicon “${w}” in headline/snippet (not proof of intent)`,
  );

  let summary: string;
  if (!titlesAndSnippets.length) {
    summary = "No source text available for framing analysis.";
  } else if (!canCompare) {
    summary =
      "Single-publisher coverage — comparative framing unavailable. Analysis limited to observable wording in the provided headline/excerpt; omissions are not claimed.";
  } else {
    summary =
      "Independent outlets emphasize different angles in headlines/excerpts; compare before treating any single frame as complete. Framing is limited to provided excerpts — not full-article reads.";
  }

  return {
    tone,
    emotionalLanguage,
    selectiveEmphasis,
    coverageDifferences,
    summary,
    confidence: canCompare ? "medium" : "low",
    evidence: titlesAndSnippets.map(
      (t) => `${canonicalPublisherName(t.publisher)}: ${t.title}`,
    ),
  };
}
