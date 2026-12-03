import {
  ResearchProviderHealthSchema,
  type ResearchProvider,
  type ResearchProviderId,
  type ResearchQuery,
} from "@signal/domain";

/**
 * Explicit disabled/degraded provider — never emits synthetic fixture evidence
 * when paid auth/keys/config are missing.
 */
export class DisabledResearchProvider implements ResearchProvider {
  readonly id: ResearchProviderId;
  private readonly reason: string;

  constructor(
    id: ResearchProviderId = "none",
    reason = "Research provider disabled",
  ) {
    this.id = id;
    this.reason = reason;
  }

  async health() {
    return ResearchProviderHealthSchema.parse({
      provider: this.id,
      ok: false,
      error: this.reason,
      checkedAt: new Date().toISOString(),
    });
  }

  async search(
    _query: ResearchQuery,
    _opts?: { allowPaid?: boolean; timeoutMs?: number },
  ): Promise<{ results: never[]; costUsd: number; warnings: string[] }> {
    return {
      results: [],
      costUsd: 0,
      warnings: [`provider_disabled:${this.reason}`],
    };
  }
}
