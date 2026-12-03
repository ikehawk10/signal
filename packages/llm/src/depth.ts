export type ReasoningDepth = "short" | "standard" | "deep";

export interface DepthSource {
  title: string;
  snippet: string;
  publisher: string;
}

export interface EvidencePack {
  publisherCount: number;
  sourceCount: number;
  corpusChars: number;
  eventLines: string[];
  conflictHints: string[];
  sufficiency: "thin" | "adequate";
  topics: string[];
  /** Deterministic depth recommendation before any model call. */
  recommendedDepth: ReasoningDepth;
}

const CONFLICT_PAIRS: Array<[RegExp, RegExp]> = [
  [/\bunchanged\b/i, /\bcut(s|ting)?\b/i],
  [/\bno confirmed\b/i, /\bconfirmed\b/i],
  [/\beasing\b/i, /\baccelerat/i],
  [/\bhold(s|ing)?\b/i, /\bhike(s|ing)?\b/i],
];

/**
 * Deterministic evidence compression + depth selection.
 * Keeps expensive model calls to one (plus optional repair) while adapting token budget.
 */
export function buildEvidencePack(input: {
  sources: DepthSource[];
  topics: string[];
  depthOverride?: "short" | "standard" | "deep";
  experienceHints?: { horizon?: boolean; discovery?: boolean };
}): EvidencePack {
  const sources = input.sources.slice(0, 6);
  const publishers = new Set(sources.map((s) => s.publisher.trim().toLowerCase()));
  const corpusChars = sources.reduce(
    (n, s) => n + s.title.length + s.snippet.length,
    0,
  );
  const eventLines = sources.map(
    (s) => `${s.publisher}: ${s.title.replace(/\s+/g, " ").trim()}`,
  );
  const conflictHints: string[] = [];
  for (let i = 0; i < sources.length; i++) {
    for (let j = i + 1; j < sources.length; j++) {
      const a = `${sources[i]!.title} ${sources[i]!.snippet}`;
      const b = `${sources[j]!.title} ${sources[j]!.snippet}`;
      for (const [pos, neg] of CONFLICT_PAIRS) {
        if ((pos.test(a) && neg.test(b)) || (neg.test(a) && pos.test(b))) {
          conflictHints.push(
            `Possible tension: ${sources[i]!.publisher} vs ${sources[j]!.publisher}`,
          );
        }
      }
    }
  }

  const sufficiency: "thin" | "adequate" =
    corpusChars < 120 || sources.every((s) => s.snippet.trim().length < 40)
      ? "thin"
      : "adequate";

  let recommendedDepth: ReasoningDepth = "standard";
  if (input.depthOverride === "short" || input.depthOverride === "standard" || input.depthOverride === "deep") {
    recommendedDepth = input.depthOverride;
  } else if (sufficiency === "thin" && publishers.size <= 1) {
    recommendedDepth = "short";
  } else if (
    conflictHints.length > 0 ||
    publishers.size >= 3 ||
    input.experienceHints?.horizon ||
    /\b(war|election|ceasefire|breach|pandemic|supreme court)\b/i.test(
      sources.map((s) => s.title).join(" "),
    )
  ) {
    recommendedDepth = "deep";
  } else if (input.experienceHints?.discovery && publishers.size === 1) {
    recommendedDepth = "short";
  }

  return {
    publisherCount: publishers.size,
    sourceCount: sources.length,
    corpusChars,
    eventLines,
    conflictHints: [...new Set(conflictHints)].slice(0, 4),
    sufficiency,
    topics: input.topics,
    recommendedDepth,
  };
}

/** Token budget for Ollama num_predict — never starve schema completion. */
export function predictBudgetForDepth(
  depth: ReasoningDepth,
  configuredNumPredict: number,
): number {
  const floor = depth === "short" ? 768 : depth === "standard" ? 1024 : 1536;
  const ceiling =
    depth === "short"
      ? Math.min(configuredNumPredict, 1280)
      : configuredNumPredict;
  return Math.max(floor, ceiling);
}
