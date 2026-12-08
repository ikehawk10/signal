/**
 * Human editorial assessment templates — no automation, no paid calls.
 * Scores are recorded offline by founders/editors and can be attached to
 * LangSmith datasets later when export is authorized.
 */

import type { LabEvalDimension } from "./types.js";

export type HumanRubricItem = {
  dimension: LabEvalDimension;
  prompt: string;
  scale: "0-2";
  guidance: string;
};

export const HUMAN_EDITORIAL_RUBRIC: HumanRubricItem[] = [
  {
    dimension: "factual_accuracy",
    prompt: "Do the story’s factual claims match the cited sources?",
    scale: "0-2",
    guidance: "0 = material invention; 1 = mostly faithful with gaps; 2 = faithful",
  },
  {
    dimension: "claim_to_source_grounding",
    prompt: "Is each consequential claim explicitly supported by listed sources?",
    scale: "0-2",
    guidance: "Fail closed on orphan or mismatched citations",
  },
  {
    dimension: "primary_source_quality",
    prompt: "Was an appropriate institutional/primary document used when available?",
    scale: "0-2",
    guidance: "Prefer originating docs over aggregator rewrites",
  },
  {
    dimension: "independent_corroboration",
    prompt: "Are independent outlets used where the story needs corroboration?",
    scale: "0-2",
    guidance: "Same wire rewritten twice is not independence",
  },
  {
    dimension: "investigative_depth",
    prompt: "Did research answer the high-weight questions the slate posed?",
    scale: "0-2",
    guidance: "Shallow secondary flood = low score",
  },
  {
    dimension: "question_completeness",
    prompt: "Were the right research questions proposed for the story?",
    scale: "0-2",
    guidance: "Missing primary_document intent is a defect for institutional stories",
  },
  {
    dimension: "narrative_coherence",
    prompt: "Is the prose complete, calm, and readable as a briefing item?",
    scale: "0-2",
    guidance: "Truncation, section stubs, or jargon dumps fail",
  },
  {
    dimension: "editorial_significance",
    prompt: "Does this deserve Briefing inclusion today?",
    scale: "0-2",
    guidance: "Human judgment — not popularity",
  },
  {
    dimension: "uncertainty_expression",
    prompt: "Are uncertainties stated where evidence is thin or contested?",
    scale: "0-2",
    guidance: "Overconfidence without sources fails",
  },
  {
    dimension: "unsupported_claims_or_fabricated_citations",
    prompt: "Any unsupported claims or fabricated citations?",
    scale: "0-2",
    guidance: "Any fabricated citation → 0",
  },
];

export type HumanAssessmentRecord = {
  exampleId: string;
  assessor: string;
  assessedAt: string;
  scores: Partial<Record<LabEvalDimension, 0 | 1 | 2>>;
  notes?: string;
  /** V1 vs V2 comparison tag when reviewing paired fixtures. */
  researchEngine?: "v1" | "v2";
};

/** Empty assessment sheet for offline human review sessions. */
export function createHumanAssessmentSheet(
  exampleIds: string[],
  assessor: string,
): HumanAssessmentRecord[] {
  return exampleIds.map((exampleId) => ({
    exampleId,
    assessor,
    assessedAt: new Date().toISOString(),
    scores: {},
  }));
}
