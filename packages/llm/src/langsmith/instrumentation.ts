/**
 * Instrumentation helpers for Briefing Lab / V2 investigative agent.
 * Hook-based — callers pass an optional SignalTracer; no LangSmith import
 * required at call sites beyond these helpers.
 */

import type { SignalSpan, SignalTracer } from "./tracer.js";
import { summarizeRejectedValue, zodIssuesSafe } from "./redact.js";
import {
  modelPerfFields,
  tavilyCostFields,
  type SignalTraceMetadata,
} from "./metadata.js";

export const LANGSMITH_SPAN = {
  edition: "edition",
  storySelection: "story_selection_prioritization",
  story: "story",
  investigativeAgent: "investigative_agent_run",
  proposeQuestions: "research_question_generation",
  directorDecision: "director_decision",
  searchWeb: "tavily_search",
  extractContent: "tavily_extract",
  discoverPrimary: "primary_source_discovery",
  evaluateEvidence: "evidence_evaluation",
  researchIteration: "research_iteration",
  writeNarrative: "narrative_generation",
  verifyClaims: "semantic_claim_verification",
  editorialReview: "editorial_review",
  publishDecision: "publish_hold_decision",
  schemaValidation: "structured_output_validation",
  recovery: "recovery_attempt",
  stateTransition: "agent_state_transition",
  budget: "budget_exhaustion",
} as const;

export type DirectorValidationFailure = {
  turn: number;
  reason: string;
  zodIssues?: Array<{ path: PropertyKey[]; code: string; message: string }>;
  rejectedValue?: unknown;
  rawContentPreview?: string;
  model?: string;
  provider?: string;
  promptVersion?: string;
  schemaVersion?: string;
  latencyMs?: number;
  recoveryAttempted?: boolean;
  recoveryOutcome?: string;
};

/**
 * Mirrors Lab V2 `DirectorValidationEvent` for LangSmith spans — including
 * successful repair (`recovered: true`), optional tool, and attemptedTool.
 */
export type DirectorValidationTraceEvent = {
  reason: string;
  turn: number;
  tool?: string;
  attemptedTool?: string;
  zodIssues?: string[];
  redactedContent?: string;
  repairAttempted?: boolean;
  recovered?: boolean;
  repairDeniedReason?: string;
  schemaVersion?: string;
  promptVersion?: string;
  model?: string;
};

export type ToolSpanName =
  | "propose_questions"
  | "search_web"
  | "discover_primary"
  | "extract_content"
  | "rank_and_intake"
  | "evaluate_evidence"
  | "verify_claims"
  | "write_narrative"
  | "stop"
  | string;

export function spanNameForTool(tool: ToolSpanName): string {
  switch (tool) {
    case "propose_questions":
      return LANGSMITH_SPAN.proposeQuestions;
    case "search_web":
      return LANGSMITH_SPAN.searchWeb;
    case "discover_primary":
      return LANGSMITH_SPAN.discoverPrimary;
    case "extract_content":
      return LANGSMITH_SPAN.extractContent;
    case "evaluate_evidence":
      return LANGSMITH_SPAN.evaluateEvidence;
    case "verify_claims":
      return LANGSMITH_SPAN.verifyClaims;
    case "write_narrative":
      return LANGSMITH_SPAN.writeNarrative;
    case "stop":
      return LANGSMITH_SPAN.publishDecision;
    case "rank_and_intake":
      return "rank_and_intake";
    default:
      return `tool:${tool}`;
  }
}

/** Run fn inside a child span; always ends the span (fail-open on trace errors). */
export async function withSpan<T>(
  parent: SignalSpan | null | undefined,
  input: {
    name: string;
    runType?: "chain" | "llm" | "tool" | "retriever" | "prompt";
    inputs?: Record<string, unknown>;
    metadata?: SignalTraceMetadata;
    tags?: string[];
  },
  fn: (span: SignalSpan | null) => Promise<T>,
): Promise<T> {
  if (!parent) return fn(null);
  let span: SignalSpan | null = null;
  try {
    span = await parent.child(input);
  } catch {
    span = null;
  }
  try {
    const result = await fn(span);
    if (span) {
      try {
        await span.end({
          outputs: { ok: true },
          status: "ok",
        });
      } catch {
        /* fail-open */
      }
    }
    return result;
  } catch (err) {
    if (span) {
      try {
        await span.end({
          error: err instanceof Error ? err.message : String(err),
          status: "error",
        });
      } catch {
        /* fail-open */
      }
    }
    throw err;
  }
}

export async function recordDirectorValidationFailure(
  span: SignalSpan | null | undefined,
  failure: DirectorValidationFailure,
): Promise<void> {
  if (!span) return;
  try {
    const child = await span.child({
      name: LANGSMITH_SPAN.schemaValidation,
      runType: "chain",
      inputs: {
        turn: failure.turn,
        reason: failure.reason,
        zodIssues: failure.zodIssues
          ? zodIssuesSafe(failure.zodIssues)
          : undefined,
        rejectedValue: summarizeRejectedValue(failure.rejectedValue),
        // Never attach raw prompt/source previews here — redact layer also
        // omits these keys when model I/O / source export is disabled.
        rawContentPreview: failure.rawContentPreview
          ? { omitted: true, reason: "use_model_io_export_flag", chars: failure.rawContentPreview.length }
          : undefined,
      },
      metadata: {
        ...modelPerfFields({
          model: failure.model,
          provider: failure.provider,
          latencyMs: failure.latencyMs,
        }),
        promptVersion: failure.promptVersion,
        schemaVersion: failure.schemaVersion,
      },
      tags: ["validation-failure", "director"],
    });
    await child.end({
      outputs: {
        recoveryAttempted: failure.recoveryAttempted ?? false,
        recoveryOutcome: failure.recoveryOutcome ?? "none",
      },
      error: failure.reason,
      status: "error",
    });
  } catch {
    /* fail-open */
  }
}

/**
 * Record Lab V2 director validation / recovery events (including recovered:true).
 * Handles optional tool and attemptedTool for malformed / unknown-tool payloads.
 */
export async function recordDirectorValidationEvent(
  span: SignalSpan | null | undefined,
  event: DirectorValidationTraceEvent,
): Promise<void> {
  if (!span) return;
  try {
    const recovered = event.recovered === true;
    const child = await span.child({
      name: LANGSMITH_SPAN.schemaValidation,
      runType: "chain",
      inputs: {
        turn: event.turn,
        reason: event.reason,
        tool: event.tool ?? null,
        attemptedTool: event.attemptedTool ?? null,
        zodIssues: event.zodIssues ?? [],
        redactedContentPreview: event.redactedContent?.slice(0, 500),
        repairDeniedReason: event.repairDeniedReason ?? null,
      },
      metadata: {
        ...modelPerfFields({ model: event.model }),
        promptVersion: event.promptVersion,
        schemaVersion: event.schemaVersion,
      },
      tags: [
        "director",
        "validation-event",
        recovered ? "recovered" : "validation-failure",
        ...(event.tool ? [] : ["optional-tool"]),
        ...(event.attemptedTool && !event.tool ? ["unknown-tool"] : []),
      ],
    });
    await child.end({
      outputs: {
        recovered,
        repairAttempted: event.repairAttempted === true,
        repairDeniedReason: event.repairDeniedReason ?? null,
        tool: event.tool ?? null,
        attemptedTool: event.attemptedTool ?? null,
      },
      error: recovered ? undefined : event.reason,
      status: recovered ? "ok" : event.repairDeniedReason ? "hold" : "error",
    });

    if (event.repairAttempted || event.repairDeniedReason || recovered) {
      await recordRecoveryAttempt(span, {
        reason: event.reason,
        attempt: 1,
        outcome: recovered
          ? "recovered"
          : event.repairDeniedReason
            ? `repair_denied:${event.repairDeniedReason}`
            : event.repairAttempted
              ? "repair_failed"
              : "held",
        details: {
          tool: event.tool,
          attemptedTool: event.attemptedTool,
          recovered,
          repairDeniedReason: event.repairDeniedReason,
        },
      });
    }
  } catch {
    /* fail-open */
  }
}

export async function recordRecoveryAttempt(
  span: SignalSpan | null | undefined,
  info: {
    reason: string;
    attempt: number;
    outcome: string;
    details?: Record<string, unknown>;
  },
): Promise<void> {
  if (!span) return;
  try {
    const child = await span.child({
      name: LANGSMITH_SPAN.recovery,
      runType: "chain",
      inputs: info,
      tags: ["recovery"],
    });
    await child.end({
      outputs: { outcome: info.outcome },
      status: info.outcome === "recovered" ? "ok" : "error",
      error: info.outcome === "recovered" ? undefined : info.reason,
    });
  } catch {
    /* fail-open */
  }
}

export async function recordStateTransition(
  span: SignalSpan | null | undefined,
  info: {
    from: string;
    to: string;
    turn: number;
    tool?: string;
    holdReason?: string;
  },
): Promise<void> {
  if (!span) return;
  try {
    await span.event(LANGSMITH_SPAN.stateTransition, info);
  } catch {
    /* fail-open */
  }
}

export async function recordBudgetExhaustion(
  span: SignalSpan | null | undefined,
  info: {
    kind: "search" | "extract" | "inference" | "combined" | "tool_calls";
    reason: string;
    remainingUsd?: number;
    spentUsd?: number;
  },
): Promise<void> {
  if (!span) return;
  try {
    const child = await span.child({
      name: LANGSMITH_SPAN.budget,
      runType: "chain",
      inputs: info,
      tags: ["budget"],
      metadata: { costAuthority: "signal_ledger" },
    });
    await child.end({
      outputs: { terminated: true },
      error: info.reason,
      status: "hold",
    });
  } catch {
    /* fail-open */
  }
}

export async function recordToolResult(
  span: SignalSpan | null | undefined,
  info: {
    tool: string;
    ok: boolean;
    costUsd?: number;
    billed?: boolean;
    costKind?: "search" | "extract" | "inference" | "none";
    diagnostics?: Record<string, unknown>;
    error?: string;
  },
): Promise<void> {
  if (!span) return;
  try {
    const meta =
      info.costKind === "search"
        ? tavilyCostFields({ searchCostUsd: info.costUsd })
        : info.costKind === "extract"
          ? tavilyCostFields({ extractCostUsd: info.costUsd })
          : { costAuthority: "signal_ledger" as const };
    await span.end({
      outputs: {
        ok: info.ok,
        costUsd: info.costUsd ?? 0,
        billed: info.billed ?? false,
        costKind: info.costKind ?? "none",
        diagnostics: info.diagnostics,
      },
      error: info.error,
      status: info.ok ? "ok" : "error",
      metadata: meta,
    });
  } catch {
    /* fail-open */
  }
}

export async function recordPublishHoldDecision(
  span: SignalSpan | null | undefined,
  info: {
    decision: "publish" | "hold";
    reason?: string;
    evidenceStatus?: string;
    verificationLabels?: Record<string, unknown>;
  },
): Promise<void> {
  if (!span) return;
  try {
    const child = await span.child({
      name: LANGSMITH_SPAN.publishDecision,
      runType: "chain",
      inputs: info,
      tags: ["editorial", info.decision],
    });
    await child.end({
      outputs: { decision: info.decision },
      status: info.decision === "hold" ? "hold" : "ok",
      error: info.decision === "hold" ? info.reason : undefined,
    });
  } catch {
    /* fail-open */
  }
}

/** Start edition root span when tracer is enabled. */
export async function startEditionTrace(
  tracer: SignalTracer,
  input: {
    editionId?: string;
    experimentId?: string;
    researchEngine?: "v1" | "v2" | "v3";
    candidateCount?: number;
  },
): Promise<SignalSpan> {
  return tracer.startSpan({
    name: LANGSMITH_SPAN.edition,
    runType: "chain",
    inputs: {
      editionId: input.editionId,
      experimentId: input.experimentId,
      researchEngine: input.researchEngine,
      candidateCount: input.candidateCount,
    },
    metadata: {
      editionId: input.editionId,
      experimentId: input.experimentId,
      researchEngine: input.researchEngine,
    },
    tags: ["edition", input.researchEngine ?? "v1"],
  });
}
