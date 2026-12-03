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
 *
 * Matching is alias/substring aware. See docs/SOURCE_ORIENTATION.md.
 */
export interface DocumentedOrientation {
  match: RegExp;
  lean: EditorialLean;
  /** Short human-readable provenance (charts, public editor statements, etc.). */
  evidence: string[];
  methodology: string;
  uncertainty: string;
  /** Separate from lean — never infer reliability from orientation. */
  factualReliabilityNote: string;
}

const DEFAULT_METHODOLOGY =
  "Secondary synthesis of public media-bias chart placements / institutional norms. Not a Signal-original content audit.";
const DEFAULT_UNCERTAINTY =
  "Chart methodologies differ; story-level framing can diverge from outlet averages.";
const DEFAULT_RELIABILITY =
  "Orientation is not a reliability score.";

const DOCUMENTED_ORIENTATIONS: DocumentedOrientation[] = [
  {
    match: /\breuters\b/i,
    lean: "center",
    evidence: [
      "Wire-service newsroom norms; commonly rated center / least-biased in public media-bias charts (AllSides/MBFC-style summaries).",
    ],
    methodology: DEFAULT_METHODOLOGY,
    uncertainty: DEFAULT_UNCERTAINTY,
    factualReliabilityNote: DEFAULT_RELIABILITY,
  },
  {
    match: /\bassociated press\b|\bap\b/i,
    lean: "center",
    evidence: ["AP wire; commonly rated center in public media-bias chart summaries."],
    methodology: DEFAULT_METHODOLOGY,
    uncertainty: "Individual AP stories may carry sourced partisan quotes.",
    factualReliabilityNote: DEFAULT_RELIABILITY,
  },
  {
    match: /\bnpr\b/i,
    lean: "center_left",
    evidence: [
      "US public media; frequently rated center-left on editorial/tone charts.",
    ],
    methodology: DEFAULT_METHODOLOGY,
    uncertainty: "Local member stations vary; news vs opinion differs.",
    factualReliabilityNote: DEFAULT_RELIABILITY,
  },
  {
    match: /\bbbc\b/i,
    lean: "center",
    evidence: [
      "UK public broadcaster; often rated center with mild institutional lean in charts.",
    ],
    methodology: DEFAULT_METHODOLOGY,
    uncertainty: "UK vs international desks can differ in emphasis.",
    factualReliabilityNote: DEFAULT_RELIABILITY,
  },
  {
    match: /\bthe guardian\b|\bguardian\b/i,
    lean: "center_left",
    evidence: [
      "Guardian editorial pages historically center-left / progressive in public ratings.",
    ],
    methodology: DEFAULT_METHODOLOGY,
    uncertainty: "News reporting vs opinion pages differ.",
    factualReliabilityNote: DEFAULT_RELIABILITY,
  },
  {
    match: /\bwashington post\b|\bwapo\b/i,
    lean: "center_left",
    evidence: ["Often rated center-left in US media-bias survey summaries."],
    methodology: DEFAULT_METHODOLOGY,
    uncertainty: "Newsroom vs opinion separation matters.",
    factualReliabilityNote: DEFAULT_RELIABILITY,
  },
  {
    match: /\bnew york times\b|\bnytimes\b|\bnyt\b/i,
    lean: "center_left",
    evidence: [
      "Newsroom often rated center-left in US media bias surveys; opinion pages separate.",
    ],
    methodology: DEFAULT_METHODOLOGY,
    uncertainty: DEFAULT_UNCERTAINTY,
    factualReliabilityNote: DEFAULT_RELIABILITY,
  },
  {
    match: /\bwall street journal\b|\bwsj\b/i,
    lean: "center_right",
    evidence: [
      "Newsroom often rated center-ish; opinion pages historically center-right.",
    ],
    methodology:
      "Secondary synthesis noting news/opinion split in public commentary.",
    uncertainty: "Collapsing news+opinion into one lean is imprecise.",
    factualReliabilityNote: DEFAULT_RELIABILITY,
  },
  {
    match: /\bfox news\b/i,
    lean: "center_right",
    evidence: [
      "US cable outlet frequently rated right / center-right on political coverage charts.",
    ],
    methodology: DEFAULT_METHODOLOGY,
    uncertainty: DEFAULT_UNCERTAINTY,
    factualReliabilityNote: DEFAULT_RELIABILITY,
  },
  {
    match: /\bsky news\b/i,
    lean: "center",
    evidence: [
      "UK/AU broadcast brand; often rated center with outlet-specific variation — treat as approximate.",
    ],
    methodology: DEFAULT_METHODOLOGY,
    uncertainty: DEFAULT_UNCERTAINTY,
    factualReliabilityNote: DEFAULT_RELIABILITY,
  },
  {
    match: /\bbloomberg\b/i,
    lean: "center",
    evidence: ["Financial newswire; commonly rated center on political charts."],
    methodology: DEFAULT_METHODOLOGY,
    uncertainty: DEFAULT_UNCERTAINTY,
    factualReliabilityNote: DEFAULT_RELIABILITY,
  },
  {
    match: /\bars technica\b/i,
    lean: "center_left",
    evidence: ["Tech publication; commonly rated mild center-left on media charts."],
    methodology: DEFAULT_METHODOLOGY,
    uncertainty: DEFAULT_UNCERTAINTY,
    factualReliabilityNote: DEFAULT_RELIABILITY,
  },
  {
    match: /\btechcrunch\b/i,
    lean: "center",
    evidence: ["Tech/business trade press; commonly rated center on political charts."],
    methodology: DEFAULT_METHODOLOGY,
    uncertainty: DEFAULT_UNCERTAINTY,
    factualReliabilityNote: DEFAULT_RELIABILITY,
  },
  {
    match: /\bnasa\b/i,
    lean: "center",
    evidence: [
      "US government science agency releases; institutional, not a partisan newsroom.",
    ],
    methodology: DEFAULT_METHODOLOGY,
    uncertainty: DEFAULT_UNCERTAINTY,
    factualReliabilityNote: DEFAULT_RELIABILITY,
  },
  // Al Jazeera intentionally omitted: insufficient evidence for confident lean.
];

export function lookupDocumentedOrientation(
  publisher: string,
): DocumentedOrientation | null {
  const raw = publisher.trim();
  if (!raw) return null;
  for (const entry of DOCUMENTED_ORIENTATIONS) {
    if (entry.match.test(raw)) return entry;
  }
  for (const key of publisherLookupKeys(publisher)) {
    for (const entry of DOCUMENTED_ORIENTATIONS) {
      if (entry.match.test(key)) return entry;
    }
  }
  return null;
}

export function lookupSourceLean(publisher: string): SourceLeanIndicator {
  const display = canonicalPublisherName(publisher);
  const raw = publisher.trim();
  if (!raw) {
    return {
      publisher: "unknown",
      lean: "unknown",
      reliabilityNote:
        "Political lean is not a proxy for factual reliability. No publisher name supplied.",
      evidence: [],
      documented: false,
    };
  }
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
    reliabilityNote: `Political lean is not a proxy for factual reliability. ${hit.factualReliabilityNote} Methodology: ${hit.methodology} Uncertainty: ${hit.uncertainty}`,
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

/**
 * Phase 4 media intelligence separation (§25 / Agent 4).
 * Keep orientation, framing, factual disagreement, and evidence quality distinct.
 * Does not infer journalist intent.
 */
export function separateMediaIntelligence(input: {
  framing: FramingAnalysis;
  sourceLeans: SourceLeanIndicator[];
  disagreementLines?: string[];
  evidenceQualityNotes?: string[];
  evidenceSufficiency?: "sufficient" | "partial" | "insufficient" | "degraded";
}): {
  orientation: SourceLeanIndicator[];
  framing: FramingAnalysis;
  factualDisagreement: string[];
  evidenceQuality: string[];
  caveats: string[];
} {
  const orientation = input.sourceLeans;
  const factualDisagreement = (input.disagreementLines ?? []).filter(Boolean).slice(0, 6);
  const evidenceQuality = [
    ...(input.evidenceQualityNotes ?? []),
    input.evidenceSufficiency
      ? `Evidence sufficiency: ${input.evidenceSufficiency}`
      : null,
    "Orientation is not a reliability score.",
    "Framing describes observable wording/emphasis — not inferred intent.",
  ].filter(Boolean) as string[];

  return {
    orientation,
    framing: input.framing,
    factualDisagreement,
    evidenceQuality,
    caveats: [
      "Political orientation ≠ factual reliability ≠ framing tone.",
      "Missing context is claimed only with a comparative or packet basis.",
    ],
  };
}
