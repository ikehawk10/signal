/**
 * Host-enforced V3 per-stage capacity. Reserved ≠ spent.
 */
import {
  LAB_V3_DEFAULT_STAGE_BUDGETS,
  type LabV3StageBudget,
  type LabV3StageName,
} from "@signal/domain";

export type StageSpendKind = "search" | "extract" | "inference" | "none";

export type StageBudgetSnapshot = {
  stage: LabV3StageName;
  reservedUsd: number;
  spentUsd: number;
  remUsd: number;
  remToolCalls: number;
  remQueries: number;
  remExtracts: number;
  remDurationMs: number;
  remInferenceUsd: number;
  toolCalls: number;
  queries: number;
  extracts: number;
  inferenceUsd: number;
  searchUsd: number;
  extractUsd: number;
  startedAtMs: number;
  exhaustedReasons: string[];
};

export class LabV3StageBudgetTracker {
  private readonly caps: Record<string, LabV3StageBudget>;
  private readonly state = new Map<
    LabV3StageName,
    {
      toolCalls: number;
      queries: number;
      extracts: number;
      inferenceUsd: number;
      searchUsd: number;
      extractUsd: number;
      startedAtMs: number;
      exhaustedReasons: string[];
    }
  >();

  constructor(caps: Record<string, LabV3StageBudget> = LAB_V3_DEFAULT_STAGE_BUDGETS) {
    this.caps = caps;
  }

  start(stage: LabV3StageName): void {
    if (!this.state.has(stage)) {
      this.state.set(stage, {
        toolCalls: 0,
        queries: 0,
        extracts: 0,
        inferenceUsd: 0,
        searchUsd: 0,
        extractUsd: 0,
        startedAtMs: Date.now(),
        exhaustedReasons: [],
      });
    } else {
      const s = this.state.get(stage)!;
      if (!s.startedAtMs) s.startedAtMs = Date.now();
    }
  }

  snapshot(stage: LabV3StageName): StageBudgetSnapshot {
    const cap = this.caps[stage] ?? {
      maxToolCalls: 0,
      maxQueries: 0,
      maxExtracts: 0,
      maxDurationMs: 0,
      maxInferenceUsd: 0,
      reservedUsd: 0,
    };
    const s = this.state.get(stage) ?? {
      toolCalls: 0,
      queries: 0,
      extracts: 0,
      inferenceUsd: 0,
      searchUsd: 0,
      extractUsd: 0,
      startedAtMs: Date.now(),
      exhaustedReasons: [] as string[],
    };
    const spentUsd = Number(
      (s.searchUsd + s.extractUsd + s.inferenceUsd).toFixed(6),
    );
    // Reserved is a ceiling fence — never reported as actual spend.
    const reservedUsd = cap.reservedUsd;
    const elapsed = Math.max(0, Date.now() - s.startedAtMs);
    return {
      stage,
      reservedUsd,
      spentUsd,
      remUsd: Math.max(0, Number((reservedUsd - spentUsd).toFixed(6))),
      remToolCalls: Math.max(0, cap.maxToolCalls - s.toolCalls),
      remQueries: Math.max(0, cap.maxQueries - s.queries),
      remExtracts: Math.max(0, cap.maxExtracts - s.extracts),
      remDurationMs: Math.max(0, cap.maxDurationMs - elapsed),
      remInferenceUsd: Math.max(
        0,
        Number((cap.maxInferenceUsd - s.inferenceUsd).toFixed(6)),
      ),
      toolCalls: s.toolCalls,
      queries: s.queries,
      extracts: s.extracts,
      inferenceUsd: s.inferenceUsd,
      searchUsd: s.searchUsd,
      extractUsd: s.extractUsd,
      startedAtMs: s.startedAtMs,
      exhaustedReasons: [...s.exhaustedReasons],
    };
  }

  /** Returns null if allowed; otherwise exhaustion reason. */
  assertAllow(
    stage: LabV3StageName,
    kind: StageSpendKind,
    opts?: {
      toolCall?: boolean;
      query?: boolean;
      extract?: boolean;
      /** Estimated inference $ for this call — must fit remaining stage capacity. */
      estimatedInferenceUsd?: number;
    },
  ): string | null {
    this.start(stage);
    const snap = this.snapshot(stage);
    const reasons: string[] = [];
    if (opts?.toolCall && snap.remToolCalls <= 0) {
      reasons.push(`${stage}:tool_calls_exhausted`);
    }
    if (opts?.query && snap.remQueries <= 0) {
      reasons.push(`${stage}:queries_exhausted`);
    }
    if (opts?.extract && snap.remExtracts <= 0) {
      reasons.push(`${stage}:extracts_exhausted`);
    }
    if (snap.remDurationMs <= 0) {
      reasons.push(`${stage}:duration_exhausted`);
    }
    if (kind === "inference" && snap.remInferenceUsd <= 0) {
      reasons.push(`${stage}:inference_usd_exhausted`);
    }
    const est = Number(opts?.estimatedInferenceUsd ?? 0);
    if (kind === "inference" && est > 0 && est > snap.remInferenceUsd + 1e-9) {
      reasons.push(
        `${stage}:inference_estimate_exceeds_remaining:est=${est}:rem=${snap.remInferenceUsd}`,
      );
    }
    if (reasons.length) {
      const s = this.state.get(stage)!;
      for (const r of reasons) {
        if (!s.exhaustedReasons.includes(r)) s.exhaustedReasons.push(r);
      }
      return reasons.join("|");
    }
    return null;
  }

  record(
    stage: LabV3StageName,
    input: {
      kind: StageSpendKind;
      usd?: number;
      toolCall?: boolean;
      query?: boolean;
      extract?: boolean;
    },
  ): void {
    this.start(stage);
    const s = this.state.get(stage)!;
    if (input.toolCall) s.toolCalls += 1;
    if (input.query) s.queries += 1;
    if (input.extract) s.extracts += 1;
    const usd = Number(input.usd ?? 0);
    if (usd > 0) {
      if (input.kind === "search") s.searchUsd = Number((s.searchUsd + usd).toFixed(6));
      else if (input.kind === "extract")
        s.extractUsd = Number((s.extractUsd + usd).toFixed(6));
      else if (input.kind === "inference")
        s.inferenceUsd = Number((s.inferenceUsd + usd).toFixed(6));
    }
  }

  totals(): {
    spentUsd: number;
    reservedUsd: number;
    searchUsd: number;
    extractUsd: number;
    inferenceUsd: number;
    byStage: StageBudgetSnapshot[];
  } {
    const stages = Object.keys(this.caps) as LabV3StageName[];
    const byStage = stages.map((st) => this.snapshot(st));
    const spentUsd = Number(
      byStage.reduce((a, s) => a + s.spentUsd, 0).toFixed(6),
    );
    const reservedUsd = Number(
      byStage.reduce((a, s) => a + s.reservedUsd, 0).toFixed(6),
    );
    return {
      spentUsd,
      reservedUsd,
      searchUsd: Number(byStage.reduce((a, s) => a + s.searchUsd, 0).toFixed(6)),
      extractUsd: Number(
        byStage.reduce((a, s) => a + s.extractUsd, 0).toFixed(6),
      ),
      inferenceUsd: Number(
        byStage.reduce((a, s) => a + s.inferenceUsd, 0).toFixed(6),
      ),
      byStage,
    };
  }
}
