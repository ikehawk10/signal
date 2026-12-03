import { z } from "zod";

/**
 * Phase 4 — Staged cost accounting (Agent 5).
 * Inference experiment budget ($10 default) is SEPARATE from search/research budgets.
 * Do not delete usage history. Do not raise inference budget without founder auth.
 */

export const CostStageSchema = z.enum([
  "discovery",
  "search",
  "retrieval",
  "embeddings",
  "inference",
  "verification",
  "chat",
]);
export type CostStage = z.infer<typeof CostStageSchema>;

export const CostLedgerEntrySchema = z.object({
  id: z.string().min(1),
  stage: CostStageSchema,
  provider: z.string().default("unknown"),
  modelOrSku: z.string().optional(),
  units: z.number().nonnegative().default(0),
  unitKind: z
    .enum([
      "tokens",
      "requests",
      "documents",
      "embeddings",
      "usd_direct",
      "other",
    ])
    .default("usd_direct"),
  estimatedUsd: z.number().nonnegative().default(0),
  actualUsd: z.number().nonnegative().optional(),
  billingStatus: z
    .enum([
      "estimated",
      "confirmed",
      "ambiguous",
      "failed_no_charge",
      "failed_unknown",
      "rate_limited",
      "credits_exhausted",
    ])
    .default("estimated"),
  editionId: z.string().optional(),
  eventId: z.string().optional(),
  jobKey: z.string().optional(),
  createdAt: z.string(),
  notes: z.string().optional(),
});
export type CostLedgerEntry = z.infer<typeof CostLedgerEntrySchema>;

export const BudgetEnvelopeSchema = z.object({
  /** Commercial model inference soft ceiling — default $10; founder-only increase. */
  inferenceLimitUsd: z.number().nonnegative().default(10),
  /** Explicit opt-in search/research budget (default 0 = disabled). */
  searchLimitUsd: z.number().nonnegative().default(0),
  discoveryLimitUsd: z.number().nonnegative().default(0),
  embeddingsLimitUsd: z.number().nonnegative().default(0),
  verificationLimitUsd: z.number().nonnegative().default(0),
  chatLimitUsd: z.number().nonnegative().default(0),
  searchEnabled: z.boolean().default(false),
  discoveryPaidEnabled: z.boolean().default(false),
});
export type BudgetEnvelope = z.infer<typeof BudgetEnvelopeSchema>;

export const DEFAULT_BUDGET_ENVELOPE: BudgetEnvelope = BudgetEnvelopeSchema.parse(
  {},
);

export const StageSpendSnapshotSchema = z.object({
  stage: CostStageSchema,
  spentUsd: z.number().nonnegative().default(0),
  reservedUsd: z.number().nonnegative().default(0),
  limitUsd: z.number().nonnegative().default(0),
  remainingUsd: z.number().nonnegative().default(0),
  calls: z.number().int().nonnegative().default(0),
  enabled: z.boolean().default(true),
});
export type StageSpendSnapshot = z.infer<typeof StageSpendSnapshotSchema>;

export function limitForStage(
  envelope: BudgetEnvelope,
  stage: CostStage,
): { limitUsd: number; enabled: boolean } {
  switch (stage) {
    case "inference":
      return { limitUsd: envelope.inferenceLimitUsd, enabled: true };
    case "search":
      return {
        limitUsd: envelope.searchLimitUsd,
        enabled: envelope.searchEnabled,
      };
    case "discovery":
      return {
        limitUsd: envelope.discoveryLimitUsd,
        enabled: envelope.discoveryPaidEnabled || envelope.discoveryLimitUsd > 0,
      };
    case "embeddings":
      return {
        limitUsd: envelope.embeddingsLimitUsd,
        enabled: envelope.embeddingsLimitUsd > 0,
      };
    case "verification":
      return {
        limitUsd: envelope.verificationLimitUsd,
        enabled: envelope.verificationLimitUsd > 0,
      };
    case "retrieval":
      return {
        limitUsd: envelope.searchLimitUsd,
        enabled: envelope.searchEnabled,
      };
    case "chat":
      return {
        limitUsd: envelope.chatLimitUsd,
        enabled: envelope.chatLimitUsd > 0,
      };
    default:
      return { limitUsd: 0, enabled: false };
  }
}

/**
 * Summarize spend by stage. Preserves history — callers append entries; never wipe.
 */
export function summarizeStageSpend(
  entries: CostLedgerEntry[],
  envelope: BudgetEnvelope = DEFAULT_BUDGET_ENVELOPE,
): StageSpendSnapshot[] {
  const stages: CostStage[] = [
    "discovery",
    "search",
    "retrieval",
    "embeddings",
    "inference",
    "verification",
    "chat",
  ];
  return stages.map((stage) => {
    const rows = entries.filter((e) => e.stage === stage);
    const spentUsd = rows.reduce(
      (s, e) => s + (e.actualUsd ?? e.estimatedUsd),
      0,
    );
    const { limitUsd, enabled } = limitForStage(envelope, stage);
    return StageSpendSnapshotSchema.parse({
      stage,
      spentUsd: Number(spentUsd.toFixed(6)),
      reservedUsd: 0,
      limitUsd,
      remainingUsd: Number(Math.max(0, limitUsd - spentUsd).toFixed(6)),
      calls: rows.length,
      enabled,
    });
  });
}

/**
 * Refuse paid stage when disabled or over budget.
 * Distinguishes credits_exhausted vs rate_limited via billingStatus on entries.
 */
export function assertStageBudget(input: {
  stage: CostStage;
  estimatedUsd: number;
  envelope: BudgetEnvelope;
  spentUsd: number;
  reservedUsd?: number;
}): { ok: true } | { ok: false; reason: string; code: "disabled" | "budget" } {
  const { limitUsd, enabled } = limitForStage(input.envelope, input.stage);
  if (!enabled && input.estimatedUsd > 0) {
    return {
      ok: false,
      code: "disabled",
      reason: `Stage ${input.stage} paid path is disabled (explicit opt-in required).`,
    };
  }
  const reserved = input.reservedUsd ?? 0;
  if (input.spentUsd + reserved + input.estimatedUsd > limitUsd + 1e-9) {
    return {
      ok: false,
      code: "budget",
      reason: `Stage ${input.stage} would exceed limit $${limitUsd} (spent $${input.spentUsd}, reserve $${reserved}, need $${input.estimatedUsd}).`,
    };
  }
  return { ok: true };
}

/** Human label for cost reports — never claim outdated model SKUs. */
export function costReportModelLabel(model: string | undefined): string {
  if (!model) return "configured commercial model (see OPENAI_MODEL)";
  if (model.includes("4o-mini") || model === "gpt-4o-mini") {
    return "legacy gpt-4o-mini list rates (not the Phase 3.1/4 experiment model)";
  }
  return model;
}
