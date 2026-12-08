/**
 * Optional LLM-as-judge evaluators.
 *
 * HARD DEFAULT: disabled. Requires BOTH:
 *   SIGNAL_LANGSMITH_JUDGE_EVALS=true
 *   SIGNAL_LANGSMITH_JUDGE_AUTHORIZED=true
 *
 * Never runs in CI. Never initiates paid inference without those flags.
 */

import type { EvalCheck, LabEvalExample, LabEvalResult } from "./types.js";

export type JudgeAuthorization = {
  enabled: boolean;
  authorized: boolean;
  reason: string;
};

export function resolveJudgeAuthorization(env: NodeJS.ProcessEnv = process.env): JudgeAuthorization {
  const enabled =
    env.SIGNAL_LANGSMITH_JUDGE_EVALS === "true" ||
    env.SIGNAL_LANGSMITH_JUDGE_EVALS === "1";
  const authorized =
    env.SIGNAL_LANGSMITH_JUDGE_AUTHORIZED === "true" ||
    env.SIGNAL_LANGSMITH_JUDGE_AUTHORIZED === "1";
  if (!enabled) {
    return {
      enabled: false,
      authorized: false,
      reason: "SIGNAL_LANGSMITH_JUDGE_EVALS not true (judge evals off by default)",
    };
  }
  if (!authorized) {
    return {
      enabled: true,
      authorized: false,
      reason:
        "SIGNAL_LANGSMITH_JUDGE_EVALS set but SIGNAL_LANGSMITH_JUDGE_AUTHORIZED is not true",
    };
  }
  return { enabled: true, authorized: true, reason: "authorized" };
}

export type JudgeRunner = (input: {
  system: string;
  user: string;
}) => Promise<{ content: string | null; error?: string }>;

/**
 * Run LLM-as-judge. Refuses unless explicitly authorized.
 * When unauthorized, returns a skipped result (pass=true with skip check)
 * so CI is unaffected.
 */
export async function runLlmJudgeLabEval(
  example: LabEvalExample,
  opts?: { runner?: JudgeRunner; env?: NodeJS.ProcessEnv },
): Promise<LabEvalResult> {
  const auth = resolveJudgeAuthorization(opts?.env);
  if (!auth.enabled || !auth.authorized) {
    return {
      id: example.id,
      pass: true,
      layer: "llm_judge",
      checks: [
        {
          name: "llm_judge_skipped",
          dimension: "structural",
          layer: "llm_judge",
          pass: true,
          detail: auth.reason,
        },
      ],
    };
  }

  if (!opts?.runner) {
    return {
      id: example.id,
      pass: false,
      layer: "llm_judge",
      checks: [
        {
          name: "llm_judge_missing_runner",
          dimension: "structural",
          layer: "llm_judge",
          pass: false,
          detail:
            "Judge authorized but no runner injected — refusing to auto-dispatch paid inference",
        },
      ],
    };
  }

  const system = [
    "You are an editorial quality judge for Signal Briefing Lab.",
    "Score only against provided sources. Never invent facts.",
    "Return JSON: { scores: { factual_accuracy: 0|1|2, claim_to_source_grounding: 0|1|2, ... }, notes: string }",
  ].join(" ");
  const user = JSON.stringify(
    {
      headline: example.inputs.headline,
      body: example.inputs.body,
      claims: example.inputs.claimLedger,
      documents: example.inputs.documents,
      uncertaintyNotes: example.inputs.uncertaintyNotes,
    },
    null,
    2,
  );

  const result = await opts.runner({ system, user });
  const checks: EvalCheck[] = [];
  if (!result.content) {
    checks.push({
      name: "llm_judge_empty",
      dimension: "structural",
      layer: "llm_judge",
      pass: false,
      detail: result.error ?? "empty judge response",
    });
    return { id: example.id, pass: false, checks, layer: "llm_judge" };
  }

  try {
    const parsed = JSON.parse(result.content) as {
      scores?: Record<string, number>;
      notes?: string;
    };
    for (const [dim, score] of Object.entries(parsed.scores ?? {})) {
      checks.push({
        name: `judge:${dim}`,
        dimension: dim as EvalCheck["dimension"],
        layer: "llm_judge",
        pass: score >= 1,
        score: score / 2,
        detail: parsed.notes,
      });
    }
  } catch (err) {
    checks.push({
      name: "llm_judge_parse_error",
      dimension: "structural",
      layer: "llm_judge",
      pass: false,
      detail: err instanceof Error ? err.message : String(err),
    });
  }

  return {
    id: example.id,
    pass: checks.every((c) => c.pass),
    checks,
    layer: "llm_judge",
  };
}
