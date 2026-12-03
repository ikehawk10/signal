import { eq } from "drizzle-orm";
import {
  CostLedgerEntrySchema,
  EvidencePacketSchema,
  ResearchJobSchema,
  type CostLedgerEntry,
  type EvidencePacket,
  type ResearchJob,
} from "@signal/domain";
import type { SignalDb } from "./client.js";
import * as schema from "./schema.js";

/**
 * Phase 4 tip — Drizzle-backed persistence for Agent 2 research ports.
 * Append-only cost ledger; never truncates llm_usage or prior packets/jobs.
 */

export class DrizzleEvidencePacketStore {
  constructor(
    private readonly db: SignalDb,
    private readonly clusterIdByEventId?: Map<string, string>,
  ) {}

  async upsert(packet: EvidencePacket): Promise<void> {
    const parsed = EvidencePacketSchema.parse(packet);
    const clusterId = this.clusterIdByEventId?.get(parsed.eventId);
    const existing = await this.db
      .select({ id: schema.evidencePackets.id })
      .from(schema.evidencePackets)
      .where(eq(schema.evidencePackets.packetId, parsed.packetId))
      .limit(1);

    const row = {
      packetId: parsed.packetId,
      eventId: parsed.eventId,
      durableEventKey: parsed.durableEventKey ?? "",
      clusterId: clusterId ?? null,
      packetJson: parsed as unknown as Record<string, unknown>,
      sufficiency: parsed.sufficiency,
      coverageLabel: parsed.coverageLabel,
      researchCostUsd: parsed.researchCostUsd,
      researchLatencyMs: parsed.researchLatencyMs,
      cacheHit: parsed.cacheHit,
      workflowVersion: parsed.workflowVersion,
    };

    if (existing[0]) {
      await this.db
        .update(schema.evidencePackets)
        .set(row)
        .where(eq(schema.evidencePackets.packetId, parsed.packetId));
    } else {
      await this.db.insert(schema.evidencePackets).values(row);
    }
  }

  async getByPacketId(packetId: string): Promise<EvidencePacket | null> {
    const rows = await this.db
      .select()
      .from(schema.evidencePackets)
      .where(eq(schema.evidencePackets.packetId, packetId))
      .limit(1);
    const row = rows[0];
    if (!row) return null;
    return EvidencePacketSchema.parse(row.packetJson);
  }

  async listByEventId(eventId: string): Promise<EvidencePacket[]> {
    const rows = await this.db
      .select()
      .from(schema.evidencePackets)
      .where(eq(schema.evidencePackets.eventId, eventId));
    return rows.map((r) => EvidencePacketSchema.parse(r.packetJson));
  }
}

export class DrizzleResearchJobStore {
  constructor(private readonly db: SignalDb) {}

  async upsertByIdempotency(job: ResearchJob): Promise<ResearchJob> {
    const parsed = ResearchJobSchema.parse(job);
    const byIdem = await this.db
      .select()
      .from(schema.researchJobs)
      .where(eq(schema.researchJobs.idempotencyKey, parsed.idempotencyKey))
      .limit(1);
    if (byIdem[0]) {
      return this.rowToJob(byIdem[0]);
    }
    await this.db.insert(schema.researchJobs).values(this.jobToRow(parsed));
    return parsed;
  }

  async getByJobKey(jobKey: string): Promise<ResearchJob | null> {
    const rows = await this.db
      .select()
      .from(schema.researchJobs)
      .where(eq(schema.researchJobs.jobKey, jobKey))
      .limit(1);
    return rows[0] ? this.rowToJob(rows[0]) : null;
  }

  async getByIdempotencyKey(key: string): Promise<ResearchJob | null> {
    const rows = await this.db
      .select()
      .from(schema.researchJobs)
      .where(eq(schema.researchJobs.idempotencyKey, key))
      .limit(1);
    return rows[0] ? this.rowToJob(rows[0]) : null;
  }

  async update(job: ResearchJob): Promise<void> {
    const parsed = ResearchJobSchema.parse(job);
    const existing = await this.db
      .select({ id: schema.researchJobs.id })
      .from(schema.researchJobs)
      .where(eq(schema.researchJobs.jobKey, parsed.jobKey))
      .limit(1);
    const row = this.jobToRow(parsed);
    if (existing[0]) {
      await this.db
        .update(schema.researchJobs)
        .set(row)
        .where(eq(schema.researchJobs.jobKey, parsed.jobKey));
    } else {
      await this.db.insert(schema.researchJobs).values(row);
    }
  }

  private jobToRow(job: ResearchJob) {
    return {
      jobKey: job.jobKey,
      eventId: job.eventId,
      idempotencyKey: job.idempotencyKey,
      status: job.status,
      planJson: job.plan as unknown as Record<string, unknown>,
      iteration: job.iteration,
      cacheHit: job.cacheHit,
      costUsd: job.costUsd,
      latencyMs: job.latencyMs,
      error: job.error ?? null,
      startedAt: job.startedAt ? new Date(job.startedAt) : null,
      finishedAt: job.finishedAt ? new Date(job.finishedAt) : null,
    };
  }

  private rowToJob(row: typeof schema.researchJobs.$inferSelect): ResearchJob {
    return ResearchJobSchema.parse({
      jobKey: row.jobKey,
      eventId: row.eventId,
      idempotencyKey: row.idempotencyKey,
      status: row.status,
      plan: row.planJson,
      iteration: row.iteration,
      cacheHit: row.cacheHit,
      costUsd: row.costUsd,
      latencyMs: row.latencyMs,
      error: row.error ?? undefined,
      startedAt: row.startedAt?.toISOString(),
      finishedAt: row.finishedAt?.toISOString(),
    });
  }
}

/** Append-only cost stage rows — never deletes history. */
export async function appendCostStageEntries(
  db: SignalDb,
  entries: CostLedgerEntry[],
): Promise<void> {
  for (const raw of entries) {
    const entry = CostLedgerEntrySchema.parse(raw);
    const existing = await db
      .select({ id: schema.costStageLedger.id })
      .from(schema.costStageLedger)
      .where(eq(schema.costStageLedger.entryId, entry.id))
      .limit(1);
    if (existing[0]) continue;
    await db.insert(schema.costStageLedger).values({
      entryId: entry.id,
      stage: entry.stage,
      provider: entry.provider,
      modelOrSku: entry.modelOrSku ?? null,
      units: entry.units,
      unitKind: entry.unitKind,
      estimatedUsd: entry.estimatedUsd,
      actualUsd: entry.actualUsd ?? null,
      billingStatus: entry.billingStatus,
      eventId: entry.eventId ?? null,
      jobKey: entry.jobKey ?? null,
      notes: entry.notes ?? null,
    });
  }
}

/** Soft-upsert research cache snapshot (invalidation sets invalidated_at). */
export async function upsertResearchCacheRow(
  db: SignalDb,
  input: {
    cacheKey: string;
    eventId: string;
    workflowVersion: string;
    providerConfigHash: string;
    packet: EvidencePacket;
    contentFingerprints: string[];
    invalidatedAt?: string | null;
  },
): Promise<void> {
  const existing = await db
    .select({ id: schema.researchCache.id })
    .from(schema.researchCache)
    .where(eq(schema.researchCache.cacheKey, input.cacheKey))
    .limit(1);
  const row = {
    cacheKey: input.cacheKey,
    eventId: input.eventId,
    workflowVersion: input.workflowVersion,
    providerConfigHash: input.providerConfigHash,
    packetJson: input.packet as unknown as Record<string, unknown>,
    contentFingerprintsJson: input.contentFingerprints,
    invalidatedAt: input.invalidatedAt ? new Date(input.invalidatedAt) : null,
  };
  if (existing[0]) {
    await db
      .update(schema.researchCache)
      .set(row)
      .where(eq(schema.researchCache.cacheKey, input.cacheKey));
  } else {
    await db.insert(schema.researchCache).values(row);
  }
}
