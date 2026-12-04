/** Shared stage-failure diagnostics shape (LLM stages + budget failures). */
export interface BriefingLabStageDiagnostics {
  kind?: string;
  failureClass?: string;
  truncated?: boolean;
  providerError?: string;
  parseError?: string;
  zodIssues?: string[];
  refusal?: string;
  provider?: string;
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  estimatedCostUsd?: number;
  cacheHit?: boolean;
}

export class BriefingLabStageError extends Error {
  readonly stage: string;
  readonly diagnostics?: BriefingLabStageDiagnostics;
  readonly failureArtifactPath?: string;
  constructor(
    stage: string,
    message: string,
    opts?: {
      diagnostics?: BriefingLabStageDiagnostics;
      failureArtifactPath?: string;
    },
  ) {
    super(`[briefing-lab:${stage}] ${message}`);
    this.name = "BriefingLabStageError";
    this.stage = stage;
    this.diagnostics = opts?.diagnostics;
    this.failureArtifactPath = opts?.failureArtifactPath;
  }
}
