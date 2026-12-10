/**
 * Lab V3 staged research / journalism — Lab-only opt-in (--research-engine=v3).
 * Does not alter V1/V2 behavior.
 */
export { LAB_V3_PIPELINE_VERSION, LAB_V3_PROMPT_VERSION } from "./constants.js";
export { buildLabV3ResearchBrief } from "./scope.js";
export {
  assessResearchExitGate,
  recordDiversityAttemptFromSearchArgs,
  type DiversitySnapshot,
  type ObjectiveAttemptRecord,
} from "./diversity.js";
export {
  buildLabV3EvidenceDossier,
  dossierDocIds,
  type RetainedExtract,
} from "./dossier.js";
export {
  assertDraftGroundedInDossier,
  buildLabV3JournalistPrompts,
  createStructuralJournalist,
  type LabV3Journalist,
} from "./journalist.js";
export {
  createLlmJournalist,
  type CreateLlmJournalistOptions,
} from "./llm-journalist.js";
export {
  createScriptedV3Researcher,
  runLabV3ResearchStage,
  type LabV3ResearchStageResult,
} from "./research-stage.js";
export {
  runLabV3Pipeline,
  type LabV3PipelineResult,
  type RunLabV3PipelineInput,
} from "./pipeline.js";
export {
  assessCorroborationFromIndependentSources,
  chunkTextForSemanticVerify,
  lexicalDraftDiagnostics,
  verifyClaimsAgainstCitedEvidence,
  verifyHeadlineBodySemantically,
  verifyDraftAgainstCitedEvidence,
  V3_BODY_SEMANTIC_CHUNK_CHARS,
  type ClaimCorroborationFromSources,
  type ClaimEvidenceVerification,
  type HeadlineBodySemanticVerification,
  type LexicalDraftDiagnostics,
} from "./verify.js";
export {
  createBudgetAwareSemanticAssessor,
  type BudgetAwareSemanticAssessor,
  type BudgetAwareAssessorStats,
  type CreateBudgetAwareSemanticAssessorOptions,
} from "./budget-aware-assessor.js";
export {
  LabV3StageBudgetTracker,
  type StageBudgetSnapshot,
} from "./stage-budget.js";
export {
  unwrapCanonicalSourceText,
  selectRelevantPassage,
  wrapCanonicalForLlmEntry,
  isCitableProvenance,
} from "./source-text.js";
export {
  reconcileMissedV3NvidiaRetrievalSpend,
  runV3NvidiaRetrievalReconcileMaintenance,
  V3_NVIDIA_MISSED_RETRIEVAL_RECONCILE_ID,
  V3_NVIDIA_MISSED_RETRIEVAL_USD,
  V3_NVIDIA_STORY_ID,
} from "./ledger-reconcile.js";
export {
  citableDossierDocuments,
  citableDossierDocIds,
} from "./journalist.js";
export {
  createOllamaLabV3Journalist,
  runOllamaJournalistOnDossier,
} from "./ollama-journalist.js";
export {
  nvidiaCardAndSlate,
  nvidiaExtractFixtures,
  nvidiaFixtureDocuments,
  loadNvidiaArtifactFixtures,
  buildFrozenDossierFromArtifact,
  NVIDIA_STORY_ID,
  WARREN_QUESTIONING_URL,
  WARREN_OPENING_URL,
  WARREN_QUESTIONING_BODY,
  WARREN_OPENING_BODY,
  BANKS_RELEASE_URL,
  BANKS_RELEASE_BODY,
  REUTERS_CORR_URL,
  REUTERS_CORR_BODY,
} from "./fixtures.js";
