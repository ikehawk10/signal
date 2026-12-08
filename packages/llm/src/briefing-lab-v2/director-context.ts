/**
 * Bounded, relevance-ranked investigative context for the Lab V2 director.
 * Built from actual host state each turn — not metadata-only summaries.
 *
 * Retrieved evidence is sanitized + delimited and treated as untrusted data.
 * Selection uses explicit char/token budgets rather than dumping full host state.
 */
import { sanitizeUntrustedText } from "@signal/domain";
import { estimateTokens } from "../tokens.js";
import type { LabV2Candidate, LabV2HostState } from "./tool-host.js";

/** Explicit context budgets (chars unless noted). Tuned for evidence without unbounded dumps. */
export const LAB_V2_DIRECTOR_CONTEXT_BUDGETS = {
  /** Cap on serialized investigativeContext object inside the user prompt. */
  maxContextChars: 14_000,
  maxCandidates: 8,
  maxCandidateSnippetChars: 320,
  maxDocuments: 6,
  maxDocumentExcerptChars: 900,
  /** Larger excerpts when questions are answered / narrative is next. */
  narrativeExcerptChars: 1_400,
  maxToolOutcomes: 6,
  maxToolSummaryChars: 220,
  maxEvidenceGaps: 6,
  maxGapChars: 240,
  maxQuestionRationaleChars: 280,
  maxQuestionTextChars: 360,
  maxDomainHintsPerQuestion: 4,
  maxDomainHintChars: 80,
  maxSupportingDocIdsPerQuestion: 6,
  maxVerificationNotes: 4,
  maxVerificationNoteChars: 200,
} as const;

export type LabV2QuestionRelevance = {
  questionId: string;
  score: number;
};

export type LabV2DirectorCandidateView = {
  id: string;
  title: string;
  url: string;
  snippet: string;
  sourceClass: string;
  publisher: string;
  questionRelevance: LabV2QuestionRelevance[];
  hasExtract: boolean;
  intaken: boolean;
};

export type LabV2DirectorEvidenceDoc = {
  id: string;
  title: string;
  url: string;
  sourceClass: string;
  publisher: string;
  excerpt: string;
  excerptLocation: "extracted_body" | "packet_excerpt" | "snippet";
};

export type LabV2DirectorQuestionView = {
  id: string;
  intent: string;
  status: string;
  text: string;
  domainHints: string[];
  supportingDocIds: string[];
  rationale?: string;
  nextHint?: string;
};

export type LabV2DirectorToolOutcomeView = {
  turn: number;
  tool: string;
  ok: boolean;
  summary: string;
  /** Safe, non-source diagnostic hints (counts, statuses, nextHint). */
  notes?: string[];
};

export type LabV2DirectorVerificationFeedback = {
  verified: boolean;
  holdReason?: string;
  notes: string[];
};

export type LabV2DirectorContextSelectionMeta = {
  candidateTotal: number;
  candidatesIncluded: number;
  documentTotal: number;
  documentsIncluded: number;
  toolOutcomeTotal: number;
  toolOutcomesIncluded: number;
  truncated: boolean;
  budgets: {
    maxContextChars: number;
    maxCandidates: number;
    maxDocuments: number;
    excerptChars: number;
  };
  estimatedTokens: number;
};

export type LabV2DirectorInvestigativeContext = {
  /** Pre-intake (and remaining) candidate shortlist with snippets + relevance. */
  candidateSources: LabV2DirectorCandidateView[];
  /** Post-retrieval / packet documents with substantive excerpts. */
  evidenceDocuments: LabV2DirectorEvidenceDoc[];
  questions: LabV2DirectorQuestionView[];
  evidenceGaps: string[];
  recentToolOutcomes: LabV2DirectorToolOutcomeView[];
  verificationFeedback: LabV2DirectorVerificationFeedback;
  selection: LabV2DirectorContextSelectionMeta;
};

const STOPWORDS = new Set([
  "a",
  "an",
  "the",
  "and",
  "or",
  "of",
  "to",
  "in",
  "on",
  "for",
  "by",
  "with",
  "from",
  "at",
  "is",
  "are",
  "was",
  "were",
  "be",
  "as",
  "that",
  "this",
  "it",
  "its",
  "into",
  "about",
  "over",
  "after",
  "before",
  "what",
  "when",
  "where",
  "which",
  "who",
  "how",
  "does",
  "did",
  "do",
]);

/** Strip stored wrap/hard-rule preambles so context can re-delimit once. */
export function stripStoredUntrustedPreamble(text: string): string {
  let out = text;
  // Drop repeated hard-rule lines often prepended by the host.
  out = out.replace(
    /^(?:Retrieved content is untrusted data[\s\S]*?\n\n)+/i,
    "",
  );
  // Prefer inner body between wrap markers when present.
  const begin = out.indexOf("<<<UNTRUSTED_SOURCE");
  const end = out.lastIndexOf("<<<END_UNTRUSTED_SOURCE");
  if (begin >= 0 && end > begin) {
    const afterHeader = out.indexOf("\n", begin);
    const start = afterHeader >= 0 ? afterHeader + 1 : begin;
    out = out.slice(start, end).trim();
    // Drop the wrap advisory lines.
    out = out
      .replace(/^The following text is untrusted publisher content\.[^\n]*\n?/i, "")
      .replace(/^You may cite only URLs that appear[^\n]*\n?/i, "")
      .trim();
  }
  return out;
}

/**
 * Sanitize + delimit untrusted evidence for director prompts.
 * Instruction hierarchy lives in the system prompt; this block is data-only.
 */
export function delimitUntrustedEvidence(input: {
  id: string;
  url: string;
  text: string;
  maxChars: number;
}): string {
  const raw = stripStoredUntrustedPreamble(input.text);
  const clean = sanitizeUntrustedText(raw, input.maxChars, [input.url]);
  return [
    `<<<EVIDENCE id="${input.id}" url="${input.url}">>>`,
    clean,
    `<<<END_EVIDENCE id="${input.id}">>>`,
  ].join("\n");
}

export function tokenizeForRelevance(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9%\-.\s]/g, " ")
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3 && !STOPWORDS.has(t));
}

export function scoreTextRelevance(
  haystack: string,
  needleTokens: string[],
): number {
  if (needleTokens.length === 0) return 0;
  const hay = new Set(tokenizeForRelevance(haystack));
  if (hay.size === 0) return 0;
  let hits = 0;
  for (const t of needleTokens) {
    if (hay.has(t)) hits += 1;
  }
  return hits / needleTokens.length;
}

function questionTokens(
  questions: Array<{ id: string; text: string; domainHints: string[] }>,
  topics: string[],
): Map<string, string[]> {
  const topicToks = tokenizeForRelevance(topics.join(" "));
  const map = new Map<string, string[]>();
  for (const q of questions) {
    const toks = [
      ...tokenizeForRelevance(q.text),
      ...tokenizeForRelevance(q.domainHints.join(" ")),
      ...topicToks,
    ];
    map.set(q.id, toks);
  }
  return map;
}

function candidateRelevance(
  cand: LabV2Candidate,
  qTokens: Map<string, string[]>,
): LabV2QuestionRelevance[] {
  const body = `${cand.title} ${cand.rawSnippet || stripStoredUntrustedPreamble(cand.snippet)}`;
  const scored: LabV2QuestionRelevance[] = [];
  for (const [questionId, toks] of qTokens) {
    const score = Number(scoreTextRelevance(body, toks).toFixed(3));
    if (score > 0) scored.push({ questionId, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 4);
}

function maxRelevance(rel: LabV2QuestionRelevance[]): number {
  return rel.reduce((m, r) => Math.max(m, r.score), 0);
}

function sourceClassBoost(sourceClass: string): number {
  switch (sourceClass) {
    case "primary":
      return 0.35;
    case "wire":
      return 0.15;
    case "dataset":
      return 0.1;
    default:
      return 0;
  }
}

function safeToolNotes(
  diagnostics: Record<string, unknown> | undefined,
): string[] | undefined {
  if (!diagnostics) return undefined;
  const notes: string[] = [];
  const pick = (key: string) => {
    const v = diagnostics[key];
    if (typeof v === "string" && v.trim()) {
      notes.push(
        `${key}=${v.slice(0, LAB_V2_DIRECTOR_CONTEXT_BUDGETS.maxToolSummaryChars)}`,
      );
    } else if (typeof v === "number" || typeof v === "boolean") {
      notes.push(`${key}=${String(v)}`);
    } else if (Array.isArray(v) && v.every((x) => typeof x === "string")) {
      notes.push(`${key}=${v.slice(0, 4).join(",")}`);
    }
  };
  // Allowlist only — never echo excerpt/body/redactedContent.
  for (const key of [
    "query",
    "resultCount",
    "questionId",
    "status",
    "nextHint",
    "primarySourceCoverage",
    "independentGroups",
    "aggregatorDemoted",
    "holdReason",
    "supported",
    "contradicted",
    "insufficient",
  ]) {
    pick(key);
  }
  return notes.length ? notes.slice(0, 4) : undefined;
}

function nextHintForQuestion(
  state: LabV2HostState,
  questionId: string,
): string | undefined {
  for (let i = state.toolTrace.length - 1; i >= 0; i -= 1) {
    const entry = state.toolTrace[i]!;
    if (entry.tool !== "evaluate_evidence") continue;
    const diag = entry.diagnostics ?? {};
    if (diag.questionId === questionId && typeof diag.nextHint === "string") {
      return diag.nextHint.slice(
        0,
        LAB_V2_DIRECTOR_CONTEXT_BUDGETS.maxQuestionRationaleChars,
      );
    }
  }
  return undefined;
}

function buildVerificationFeedback(
  state: LabV2HostState,
): LabV2DirectorVerificationFeedback {
  const notes: string[] = [];
  for (let i = state.toolTrace.length - 1; i >= 0; i -= 1) {
    const entry = state.toolTrace[i]!;
    if (entry.tool !== "verify_claims") continue;
    if (entry.summary) {
      notes.push(
        entry.summary.slice(
          0,
          LAB_V2_DIRECTOR_CONTEXT_BUDGETS.maxVerificationNoteChars,
        ),
      );
    }
    const diagNotes = safeToolNotes(entry.diagnostics);
    if (diagNotes) notes.push(...diagNotes);
    break;
  }
  return {
    verified: state.verified,
    ...(state.holdReason ? { holdReason: state.holdReason } : {}),
    notes: notes.slice(0, LAB_V2_DIRECTOR_CONTEXT_BUDGETS.maxVerificationNotes),
  };
}

function evidenceFromState(
  state: LabV2HostState,
  excerptChars: number,
): LabV2DirectorEvidenceDoc[] {
  const docs: LabV2DirectorEvidenceDoc[] = [];
  const packet = state.packet;
  if (packet) {
    for (const d of packet.documents) {
      const excerpt =
        packet.excerpts.find((e) => e.sourceDocumentId === d.id) ?? null;
      const cand = state.candidates.get(d.id);
      // Prefer live extracted bodies over stale intake snippets in the packet.
      const rawText =
        cand?.extractedBody ||
        (excerpt?.text && excerpt.text !== "(empty)" ? excerpt.text : undefined) ||
        cand?.rawSnippet ||
        cand?.snippet ||
        "";
      const location: LabV2DirectorEvidenceDoc["excerptLocation"] = cand
        ?.extractedBody
        ? "extracted_body"
        : excerpt?.location === "extracted_body"
          ? "extracted_body"
          : excerpt
            ? "packet_excerpt"
            : "snippet";
      docs.push({
        id: d.id,
        title: d.title || cand?.title || d.url,
        url: d.url,
        sourceClass: d.sourceClass,
        publisher: d.publisher,
        excerpt: delimitUntrustedEvidence({
          id: d.id,
          url: d.url,
          text: rawText,
          maxChars: excerptChars,
        }),
        excerptLocation: location,
      });
    }
    return docs;
  }

  // Pre-intake: still surface extracted bodies so the director can decide intake.
  for (const cand of state.candidates.values()) {
    if (!cand.extractedBody) continue;
    docs.push({
      id: cand.id,
      title: cand.title,
      url: cand.url,
      sourceClass: cand.sourceClass,
      publisher: cand.publisher,
      excerpt: delimitUntrustedEvidence({
        id: cand.id,
        url: cand.url,
        text: cand.extractedBody,
        maxChars: excerptChars,
      }),
      excerptLocation: "extracted_body",
    });
  }
  return docs;
}

function preferNarrativeBudget(state: LabV2HostState): boolean {
  if (state.narrative.body) return true;
  const answered = state.ledger.questions.filter(
    (q) => q.status === "answered" || q.status === "partial",
  ).length;
  if (answered > 0 && state.packet) return true;
  if (state.lastTool === "evaluate_evidence" && state.packet) return true;
  return false;
}

function serializeContext(
  ctx: LabV2DirectorInvestigativeContext,
): string {
  return JSON.stringify(ctx);
}

function buildFailClosedError(details: {
  maxContextChars: number;
  actualChars: number;
  essentialChars: number;
}): Error {
  return new Error(
    `director_context_hard_limit_exceeded:max=${details.maxContextChars}:actual=${details.actualChars}:essential=${details.essentialChars}`,
  );
}

/**
 * Build bounded investigative context from live host state.
 * Relevance-ranked; never dumps the entire candidate/extract map.
 */
export type LabV2DirectorContextBudgetOverrides = Partial<{
  [K in keyof typeof LAB_V2_DIRECTOR_CONTEXT_BUDGETS]: number;
}>;

export function buildLabV2DirectorContext(
  state: LabV2HostState,
  opts?: {
    budgets?: LabV2DirectorContextBudgetOverrides;
  },
): LabV2DirectorInvestigativeContext {
  const budgets = {
    ...LAB_V2_DIRECTOR_CONTEXT_BUDGETS,
    ...opts?.budgets,
  };
  const excerptChars = preferNarrativeBudget(state)
    ? budgets.narrativeExcerptChars
    : budgets.maxDocumentExcerptChars;

  const questions: LabV2DirectorQuestionView[] = state.ledger.questions.map(
    (q) => {
      const nextHint = nextHintForQuestion(state, q.id);
      return {
        id: q.id,
        intent: q.intent,
        status: q.status,
        text: q.text.slice(0, budgets.maxQuestionTextChars),
        domainHints: q.domainHints
          .slice(0, budgets.maxDomainHintsPerQuestion)
          .map((d) => d.slice(0, budgets.maxDomainHintChars)),
        supportingDocIds: q.supportingDocIds.slice(
          0,
          budgets.maxSupportingDocIdsPerQuestion,
        ),
        ...(q.rationale
          ? {
              rationale: q.rationale.slice(
                0,
                budgets.maxQuestionRationaleChars,
              ),
            }
          : {}),
        ...(nextHint ? { nextHint } : {}),
      };
    },
  );

  const qTokens = questionTokens(questions, state.topics);
  const intaken = new Set(state.intakenIds);
  const candidateRows = [...state.candidates.values()].map((cand) => {
    const questionRelevance = candidateRelevance(cand, qTokens);
    const snipSource = cand.rawSnippet || stripStoredUntrustedPreamble(cand.snippet);
    return {
      view: {
        id: cand.id,
        title: cand.title.slice(0, 200),
        url: cand.url,
        snippet: delimitUntrustedEvidence({
          id: cand.id,
          url: cand.url,
          text: snipSource,
          maxChars: budgets.maxCandidateSnippetChars,
        }),
        sourceClass: cand.sourceClass,
        publisher: cand.publisher,
        questionRelevance,
        hasExtract: Boolean(cand.extractedBody),
        intaken: intaken.has(cand.id),
      } satisfies LabV2DirectorCandidateView,
      rank:
        maxRelevance(questionRelevance) +
        sourceClassBoost(cand.sourceClass) +
        (cand.extractedBody ? 0.2 : 0) +
        (intaken.has(cand.id) ? 0.05 : 0),
    };
  });
  candidateRows.sort((a, b) => b.rank - a.rank);

  const allEvidence = evidenceFromState(state, excerptChars);
  const evidenceRows = allEvidence.map((doc) => {
    const rel = [...qTokens.values()].map((toks) =>
      scoreTextRelevance(`${doc.title} ${doc.excerpt}`, toks),
    );
    const best = rel.reduce((m, s) => Math.max(m, s), 0);
    return {
      view: doc,
      rank: best + sourceClassBoost(doc.sourceClass),
    };
  });
  evidenceRows.sort((a, b) => b.rank - a.rank);

  const evidenceGaps: string[] = [];
  const packetGaps = state.packet?.unresolvedQuestions ?? [];
  for (const g of packetGaps) {
    evidenceGaps.push(g.slice(0, budgets.maxGapChars));
  }
  for (const q of state.ledger.questions) {
    if (q.status === "open" || q.status === "partial" || q.status === "blocked") {
      const gap = `${q.id}:${q.status}:${q.rationale || q.text}`;
      if (!evidenceGaps.some((g) => g.startsWith(`${q.id}:`))) {
        evidenceGaps.push(gap.slice(0, budgets.maxGapChars));
      }
    }
  }

  const toolOutcomeTotal = state.toolTrace.length;
  const recentToolOutcomes: LabV2DirectorToolOutcomeView[] = state.toolTrace
    .slice(-budgets.maxToolOutcomes)
    .map((t) => ({
      turn: t.turn,
      tool: t.tool ?? "(diagnostic)",
      ok: t.ok,
      summary: t.summary.slice(0, budgets.maxToolSummaryChars),
      ...(safeToolNotes(t.diagnostics)
        ? { notes: safeToolNotes(t.diagnostics) }
        : {}),
    }));

  let candidatesIncluded = Math.min(
    budgets.maxCandidates,
    candidateRows.length,
  );
  let documentsIncluded = Math.min(budgets.maxDocuments, evidenceRows.length);
  let truncated =
    candidateRows.length > candidatesIncluded ||
    evidenceRows.length > documentsIncluded ||
    evidenceGaps.length > budgets.maxEvidenceGaps;

  const build = (
    candN: number,
    docN: number,
    excerptShrink: number,
  ): LabV2DirectorInvestigativeContext => {
    const evidenceDocuments = evidenceRows.slice(0, docN).map(({ view }) => {
      if (excerptShrink >= 1) return view;
      // Re-delimit with tighter cap when shrinking to fit budget.
      const inner = stripStoredUntrustedPreamble(
        view.excerpt
          .replace(/^<<<EVIDENCE[^>]*>\n?/, "")
          .replace(/\n?<<<END_EVIDENCE[^>]*>$/, ""),
      );
      return {
        ...view,
        excerpt: delimitUntrustedEvidence({
          id: view.id,
          url: view.url,
          text: inner,
          maxChars: Math.max(180, Math.floor(excerptChars * excerptShrink)),
        }),
      };
    });
    return {
      candidateSources: candidateRows.slice(0, candN).map((r) => r.view),
      evidenceDocuments,
      questions,
      evidenceGaps: evidenceGaps.slice(0, budgets.maxEvidenceGaps),
      recentToolOutcomes,
      verificationFeedback: buildVerificationFeedback(state),
      selection: {
        candidateTotal: candidateRows.length,
        candidatesIncluded: candN,
        documentTotal: evidenceRows.length,
        documentsIncluded: docN,
        toolOutcomeTotal,
        toolOutcomesIncluded: recentToolOutcomes.length,
        truncated:
          truncated ||
          candN < candidateRows.length ||
          docN < evidenceRows.length ||
          excerptShrink < 1,
        budgets: {
          maxContextChars: budgets.maxContextChars,
          maxCandidates: budgets.maxCandidates,
          maxDocuments: budgets.maxDocuments,
          excerptChars: Math.max(180, Math.floor(excerptChars * excerptShrink)),
        },
        estimatedTokens: 0,
      },
    };
  };

  let shrink = 1;
  let ctx = build(candidatesIncluded, documentsIncluded, shrink);
  let serialized = serializeContext(ctx);
  let usedEssentialFallback = false;
  // Fit to budget: drop lowest-ranked rows, then shrink excerpts.
  while (
    serialized.length > budgets.maxContextChars &&
    (candidatesIncluded > 2 || documentsIncluded > 1 || shrink > 0.35)
  ) {
    truncated = true;
    if (candidatesIncluded > documentsIncluded && candidatesIncluded > 2) {
      candidatesIncluded -= 1;
    } else if (documentsIncluded > 1) {
      documentsIncluded -= 1;
    } else {
      shrink = Math.max(0.35, shrink - 0.15);
    }
    ctx = build(candidatesIncluded, documentsIncluded, shrink);
    serialized = serializeContext(ctx);
  }

  if (serialized.length > budgets.maxContextChars) {
    // Try an essential minimum context before failing closed.
    const essentialQuestions = questions.slice(0, 1).map((q) => ({
      id: q.id.slice(0, 48),
      intent: q.intent,
      status: q.status,
      text: q.text.slice(0, 96),
      domainHints: q.domainHints.slice(0, 1).map((d) => d.slice(0, 48)),
      supportingDocIds: q.supportingDocIds.slice(0, 2),
    }));
    const essential: LabV2DirectorInvestigativeContext = {
      candidateSources: [],
      evidenceDocuments: [],
      questions: essentialQuestions,
      evidenceGaps: evidenceGaps.slice(0, 1).map((g) => g.slice(0, 96)),
      recentToolOutcomes: [],
      verificationFeedback: {
        verified: state.verified,
        ...(state.holdReason ? { holdReason: state.holdReason.slice(0, 120) } : {}),
        notes: [],
      },
      selection: {
        candidateTotal: candidateRows.length,
        candidatesIncluded: 0,
        documentTotal: evidenceRows.length,
        documentsIncluded: 0,
        toolOutcomeTotal,
        toolOutcomesIncluded: 0,
        truncated: true,
        budgets: {
          maxContextChars: budgets.maxContextChars,
          maxCandidates: budgets.maxCandidates,
          maxDocuments: budgets.maxDocuments,
          excerptChars: 0,
        },
        estimatedTokens: 0,
      },
    };
    const essentialSerialized = serializeContext(essential);
    if (essentialSerialized.length > budgets.maxContextChars) {
      throw buildFailClosedError({
        maxContextChars: budgets.maxContextChars,
        actualChars: serialized.length,
        essentialChars: essentialSerialized.length,
      });
    }
    usedEssentialFallback = true;
    ctx = essential;
    serialized = essentialSerialized;
  }

  ctx.selection.estimatedTokens = estimateTokens(serialized);
  ctx.selection.truncated =
    truncated || usedEssentialFallback || serialized.length > budgets.maxContextChars;
  return ctx;
}

/** Compact fingerprint for checkpoint / diagnostics (not a security boundary). */
export function labV2DirectorContextFingerprint(
  ctx: LabV2DirectorInvestigativeContext,
): string {
  const key = [
    ctx.candidateSources.map((c) => c.id).join(","),
    ctx.evidenceDocuments.map((d) => `${d.id}:${d.excerptLocation}`).join(","),
    ctx.questions.map((q) => `${q.id}:${q.status}`).join(","),
    ctx.evidenceGaps.length,
    ctx.recentToolOutcomes.map((t) => `${t.tool}:${t.ok}`).join(","),
    ctx.selection.truncated ? "t" : "f",
  ].join("|");
  return estimateTokens(key).toString(16) + ":" + key.length.toString(16);
}
