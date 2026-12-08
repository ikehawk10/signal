/** Shared Lab V2 prompt / fingerprint version (avoids circular imports). */
export const LAB_V2_AGENT_PROMPT_VERSION = "signal-briefing-lab-v2-agent-1";
/** Bumped when director JSON Schema / decision contract changes. */
export const LAB_V2_DIRECTOR_SCHEMA_VERSION = "lab-v2-director-tool-2";
export const LAB_V2_SEMANTIC_SCHEMA_VERSION = "lab-v2-semantic-verify-1";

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
