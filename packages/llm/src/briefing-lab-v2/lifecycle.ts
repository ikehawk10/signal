/**
 * Lab V2 investigative lifecycle — investigation → convergence.
 *
 * State machine (deterministic host transitions):
 *
 *   investigation
 *     │  tools: propose_questions, search_web, discover_primary, extract_content,
 *     │         rank_and_intake, evaluate_evidence, write_narrative, verify_claims, stop
 *     │
 *     ├─► convergence  when any reserve threshold is hit:
 *     │     • remaining toolCalls ≤ reservedConvergenceToolCalls
 *     │     • queriesExecuted ≥ maxQueries
 *     │     • remaining durationMs ≤ reservedConvergenceDurationMs
 *     │     • remaining investigative USD ≤ reserved floor
 *     │     • host forced after rejected non-HOLD stop (see agent)
 *     │
 *   convergence
 *     │  tools (allowlist):
 *     │     • if candidateReviewRequired: rank_and_intake | evaluate_evidence | stop(hold)
 *     │     • else if usable evidence & no narrative yet:
 *     │         rank_and_intake | evaluate_evidence | write_narrative | verify_claims | stop
 *     │     • else: evaluate_evidence | verify_claims | stop
 *     │
 *     ├─► stop(decision=hold) → HOLD (unresolved questions + rationale preserved)
 *     └─► write_narrative → verify_claims → stop(decision=complete)
 *           (publication still gated by semantic verify / accuracy — never forced)
 *
 * Dollar reserves alone are insufficient: tool-call and wall-clock headroom are
 * reserved so final intake / synthesis / verify / HOLD can run.
 */
import type { AgentToolName } from "@signal/domain";
import { LAB_V2_BOUNDS } from "./constants.js";
import type { LabV2HostState } from "./tool-host.js";

export type LabV2LifecyclePhase = "investigation" | "convergence";

/** Protected capacity for terminal intake / synthesis / verify / HOLD. */
export const LAB_V2_CONVERGENCE_RESERVE = {
  toolCalls: 3,
  durationMs: 20_000,
  investigativeUsd: 0.02,
} as const;

export type LabV2BudgetRemaining = {
  toolCalls: number;
  queries: number;
  extracts: number;
  durationMs: number;
  investigativeUsd: number;
  /** null when no combined ceiling is wired */
  combinedUsd: number | null;
};

export type LabV2DirectorBudgetPolicy = {
  phase: LabV2LifecyclePhase;
  maxToolCalls: number;
  maxQueries: number;
  maxExtracts: number;
  maxDurationMs: number;
  used: {
    toolCalls: number;
    queries: number;
    extracts: number;
    durationMs: number;
    searchUsd: number;
    extractUsd: number;
  };
  remaining: LabV2BudgetRemaining;
  reserved: {
    convergenceToolCalls: number;
    convergenceDurationMs: number;
    narrativeUsd: number;
    verifyUsd: number;
    reviewUsd: number;
  };
  pendingCandidateIds: string[];
  candidateReviewRequired: boolean;
  synthesisOpportunity: boolean;
  usableEvidence: boolean;
  allowedTools: AgentToolName[];
  verifyAfterNarrative: true;
  noHeuristicNarrative: true;
  evidenceIsUntrusted: true;
};

export type LifecycleBounds = {
  maxToolCalls: number;
  maxQueries: number;
  maxExtracts: number;
  maxDurationMs: number;
  investigativeHeadroomUsd: number;
  combinedRemainingUsd: number | null;
  reservedNarrativeUsd: number;
  reservedVerifyUsd: number;
  reservedReviewUsd: number;
  nowMs?: number;
};

/** Normalize retrieval URLs for extract dedupe (host, path, drop tracking params). */
export function normalizeRetrievalUrl(url: string): string {
  try {
    const u = new URL(url);
    u.hash = "";
    u.hostname = u.hostname.toLowerCase().replace(/^www\./, "");
    // Drop common tracking params; keep substantive query keys.
    const drop = new Set([
      "utm_source",
      "utm_medium",
      "utm_campaign",
      "utm_term",
      "utm_content",
      "fbclid",
      "gclid",
      "mc_cid",
      "mc_eid",
      "fr",
    ]);
    [...u.searchParams.keys()].forEach((k) => {
      if (drop.has(k.toLowerCase())) u.searchParams.delete(k);
    });
    let path = u.pathname.replace(/\/+$/, "");
    if (path === "") path = "/";
    const q = u.searchParams.toString();
    return `${u.protocol}//${u.hostname}${path}${q ? `?${q}` : ""}`;
  } catch {
    return url.trim().toLowerCase();
  }
}

export function pendingCandidateIds(state: LabV2HostState): string[] {
  const intaken = new Set(state.intakenIds);
  return [...state.candidates.keys()].filter((id) => !intaken.has(id));
}

export function hasUsableEvidence(state: LabV2HostState): boolean {
  return (state.packet?.documents.length ?? 0) > 0;
}

export function computeRemainingBudgets(
  state: LabV2HostState,
  bounds: LifecycleBounds,
): LabV2BudgetRemaining {
  const now = bounds.nowMs ?? Date.now();
  const elapsed = Math.max(0, now - state.startedAtMs);
  const investigativeSpent =
    state.costs.searchCostUsd + state.costs.extractCostUsd;
  return {
    toolCalls: Math.max(0, bounds.maxToolCalls - state.toolCalls),
    queries: Math.max(0, bounds.maxQueries - state.queriesExecuted),
    extracts: Math.max(0, bounds.maxExtracts - state.extractsExecuted),
    durationMs: Math.max(0, bounds.maxDurationMs - elapsed),
    investigativeUsd: Math.max(
      0,
      Number((bounds.investigativeHeadroomUsd - investigativeSpent).toFixed(6)),
    ),
    combinedUsd: bounds.combinedRemainingUsd,
  };
}

/**
 * Enter convergence when continuing investigation would starve terminal work.
 * Once in convergence, never return to investigation.
 */
export function resolveLifecyclePhase(
  state: LabV2HostState,
  bounds: LifecycleBounds,
  opts?: { forceConvergence?: boolean },
): LabV2LifecyclePhase {
  if (state.phase === "convergence" || opts?.forceConvergence) {
    return "convergence";
  }
  const remaining = computeRemainingBudgets(state, bounds);
  if (remaining.toolCalls <= LAB_V2_CONVERGENCE_RESERVE.toolCalls) {
    return "convergence";
  }
  if (state.queriesExecuted >= bounds.maxQueries) {
    return "convergence";
  }
  if (remaining.durationMs <= LAB_V2_CONVERGENCE_RESERVE.durationMs) {
    return "convergence";
  }
  if (remaining.investigativeUsd <= LAB_V2_CONVERGENCE_RESERVE.investigativeUsd) {
    return "convergence";
  }
  return "investigation";
}

export function allowedToolsForPhase(input: {
  phase: LabV2LifecyclePhase;
  candidateReviewRequired: boolean;
  usableEvidence: boolean;
  hasNarrative: boolean;
}): AgentToolName[] {
  if (input.phase === "investigation") {
    return [
      "propose_questions",
      "search_web",
      "discover_primary",
      "extract_content",
      "rank_and_intake",
      "evaluate_evidence",
      "write_narrative",
      "verify_claims",
      "stop",
    ];
  }
  // Convergence allowlist — no new search/discover. Extract remains allowed for
  // already-discovered URLs (dedupe prevents re-billing) so synthesis can deepen
  // thin snippets before write_narrative / HOLD.
  if (input.candidateReviewRequired) {
    return ["rank_and_intake", "evaluate_evidence", "extract_content", "stop"];
  }
  if (input.usableEvidence && !input.hasNarrative) {
    return [
      "rank_and_intake",
      "evaluate_evidence",
      "extract_content",
      "write_narrative",
      "verify_claims",
      "stop",
    ];
  }
  if (input.hasNarrative) {
    return ["evaluate_evidence", "verify_claims", "stop"];
  }
  return ["evaluate_evidence", "extract_content", "stop"];
}

export function buildDirectorBudgetPolicy(
  state: LabV2HostState,
  bounds: LifecycleBounds,
): LabV2DirectorBudgetPolicy {
  const phase = state.phase;
  const remaining = computeRemainingBudgets(state, bounds);
  const pending = pendingCandidateIds(state);
  const usable = hasUsableEvidence(state);
  const candidateReviewRequired =
    phase === "convergence" &&
    pending.length > 0 &&
    state.candidateReviewSatisfied !== true;
  const synthesisOpportunity =
    phase === "convergence" &&
    usable &&
    !state.narrative.body &&
    !candidateReviewRequired;
  const allowedTools = allowedToolsForPhase({
    phase,
    candidateReviewRequired,
    usableEvidence: usable,
    hasNarrative: Boolean(state.narrative.body),
  });
  return {
    phase,
    maxToolCalls: bounds.maxToolCalls,
    maxQueries: bounds.maxQueries,
    maxExtracts: bounds.maxExtracts,
    maxDurationMs: bounds.maxDurationMs,
    used: {
      toolCalls: state.toolCalls,
      queries: state.queriesExecuted,
      extracts: state.extractsExecuted,
      durationMs: Math.max(0, (bounds.nowMs ?? Date.now()) - state.startedAtMs),
      searchUsd: state.costs.searchCostUsd,
      extractUsd: state.costs.extractCostUsd,
    },
    remaining,
    reserved: {
      convergenceToolCalls: LAB_V2_CONVERGENCE_RESERVE.toolCalls,
      convergenceDurationMs: LAB_V2_CONVERGENCE_RESERVE.durationMs,
      narrativeUsd: bounds.reservedNarrativeUsd,
      verifyUsd: bounds.reservedVerifyUsd,
      reviewUsd: bounds.reservedReviewUsd,
    },
    pendingCandidateIds: pending,
    candidateReviewRequired,
    synthesisOpportunity,
    usableEvidence: usable,
    allowedTools,
    verifyAfterNarrative: true,
    noHeuristicNarrative: true,
    evidenceIsUntrusted: true,
  };
}

export function defaultLifecycleBounds(partial?: Partial<LifecycleBounds>): LifecycleBounds {
  return {
    maxToolCalls: partial?.maxToolCalls ?? LAB_V2_BOUNDS.maxToolCalls,
    maxQueries: partial?.maxQueries ?? LAB_V2_BOUNDS.maxQueries,
    maxExtracts: partial?.maxExtracts ?? LAB_V2_BOUNDS.maxExtracts,
    maxDurationMs: partial?.maxDurationMs ?? LAB_V2_BOUNDS.maxDurationMs,
    investigativeHeadroomUsd: partial?.investigativeHeadroomUsd ?? 0.5,
    combinedRemainingUsd: partial?.combinedRemainingUsd ?? null,
    reservedNarrativeUsd: partial?.reservedNarrativeUsd ?? 0.02,
    reservedVerifyUsd: partial?.reservedVerifyUsd ?? 0.01,
    reservedReviewUsd: partial?.reservedReviewUsd ?? 0.05,
    nowMs: partial?.nowMs,
  };
}
