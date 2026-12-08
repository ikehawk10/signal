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
 *     │  optional tools (extract / intake / evaluate) only while
 *     │     remainingToolCalls > TERMINAL_TOOL_RESERVE
 *     │  when remainingToolCalls ≤ TERMINAL_TOOL_RESERVE and usable evidence:
 *     │     allowlist FORCED to write_narrative | verify_claims | stop
 *     │     (optional tools host-rejected; cannot starve synthesis/HOLD)
 *     │
 *     ├─► stop(decision=hold) → HOLD (unresolved questions + rationale preserved)
 *     └─► write_narrative → verify_claims → stop(decision=complete)
 *           (publication still gated by semantic verify / accuracy — never forced)
 *
 * Dollar reserves alone are insufficient: tool-call and wall-clock headroom are
 * reserved so final intake / synthesis / verify / HOLD can run.
 *
 * Investigative remaining USD = headroom − (search + extract + director inference).
 * Combined remaining comes from LabCombinedBudget (ledger inference + retrieval +
 * open reserves). Director inference is NOT also recorded via recordSearchSpend —
 * that would double-count against the combined tracker.
 */
import type { AgentToolName } from "@signal/domain";
import { LAB_V2_BOUNDS } from "./constants.js";
import type { LabV2HostState } from "./tool-host.js";

export type LabV2LifecyclePhase = "investigation" | "convergence";

/** Protected capacity for entering convergence (investigation must leave headroom). */
export const LAB_V2_CONVERGENCE_RESERVE = {
  toolCalls: 3,
  durationMs: 20_000,
  investigativeUsd: 0.02,
} as const;

/**
 * Inside convergence: tool calls that must remain available for
 * write_narrative + verify_claims, or an explicit stop(HOLD).
 * Optional extract/intake/evaluate are host-banned once remaining ≤ this.
 */
export const LAB_V2_TERMINAL_TOOL_RESERVE = 2 as const;

/** Optional convergence tools that must not consume terminal capacity. */
export const LAB_V2_OPTIONAL_CONVERGENCE_TOOLS: readonly AgentToolName[] = [
  "extract_content",
  "rank_and_intake",
  "evaluate_evidence",
] as const;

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
    /** Director + repair inference attributed to the investigative loop. */
    agentInferenceUsd: number;
  };
  remaining: LabV2BudgetRemaining;
  reserved: {
    convergenceToolCalls: number;
    convergenceDurationMs: number;
    terminalToolCalls: number;
    narrativeUsd: number;
    verifyUsd: number;
    reviewUsd: number;
  };
  pendingCandidateIds: string[];
  candidateReviewRequired: boolean;
  /** True when optional tools are banned so synthesis/HOLD cannot be starved. */
  terminalBand: boolean;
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

/** Search + extract + director/repair inference (not narrative/verify stage costs). */
export function investigativeSpentUsd(state: LabV2HostState): number {
  return Number(
    (
      state.costs.searchCostUsd +
      state.costs.extractCostUsd +
      state.costs.agentInferenceUsd
    ).toFixed(6),
  );
}

export function computeRemainingBudgets(
  state: LabV2HostState,
  bounds: LifecycleBounds,
): LabV2BudgetRemaining {
  const now = bounds.nowMs ?? Date.now();
  const elapsed = Math.max(0, now - state.startedAtMs);
  const spent = investigativeSpentUsd(state);
  return {
    toolCalls: Math.max(0, bounds.maxToolCalls - state.toolCalls),
    queries: Math.max(0, bounds.maxQueries - state.queriesExecuted),
    extracts: Math.max(0, bounds.maxExtracts - state.extractsExecuted),
    durationMs: Math.max(0, bounds.maxDurationMs - elapsed),
    investigativeUsd: Math.max(
      0,
      Number((bounds.investigativeHeadroomUsd - spent).toFixed(6)),
    ),
    // Authoritative combined ceiling (already includes ledger inference + retrieval).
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

export function isTerminalBand(input: {
  phase: LabV2LifecyclePhase;
  remainingToolCalls: number;
  usableEvidence: boolean;
  hasNarrative: boolean;
}): boolean {
  return (
    input.phase === "convergence" &&
    input.usableEvidence &&
    !input.hasNarrative &&
    input.remainingToolCalls <= LAB_V2_TERMINAL_TOOL_RESERVE
  );
}

export function allowedToolsForPhase(input: {
  phase: LabV2LifecyclePhase;
  candidateReviewRequired: boolean;
  usableEvidence: boolean;
  hasNarrative: boolean;
  remainingToolCalls: number;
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

  // Enforceable terminal band: optional tools banned so synthesis/HOLD cannot starve.
  if (
    isTerminalBand({
      phase: input.phase,
      remainingToolCalls: input.remainingToolCalls,
      usableEvidence: input.usableEvidence,
      hasNarrative: input.hasNarrative,
    })
  ) {
    if (input.remainingToolCalls <= 1) {
      // Last slot: synthesis or explicit HOLD only (host may auto-verify after narrative).
      return ["write_narrative", "stop"];
    }
    return ["write_narrative", "verify_claims", "stop"];
  }

  // Convergence with optional headroom — no new search/discover.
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
  const hasNarrative = Boolean(state.narrative.body);
  const terminalBand = isTerminalBand({
    phase,
    remainingToolCalls: remaining.toolCalls,
    usableEvidence: usable,
    hasNarrative,
  });
  // Terminal band skips further candidate review — cannot block synthesis/HOLD.
  const candidateReviewRequired =
    phase === "convergence" &&
    !terminalBand &&
    pending.length > 0 &&
    state.candidateReviewSatisfied !== true;
  const synthesisOpportunity =
    phase === "convergence" && usable && !hasNarrative && !candidateReviewRequired;
  const allowedTools = allowedToolsForPhase({
    phase,
    candidateReviewRequired,
    usableEvidence: usable,
    hasNarrative,
    remainingToolCalls: remaining.toolCalls,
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
      agentInferenceUsd: state.costs.agentInferenceUsd,
    },
    remaining,
    reserved: {
      convergenceToolCalls: LAB_V2_CONVERGENCE_RESERVE.toolCalls,
      convergenceDurationMs: LAB_V2_CONVERGENCE_RESERVE.durationMs,
      terminalToolCalls: LAB_V2_TERMINAL_TOOL_RESERVE,
      narrativeUsd: bounds.reservedNarrativeUsd,
      verifyUsd: bounds.reservedVerifyUsd,
      reviewUsd: bounds.reservedReviewUsd,
    },
    pendingCandidateIds: pending,
    candidateReviewRequired,
    terminalBand,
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

export function isOptionalConvergenceTool(tool: string): boolean {
  return (LAB_V2_OPTIONAL_CONVERGENCE_TOOLS as readonly string[]).includes(tool);
}
