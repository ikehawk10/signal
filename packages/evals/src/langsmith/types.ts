/**
 * LangSmith-oriented evaluation contracts for Signal Lab quality.
 * Separates deterministic, human, and optional LLM-as-judge evaluators.
 */

export type EvalLayer = "deterministic" | "human" | "llm_judge";

export type LabEvalDimension =
  | "factual_accuracy"
  | "claim_to_source_grounding"
  | "primary_source_quality"
  | "independent_corroboration"
  | "investigative_depth"
  | "question_completeness"
  | "narrative_coherence"
  | "editorial_significance"
  | "uncertainty_expression"
  | "unsupported_claims_or_fabricated_citations";

export type LabEvalExample = {
  id: string;
  tags?: string[];
  researchEngine?: "v1" | "v2";
  /** Secret-free fixture inputs. */
  inputs: {
    headline?: string;
    body?: string;
    uncertaintyNotes?: string[];
    claimLedger?: Array<{
      id: string;
      text: string;
      sourceIds: string[];
      epistemic?: string;
    }>;
    documents?: Array<{
      id: string;
      url: string;
      publisher: string;
      sourceClass: "primary" | "secondary" | "wire" | "aggregator" | string;
      independenceGroup?: string;
      excerpt?: string;
    }>;
    openQuestions?: Array<{
      id: string;
      intent: string;
      status: string;
      text: string;
    }>;
    holdReason?: string;
    evidenceStatus?: string;
  };
  expectations: {
    dimensions: Partial<
      Record<
        LabEvalDimension,
        {
          minScore?: number;
          mustPass?: boolean;
          notes?: string;
        }
      >
    >;
    /** Expected publish vs hold for editorial gates. */
    publishDecision?: "publish" | "hold";
  };
};

export type EvalCheck = {
  name: string;
  dimension: LabEvalDimension | "structural";
  layer: EvalLayer;
  pass: boolean;
  score?: number;
  detail?: string;
};

export type LabEvalResult = {
  id: string;
  pass: boolean;
  checks: EvalCheck[];
  layer: EvalLayer;
};
