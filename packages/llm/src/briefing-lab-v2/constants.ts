/** Shared Lab V2 prompt / fingerprint version (avoids circular imports). */
export const LAB_V2_AGENT_PROMPT_VERSION = "signal-briefing-lab-v2-agent-4";
/** Bumped when director JSON Schema / decision contract changes. */
export const LAB_V2_DIRECTOR_SCHEMA_VERSION = "lab-v2-director-tool-4";
export const LAB_V2_SEMANTIC_SCHEMA_VERSION = "lab-v2-semantic-verify-1";
/** Bumped when director investigative context shape / budgets change. */
export const LAB_V2_DIRECTOR_CONTEXT_VERSION = "lab-v2-director-context-2";

/** Hard bounds for Lab V2 tool host + arg schemas (shared, no cycles). */
export const LAB_V2_BOUNDS = {
  maxToolCalls: 10,
  maxIterations: 4,
  maxQueries: 6,
  maxExtracts: 3,
  maxDocuments: 12,
  maxQuestions: 6,
  maxExtractChars: 12_000,
  maxDurationMs: 120_000,
} as const;

/**
 * Shared director arg constraints — single source for OpenAI JSON Schema + Zod.
 * OpenAI strict supports minItems/maxItems and number minimum/maximum; string
 * minLength / url format stay runtime-enforced where the provider subset omits them.
 */
export const LAB_V2_DIRECTOR_CONSTRAINTS = {
  queryMinLength: 3,
  questionTextMinLength: 8,
  successCriteriaMinLength: 8,
  questionIdsMinItems: 1,
  questionsMinItems: 1,
  candidateIdsMinItems: 1,
  claimsMinItems: 1,
  headlineMinLength: 1,
  bodyMinLength: 24,
  stopRationaleMinLength: 1,
  questionIdMinLength: 1,
  claimIdMinLength: 1,
  claimTextMinLength: 1,
  maxResultsMin: 1,
  maxResultsMax: 5,
  weightMin: 0,
  weightMax: 1,
  recencyDaysExclusiveMinimum: 0,
  maxCharsExclusiveMinimum: 0,
  slotReserveMin: 0,
  slotMaxTotalMin: 1,
  slotMaxTotalMax: 20,
  /** One corrective director call after a Zod validation failure (same as analyze). */
  maxSchemaRepairs: 1,
  /** Redacted invalid payload cap for diagnostics / repair prompts. */
  redactedContentMaxChars: 3500,
  zodIssuesMaxChars: 800,
} as const;
