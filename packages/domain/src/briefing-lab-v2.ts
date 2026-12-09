/**
 * Briefing Lab V2 — contracts for the bounded investigative agent (Lab-only).
 * Additive: does not change production Briefing / Horizon / Following / Discovery.
 *
 * Founder corrections baked in:
 * - HOLD (no heuristic narrative) when inference for narrative/verify is exhausted
 * - Semantic claim-to-evidence required for consequential claims
 * - Claim-specific corroboration; authoritative primary may independently establish facts
 * - Pre-reserve narrative / verification / edition review before investigative spend
 * - No forced four-section reader format (body + claim ledger)
 * - Extract costs separately observable
 */
import { z } from "zod";
import type { EvidencePacket } from "./phase4/evidence-packet.js";
import {
  ClaimDispositionSchema,
  ClaimVerificationClassSchema,
} from "./phase4/claim-verification.js";
import { LabCitationSchema, LabFactualClaimSchema } from "./briefing-lab.js";

export const LabResearchEngineSchema = z.enum(["v1", "v2", "v3"]);
export type LabResearchEngine = z.infer<typeof LabResearchEngineSchema>;

export const QuestionIntentSchema = z.enum([
  "primary_document",
  "dated_fact",
  "independent_corroboration",
  "counterevidence",
  "historical_analogue",
  "entity_clarify",
]);
export type QuestionIntent = z.infer<typeof QuestionIntentSchema>;

export const QuestionStatusSchema = z.enum([
  "open",
  "answered",
  "partial",
  "blocked",
  "unanswerable",
]);
export type QuestionStatus = z.infer<typeof QuestionStatusSchema>;

export const EditorialQuestionSchema = z.object({
  id: z.string().min(1),
  text: z.string().min(8),
  intent: QuestionIntentSchema,
  successCriteria: z.string().min(8),
  domainHints: z.array(z.string()).default([]),
  weight: z.number().min(0).max(1).default(0.5),
  status: QuestionStatusSchema.default("open"),
  supportingDocIds: z.array(z.string()).default([]),
  rationale: z.string().optional(),
});
export type EditorialQuestion = z.infer<typeof EditorialQuestionSchema>;

export const QuestionLedgerSchema = z.object({
  storyId: z.string().min(1),
  questions: z.array(EditorialQuestionSchema).max(6).default([]),
  mandatoryIntentsFromSlate: z.array(z.string()).default([]),
});
export type QuestionLedger = z.infer<typeof QuestionLedgerSchema>;

export const AgentToolNameSchema = z.enum([
  "propose_questions",
  "search_web",
  "discover_primary",
  "extract_content",
  "rank_and_intake",
  "evaluate_evidence",
  "verify_claims",
  "write_narrative",
  "stop",
]);
export type AgentToolName = z.infer<typeof AgentToolNameSchema>;

export const ToolResultBaseSchema = z.object({
  ok: z.boolean(),
  warnings: z.array(z.string()).default([]),
  /** Host-settled only — never trust model-claimed cost. */
  costUsd: z.number().nonnegative().default(0),
  billed: z.boolean().default(false),
  diagnostics: z.record(z.string(), z.unknown()).default({}),
});
export type ToolResultBase = z.infer<typeof ToolResultBaseSchema>;

export const SlotPolicySchema = z.object({
  reservePrimary: z.number().int().nonnegative().default(1),
  reserveIndependent: z.number().int().nonnegative().default(2),
  maxTotal: z.number().int().positive().max(20).default(12),
});
export type SlotPolicy = z.infer<typeof SlotPolicySchema>;

export const LabV2VerificationLabelSchema = z.enum([
  "grounded",
  "primary_backed",
  "corroborated",
  "verified",
  "held",
]);
export type LabV2VerificationLabel = z.infer<typeof LabV2VerificationLabelSchema>;

export const ClaimEpistemicSchema = z.enum([
  "fact",
  "attribution",
  "interpretation",
  "forecast",
  "dispute",
]);
export type ClaimEpistemic = z.infer<typeof ClaimEpistemicSchema>;

export const ClaimCorroborationModeSchema = z.enum([
  "multi_independent",
  "authoritative_primary",
  "none",
]);
export type ClaimCorroborationMode = z.infer<typeof ClaimCorroborationModeSchema>;

export const ClaimLedgerEntrySchema = z.object({
  id: z.string().min(1),
  text: z.string().min(1),
  sourceIds: z.array(z.string().min(1)).default([]),
  epistemic: ClaimEpistemicSchema.default("fact"),
  consequential: z.boolean().default(true),
  corroboration: z
    .object({
      mode: ClaimCorroborationModeSchema.default("none"),
      independentGroupIds: z.array(z.string()).default([]),
      primaryDocIds: z.array(z.string()).default([]),
    })
    .default({
      mode: "none",
      independentGroupIds: [],
      primaryDocIds: [],
    }),
  verification: z
    .object({
      lexicalOk: z.boolean().default(false),
      /** null when not required / not run */
      semanticOk: z.boolean().nullable().default(null),
      class: ClaimVerificationClassSchema.default("unsupported"),
      disposition: ClaimDispositionSchema.default("flag"),
    })
    .default({
      lexicalOk: false,
      semanticOk: null,
      class: "unsupported",
      disposition: "flag",
    }),
});
export type ClaimLedgerEntry = z.infer<typeof ClaimLedgerEntrySchema>;

export const LabV2VerificationLabelsSchema = z.object({
  grounded: z.boolean().default(false),
  primary_backed: z.boolean().default(false),
  corroborated: z.boolean().default(false),
  verified: z.boolean().default(false),
  held: z.boolean().default(false),
});
export type LabV2VerificationLabels = z.infer<
  typeof LabV2VerificationLabelsSchema
>;

/** Lab V2 reader story — natural body; no forced four-section fields. */
export const LabV2StorySchema = z.object({
  id: z.string().min(1),
  rank: z.number().int().positive(),
  headline: z.string().min(1),
  body: z.string().min(1),
  claimLedger: z.array(ClaimLedgerEntrySchema).default([]),
  uncertaintyNotes: z.array(z.string()).default([]),
  citations: z.array(LabCitationSchema).default([]),
  sourcesUsed: z.array(z.string()).default([]),
  factualClaims: z.array(LabFactualClaimSchema).default([]),
  packetId: z.string().optional(),
  theme: z.string().optional(),
  groupId: z.string().optional(),
  whyIncluded: z.string().default(""),
  verificationLabels: LabV2VerificationLabelsSchema.default({}),
  evidenceStatus: z
    .enum([
      "verified",
      "grounded",
      "unsupported",
      "insufficient_evidence",
      "held",
    ])
    .default("insufficient_evidence"),
  accuracyGate: z.enum(["pass", "fail"]).default("fail"),
  accuracyGateReasons: z.array(z.string()).default([]),
  holdReason: z.string().optional(),
  removedByEditionReview: z.boolean().default(false),
  removalReason: z.string().optional(),
  researchEngine: z.literal("v2").default("v2"),
});
export type LabV2Story = z.infer<typeof LabV2StorySchema>;

export const LabV2BudgetPlanSchema = z.object({
  reservedForEditionReviewUsd: z.number().nonnegative(),
  reservedForNarrativeSynthesisUsd: z.number().nonnegative(),
  reservedForClaimVerificationUsd: z.number().nonnegative(),
  investigativeHeadroomUsd: z.number().nonnegative(),
  extractBudgetUsd: z.number().nonnegative(),
  searchBudgetUsd: z.number().nonnegative(),
  totalCeilingUsd: z.number().nonnegative(),
});
export type LabV2BudgetPlan = z.infer<typeof LabV2BudgetPlanSchema>;

export const LabV2ToolTraceEntrySchema = z.object({
  turn: z.number().int().nonnegative(),
  /**
   * Optional: director validation / malformed-response diagnostics may omit a
   * concrete tool when the model payload had no usable tool name.
   */
  tool: AgentToolNameSchema.optional(),
  ok: z.boolean(),
  costUsd: z.number().nonnegative().default(0),
  billed: z.boolean().default(false),
  /** search | extract | inference | none */
  costKind: z
    .enum(["search", "extract", "inference", "none"])
    .default("none"),
  summary: z.string().default(""),
  diagnostics: z.record(z.string(), z.unknown()).default({}),
});
export type LabV2ToolTraceEntry = z.infer<typeof LabV2ToolTraceEntrySchema>;

export const LabV2StoryCostBreakdownSchema = z.object({
  searchCostUsd: z.number().nonnegative().default(0),
  extractCostUsd: z.number().nonnegative().default(0),
  agentInferenceUsd: z.number().nonnegative().default(0),
  narrativeUsd: z.number().nonnegative().default(0),
  verificationUsd: z.number().nonnegative().default(0),
  editionReviewUsd: z.number().nonnegative().default(0),
});
export type LabV2StoryCostBreakdown = z.infer<
  typeof LabV2StoryCostBreakdownSchema
>;

export const LabV2StoryDiagnosticsSchema = z.object({
  storyId: z.string(),
  questionLedger: QuestionLedgerSchema.optional(),
  toolTrace: z.array(LabV2ToolTraceEntrySchema).default([]),
  costs: LabV2StoryCostBreakdownSchema.default({}),
  verificationLabels: LabV2VerificationLabelsSchema.default({}),
  holdReason: z.string().optional(),
  /** investigation | convergence — final phase when the story ended. */
  lifecyclePhase: z.enum(["investigation", "convergence"]).optional(),
  /** Director HOLD rationale when decision=hold (may equal holdReason suffix). */
  directorHoldRationale: z.string().optional(),
  unresolvedQuestionIds: z.array(z.string()).default([]),
  primaryDocCount: z.number().int().nonnegative().default(0),
  independentGroupCount: z.number().int().nonnegative().default(0),
  aggregatorDemotedCount: z.number().int().nonnegative().default(0),
});
export type LabV2StoryDiagnostics = z.infer<typeof LabV2StoryDiagnosticsSchema>;

/** Aggregator / SEO / UGC hosts — hard demotion unless no better option. */
export const LAB_V2_AGGREGATOR_DENYLIST: readonly string[] = [
  "news.yahoo.com",
  "yahoo.com",
  "msn.com",
  "www.msn.com",
  "aol.com",
  "www.aol.com",
  "news.google.com",
  "flipboard.com",
  "newsbreak.com",
  "smartnews.com",
  "youtube.com",
  "www.youtube.com",
  "youtu.be",
  "x.com",
  "twitter.com",
  "medium.com",
  "www.medium.com",
  "reddit.com",
  "www.reddit.com",
] as const;

export type RankCandidateInput = {
  id: string;
  url: string;
  title: string;
  snippet: string;
  publisher?: string;
  sourceClass: "primary" | "wire" | "secondary" | "opinion" | "dataset";
  independenceGroup: string;
  vendorScore?: number;
  /** Open question texts for relevance. */
  questionTexts?: string[];
  entityHints?: string[];
  /** Already-intaken doc ids — info-gain penalty when redundant. */
  intakenUrls?: Set<string>;
};

export type RankedCandidate = RankCandidateInput & {
  demotionReasons: string[];
  score: number;
  authority: number;
  relevance: number;
  independence: number;
  infoGain: number;
  demotion: number;
};

function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

export function isAggregatorHost(urlOrHost: string): boolean {
  const host = urlOrHost.includes("/")
    ? hostnameOf(urlOrHost)
    : urlOrHost.toLowerCase().replace(/^www\./, "");
  return LAB_V2_AGGREGATOR_DENYLIST.some(
    (d) => host === d.replace(/^www\./, "") || host.endsWith(`.${d.replace(/^www\./, "")}`),
  );
}

function tokenOverlap(a: string, b: string): number {
  const ta = new Set(
    a
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length > 2),
  );
  const tb = b
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 2);
  if (ta.size === 0 || tb.length === 0) return 0;
  let hit = 0;
  for (const t of tb) if (ta.has(t)) hit += 1;
  return hit / Math.max(tb.length, 1);
}

/**
 * Deterministic editorial ranker:
 * score = wA*authority + wR*relevance + wI*independence + wG*infoGain - wD*demotion
 */
export function scoreLabV2Candidate(c: RankCandidateInput): RankedCandidate {
  const demotionReasons: string[] = [];
  let authority = 0.25;
  if (c.sourceClass === "primary") authority = 1;
  else if (c.sourceClass === "wire") authority = 0.55;
  else if (c.sourceClass === "secondary") authority = 0.4;
  else if (c.sourceClass === "dataset") authority = 0.7;

  const host = hostnameOf(c.url);
  if (/\.(gov|mil)$/i.test(host) || host.endsWith(".gov")) authority = Math.max(authority, 0.95);

  const qText = [...(c.questionTexts ?? []), ...(c.entityHints ?? [])].join(" ");
  const entityHit = (c.entityHints ?? []).some((e) =>
    `${c.title} ${c.snippet}`.toLowerCase().includes(e.toLowerCase()),
  );
  const relevance = Math.min(
    1,
    0.35 * tokenOverlap(qText, `${c.title} ${c.snippet}`) +
      0.25 * (c.vendorScore ?? 0) +
      (entityHit ? 0.4 : 0),
  );

  const independence =
    c.sourceClass === "primary" ? 0.9 : c.sourceClass === "wire" ? 0.45 : 0.55;

  const already = c.intakenUrls?.has(c.url) ?? false;
  const infoGain = already ? 0.05 : 0.7 + 0.3 * relevance;

  let demotion = 0;
  if (isAggregatorHost(c.url)) {
    demotion += 0.85;
    demotionReasons.push("aggregator_or_ugc");
  }
  if (/primary source|official statement/i.test(c.title) && c.sourceClass !== "primary") {
    demotion += 0.15;
    demotionReasons.push("seo_primary_bait_title");
  }

  const wA = 0.32;
  const wR = 0.28;
  const wI = 0.18;
  const wG = 0.14;
  const wD = 0.45;
  const score = Number(
    (
      wA * authority +
      wR * relevance +
      wI * independence +
      wG * infoGain -
      wD * demotion
    ).toFixed(4),
  );

  return {
    ...c,
    demotionReasons,
    score,
    authority,
    relevance,
    independence,
    infoGain,
    demotion,
  };
}

export function rankLabV2Candidates(
  candidates: RankCandidateInput[],
): RankedCandidate[] {
  return candidates
    .map(scoreLabV2Candidate)
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
}

/**
 * Fill reserved primary / independent slots first, then remaining by score.
 */
export function selectWithSlotPolicy(
  ranked: RankedCandidate[],
  policy: SlotPolicy,
): { selected: RankedCandidate[]; demoted: RankedCandidate[] } {
  const selected: RankedCandidate[] = [];
  const used = new Set<string>();
  const usedGroups = new Set<string>();

  const take = (c: RankedCandidate) => {
    if (used.has(c.id) || used.has(c.url)) return false;
    if (selected.length >= policy.maxTotal) return false;
    selected.push(c);
    used.add(c.id);
    used.add(c.url);
    usedGroups.add(c.independenceGroup);
    return true;
  };

  // Primary reserved slots
  let primaryTaken = 0;
  for (const c of ranked) {
    if (primaryTaken >= policy.reservePrimary) break;
    if (c.sourceClass === "primary" && !isAggregatorHost(c.url)) {
      if (take(c)) primaryTaken += 1;
    }
  }

  // Independent reserved slots (novel groups, non-aggregator preferred)
  let indTaken = 0;
  for (const c of ranked) {
    if (indTaken >= policy.reserveIndependent) break;
    if (used.has(c.id) || used.has(c.url)) continue;
    if (isAggregatorHost(c.url)) continue;
    if (usedGroups.has(c.independenceGroup)) continue;
    if (take(c)) indTaken += 1;
  }

  // Remaining by score
  for (const c of ranked) {
    if (selected.length >= policy.maxTotal) break;
    take(c);
  }

  const demoted = ranked.filter((c) => !used.has(c.id) && !used.has(c.url));
  return { selected, demoted };
}

/** Pre-reserve post-research stages before investigative spend. */
export function planLabV2Budget(input: {
  totalCeilingUsd: number;
  storyCount: number;
  /** Per-story narrative reserve (default conservative). */
  narrativePerStoryUsd?: number;
  verificationPerStoryUsd?: number;
  editionReviewUsd?: number;
  extractBudgetShare?: number;
}): LabV2BudgetPlan {
  const stories = Math.max(1, input.storyCount);
  const narrativePer = input.narrativePerStoryUsd ?? 0.02;
  const verifyPer = input.verificationPerStoryUsd ?? 0.01;
  const edition = input.editionReviewUsd ?? 0.05;
  const reservedForNarrativeSynthesisUsd = Number(
    (narrativePer * stories).toFixed(6),
  );
  const reservedForClaimVerificationUsd = Number(
    (verifyPer * stories).toFixed(6),
  );
  const reservedForEditionReviewUsd = Number(edition.toFixed(6));
  const reserved =
    reservedForNarrativeSynthesisUsd +
    reservedForClaimVerificationUsd +
    reservedForEditionReviewUsd;
  const investigativeHeadroomUsd = Number(
    Math.max(0, input.totalCeilingUsd - reserved).toFixed(6),
  );
  const extractShare = input.extractBudgetShare ?? 0.35;
  const extractBudgetUsd = Number(
    (investigativeHeadroomUsd * extractShare).toFixed(6),
  );
  const searchBudgetUsd = Number(
    (investigativeHeadroomUsd - extractBudgetUsd).toFixed(6),
  );
  return LabV2BudgetPlanSchema.parse({
    reservedForEditionReviewUsd,
    reservedForNarrativeSynthesisUsd,
    reservedForClaimVerificationUsd,
    investigativeHeadroomUsd,
    extractBudgetUsd,
    searchBudgetUsd,
    totalCeilingUsd: input.totalCeilingUsd,
  });
}

/** Reject SEO-bait-only success criteria. */
export function isSeoBaitSuccessCriteria(criteria: string): boolean {
  const t = criteria.trim().toLowerCase();
  return (
    t === "primary source" ||
    t === "official statement" ||
    /^find (a |the )?(primary source|official)/i.test(t)
  );
}

/** Questions must carry entity/action/date hooks — not enum-only. */
export function questionLooksSpecific(q: Pick<EditorialQuestion, "text">): boolean {
  const t = q.text.trim();
  if (t.length < 20) return false;
  if (/^(primary_source|development|historical_context)$/i.test(t)) return false;
  const hasHook =
    /\b(20\d{2}|january|february|march|april|may|june|july|august|september|october|november|december|[A-Z][a-z]+|[A-Z]{2,})\b/.test(
      t,
    ) || /\b(who|what|when|where|whether|how much|which)\b/i.test(t);
  return hasHook;
}

/**
 * Deterministic excerpt-presence helper for offline unit tests / ranker fixtures.
 * NOT Lab V2 semantic verification — consequential claims require a SemanticClaimAssessor
 * outcome (supported | contradicted | insufficient), never this heuristic alone.
 * @deprecated Prefer MockSemanticClaimAssessor / LlmSemanticClaimAssessor in V2 verify path.
 */
export function semanticClaimSupportedByEvidence(
  claimText: string,
  excerpts: string[],
): boolean {
  const claim = claimText.toLowerCase().replace(/\s+/g, " ").trim();
  if (!claim || excerpts.length === 0) return false;

  const claimTokens = claim
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 2 && !STOP.has(t));
  if (claimTokens.length < 3) return false;

  const dateOrNum = /\b(20\d{2}|\d+(?:\.\d+)?%?|\d{1,3}(?:,\d{3})+)\b/;
  const action =
    /\b(announced|cut|raised|held|approved|passed|filed|said|reported|confirmed|decided|issued|signed|voted|published)\b/i;

  for (const ex of excerpts) {
    const hay = ex.toLowerCase();
    const hits = claimTokens.filter((t) => hay.includes(t)).length;
    const coverage = hits / claimTokens.length;
    // Require strong coverage plus structural signal — not bare keyword overlap.
    if (coverage >= 0.7 && (dateOrNum.test(hay) || action.test(hay))) {
      // Co-location: at least one distinctive multi-word fragment from the claim.
      const fragments = claim
        .split(/[,.;]/)
        .map((s) => s.trim())
        .filter((s) => s.split(/\s+/).length >= 3);
      if (fragments.some((f) => hay.includes(f.slice(0, Math.min(f.length, 48))))) {
        return true;
      }
      // Or: majority of claim tokens in order-preserving subsequence of one sentence.
      const sentences = hay.split(/[.!?]+/);
      for (const sent of sentences) {
        let idx = 0;
        for (const t of claimTokens) {
          const at = sent.indexOf(t, idx);
          if (at >= 0) idx = at + t.length;
        }
        const ordered = claimTokens.filter((t) => sent.includes(t)).length;
        if (ordered / claimTokens.length >= 0.75 && ordered >= 4) return true;
      }
    }
  }
  return false;
}

const STOP = new Set([
  "the",
  "and",
  "for",
  "that",
  "with",
  "from",
  "this",
  "were",
  "was",
  "are",
  "been",
  "have",
  "has",
  "had",
  "will",
  "would",
  "could",
  "should",
  "their",
  "there",
  "about",
  "into",
  "over",
  "under",
  "after",
  "before",
  "than",
  "then",
  "also",
  "said",
]);

/** Sentence-completeness gate for journalistic body prose. */
export function bodyPassesCompletenessGate(body: string): {
  pass: boolean;
  reasons: string[];
} {
  const reasons: string[] = [];
  const text = body.replace(/\s+/g, " ").trim();
  if (text.length < 80) reasons.push("BODY_TOO_SHORT");
  const sentences = text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (sentences.length < 2) reasons.push("BODY_NEEDS_TWO_SENTENCES");
  const incomplete = sentences.filter(
    (s) => !/[.!?]"?$/.test(s) || /,\s*$/.test(s) || /\b(and|or|but|the|a|an|to|of)\s*$/i.test(s),
  );
  if (incomplete.length > 0) reasons.push("INCOMPLETE_SENTENCE");
  // Mid-clause truncation markers
  if (/\b(according to|said that|which|who)\s*$/i.test(text)) {
    reasons.push("MID_CLAUSE_TRUNCATION");
  }
  return { pass: reasons.length === 0, reasons };
}

const NARRATIVE_STOP = new Set([
  "the", "and", "for", "that", "with", "from", "this", "were", "was", "are",
  "been", "have", "has", "had", "will", "would", "could", "should", "their",
  "there", "about", "into", "over", "under", "after", "before", "than", "then",
  "also", "said", "a", "an", "of", "to", "in", "on", "by", "as", "or", "at",
]);

/**
 * Extract consequential factual assertions from a finished narrative body.
 * Does NOT require numbers/dates — any factual predicate assertion qualifies.
 * Hedging/color-only sentences without a factual predicate are excluded.
 */
export function extractConsequentialNarrativeClaims(body: string): string[] {
  const text = body.replace(/\s+/g, " ").trim();
  if (!text) return [];
  const sentences = text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 28);
  return sentences.filter((s) => {
    if (/^(however|meanwhile|separately|overall|still)\b/i.test(s) && s.length < 50) {
      return false;
    }
    const hasFactualPredicate =
      /\b(announced|cut|raised|held|approved|passed|filed|reported|confirmed|decided|issued|signed|voted|published|disclosed|determined|lower(?:ed|ing)?|denied|rejected|blocked|authorized|ordered|ruled|found|concluded|stated|said|accused|alleged|warned|claimed|acknowledged|conceded|established|revealed|showed|demonstrated)\b/i.test(
        s,
      ) ||
      /\b(is|are|was|were|has|have|had)\b.+\b(responsible|liable|illegal|unlawful|authorized|confirmed|approved)\b/i.test(
        s,
      ) ||
      /\baccording to\b/i.test(s);
    const looksLikeColorOnly =
      /^(investors|markets|observers|analysts)\b.+\b(reacted|watched|awaited|priced in)\b/i.test(
        s,
      ) && !/\b(20\d{2}|\d+\s*basis|\d+%)\b/.test(s);
    return hasFactualPredicate && !looksLikeColorOnly;
  });
}

function contentTokens(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 2 && !NARRATIVE_STOP.has(t));
}

const NEGATION_RE =
  /\b(not|no|never|neither|nor|without|cannot|can't|won't|didn't|did not|doesn't|does not|hasn't|has not|haven't|have not|wasn't|was not|weren't|were not|failed to|refused to|denied)\b/i;

function polarityScore(text: string): number {
  const matches = text.toLowerCase().match(new RegExp(NEGATION_RE.source, "gi"));
  return (matches?.length ?? 0) % 2; // 0 affirmative-ish, 1 negated-ish
}

function stripPolarity(text: string): string {
  return text
    .toLowerCase()
    .replace(new RegExp(NEGATION_RE.source, "gi"), " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Semantic-ish narrative↔ledger match: entailment of factual predicate,
 * with explicit contradiction when polarity flips on the same content.
 * Keyword overlap alone is not support.
 */
export function narrativeAssertionLedgerRelation(
  assertion: string,
  ledgerClaim: string,
): "supported" | "contradicted" | "insufficient" {
  const a = assertion.toLowerCase().replace(/\s+/g, " ").trim();
  const c = ledgerClaim.toLowerCase().replace(/\s+/g, " ").trim();
  if (!a || !c) return "insufficient";

  const aCore = stripPolarity(a);
  const cCore = stripPolarity(c);
  const aToks = contentTokens(aCore);
  const cToks = contentTokens(cCore);
  if (aToks.length < 3 || cToks.length < 3) return "insufficient";

  const cSet = new Set(cToks);
  const overlap =
    aToks.filter((t) => cSet.has(t)).length /
    Math.max(aToks.length, cToks.length);
  // Require strong content alignment before polarity can support or contradict.
  const orderedOk = (() => {
    const shorter = aToks.length <= cToks.length ? aToks : cToks;
    const longerText = aToks.length <= cToks.length ? cCore : aCore;
    let idx = 0;
    let hits = 0;
    for (const t of shorter) {
      const at = longerText.indexOf(t, idx);
      if (at >= 0) {
        hits += 1;
        idx = at + t.length;
      }
    }
    return hits / shorter.length >= 0.7 && shorter.length >= 4;
  })();

  const aligned =
    overlap >= 0.55 ||
    orderedOk ||
    aCore.includes(cCore.slice(0, Math.min(64, cCore.length))) ||
    cCore.includes(aCore.slice(0, Math.min(64, aCore.length)));

  if (!aligned) return "insufficient";

  const aPol = polarityScore(a);
  const cPol = polarityScore(c);
  if (aPol !== cPol) return "contradicted";

  // Affirmative alignment still needs a predicate span — not bare keyword soup.
  if (overlap < 0.45 && !orderedOk) return "insufficient";
  return "supported";
}

/**
 * Independently verify that every consequential narrative assertion is
 * represented in the claim ledger with semantic support (not keyword alone).
 * Missing, contradicted, or unsupported assertions block publication.
 */
export function narrativeClaimCoverage(input: {
  body: string;
  claimLedger: Array<{ text: string; consequential?: boolean }>;
}): {
  covered: boolean;
  missing: string[];
  contradicted: string[];
  unsupported: string[];
  extracted: string[];
} {
  const extracted = extractConsequentialNarrativeClaims(input.body);
  const ledger = input.claimLedger.filter(
    (c) => c.consequential !== false && c.text.trim().length > 0,
  );
  if (extracted.length === 0) {
    return {
      covered: ledger.length > 0,
      missing: [],
      contradicted: [],
      unsupported: [],
      extracted,
    };
  }
  if (ledger.length === 0) {
    return {
      covered: false,
      missing: extracted,
      contradicted: [],
      unsupported: extracted,
      extracted,
    };
  }

  const missing: string[] = [];
  const contradicted: string[] = [];
  const unsupported: string[] = [];

  for (const assertion of extracted) {
    const relations = ledger.map((c) =>
      narrativeAssertionLedgerRelation(assertion, c.text),
    );
    if (relations.some((r) => r === "contradicted")) {
      contradicted.push(assertion);
      continue;
    }
    if (relations.some((r) => r === "supported")) {
      continue;
    }
    missing.push(assertion);
    unsupported.push(assertion);
  }

  return {
    covered:
      missing.length === 0 &&
      contradicted.length === 0 &&
      unsupported.length === 0,
    missing,
    contradicted,
    unsupported,
    extracted,
  };
}

export function assessClaimCorroboration(input: {
  claim: Pick<ClaimLedgerEntry, "text" | "sourceIds" | "consequential" | "epistemic">;
  packet: EvidencePacket;
  /** When true, a single primary/connector doc may establish this claim. */
  allowAuthoritativePrimary?: boolean;
  /**
   * Required for authoritative_primary: true only when a real semantic assessor
   * returned `supported` for this claim against cited primary excerpts.
   * Keyword/heuristic presence checks must not set this.
   */
  semanticSupported?: boolean | null;
}): ClaimLedgerEntry["corroboration"] {
  const docs = input.packet.documents ?? [];
  const byId = new Map(docs.map((d) => [d.id, d]));
  const groups = new Set<string>();
  const primaryDocIds: string[] = [];
  for (const sid of input.claim.sourceIds) {
    const doc = byId.get(sid);
    if (!doc) continue;
    groups.add(doc.independenceGroup || doc.publisher || doc.id);
    if (doc.sourceClass === "primary") primaryDocIds.push(doc.id);
  }

  if (
    input.allowAuthoritativePrimary !== false &&
    primaryDocIds.length >= 1 &&
    (input.claim.epistemic === "fact" || input.claim.consequential) &&
    input.semanticSupported === true
  ) {
    // Authoritative primary may independently establish dated institutional facts
    // only when semantic assessment explicitly supported the claim.
    return {
      mode: "authoritative_primary",
      independentGroupIds: [...groups],
      primaryDocIds,
    };
  }

  if (groups.size >= 2) {
    return {
      mode: "multi_independent",
      independentGroupIds: [...groups],
      primaryDocIds,
    };
  }

  return {
    mode: "none",
    independentGroupIds: [...groups],
    primaryDocIds,
  };
}

/**
 * Story-level V2 verification labels (founder-corrected publication policy).
 */
export function computeLabV2VerificationLabels(input: {
  claimLedger: ClaimLedgerEntry[];
  packet: EvidencePacket | null | undefined;
  primaryQuestionAnswered: boolean;
  holdReason?: string;
}): LabV2VerificationLabels {
  if (input.holdReason) {
    return LabV2VerificationLabelsSchema.parse({
      grounded: false,
      primary_backed: false,
      corroborated: false,
      verified: false,
      held: true,
    });
  }

  const packet = input.packet;
  const claims = input.claimLedger;
  if (!packet || claims.length === 0) {
    return LabV2VerificationLabelsSchema.parse({ held: false });
  }

  const allow = new Set(
    [
      ...packet.documents.map((d) => d.id.toLowerCase()),
      ...packet.documents.map((d) => d.publisher.toLowerCase()),
      ...packet.documents.map((d) => d.url.toLowerCase()),
    ].filter(Boolean),
  );

  const grounded = claims.every(
    (c) =>
      c.sourceIds.length > 0 &&
      c.sourceIds.every((s) => allow.has(s.toLowerCase())) &&
      c.verification.lexicalOk,
  );

  const primary_backed =
    input.primaryQuestionAnswered ||
    (packet.documents.some((d) => d.sourceClass === "primary") &&
      claims.some((c) =>
        c.corroboration.primaryDocIds.some((id) => c.sourceIds.includes(id)),
      ));

  const consequential = claims.filter((c) => c.consequential);
  const corroborated =
    consequential.length > 0 &&
    consequential.every(
      (c) =>
        c.corroboration.mode === "multi_independent" ||
        c.corroboration.mode === "authoritative_primary",
    );

  // Consequential claims require semantic pass — lexical alone cannot verify.
  const semanticOk =
    consequential.length === 0 ||
    consequential.every((c) => c.verification.semanticOk === true);

  const verified = grounded && corroborated && semanticOk && (
    !needsPrimaryForVerified(claims) || primary_backed
  );

  return LabV2VerificationLabelsSchema.parse({
    grounded,
    primary_backed,
    corroborated,
    verified,
    held: false,
  });
}

function needsPrimaryForVerified(claims: ClaimLedgerEntry[]): boolean {
  // If any claim relies on authoritative_primary, primary_backed is inherent.
  // If slate required primary and only multi_independent secondary — still OK
  // for claims that don't need primary; primary_backed checked by caller intent.
  return claims.some((c) => c.corroboration.mode === "authoritative_primary");
}

/** Map slate research objective enums → mandatory question intents. */
export function slateObjectivesToMandatoryIntents(
  objectives: string[],
): QuestionIntent[] {
  const out: QuestionIntent[] = [];
  for (const o of objectives) {
    if (o === "primary_source") out.push("primary_document");
    else if (o === "competing_perspectives") out.push("counterevidence");
    else if (o === "historical_context") out.push("historical_analogue");
    else if (o === "evidence_gaps") out.push("dated_fact");
    else if (o === "development") out.push("dated_fact");
  }
  if (!out.includes("dated_fact")) out.unshift("dated_fact");
  return [...new Set(out)];
}
