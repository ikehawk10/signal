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
import {
  costLedgerLockPath,
  withCrossProcessLock,
} from "./cross-process-lock.js";
import * as schema from "./schema.js";

/**
 * Phase 4 tip — Drizzle-backed persistence for Agent 2 research ports.
 * Append-only cost ledger; never truncates llm_usage or prior packets/jobs.
 */

class AsyncMutex {
  private chain: Promise<void> = Promise.resolve();
  run<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
}

/**
 * Shared, durable Drizzle cost ledger for ResearchBudgetTracker.
 * list() reads all historical rows (pending/confirmed/uncertain) so budget
 * math never infers remaining spend from the current job alone.
 * withLock serializes reserve/settle in-process AND across processes via a
 * SIGNAL_DATA_DIR lockfile (completes atomic budget reservations).
 */
export class DrizzleCostLedgerStore {
  private readonly mutex = new AsyncMutex();
  private readonly lockPath: string;

  constructor(
    private readonly db: SignalDb,
    opts?: { lockPath?: string },
  ) {
    this.lockPath = opts?.lockPath ?? costLedgerLockPath();
  }

  private rowToEntry(
    row: typeof schema.costStageLedger.$inferSelect,
  ): CostLedgerEntry {
    return CostLedgerEntrySchema.parse({
      id: row.entryId,
      stage: row.stage,
      provider: row.provider,
      modelOrSku: row.modelOrSku ?? undefined,
      units: row.units,
      unitKind: row.unitKind,
      estimatedUsd: row.estimatedUsd,
      actualUsd: row.actualUsd ?? undefined,
      billingStatus: row.billingStatus,
      eventId: row.eventId ?? undefined,
      jobKey: row.jobKey ?? undefined,
      notes: row.notes ?? undefined,
      createdAt: row.createdAt.toISOString(),
    });
  }

  async list(): Promise<CostLedgerEntry[]> {
    const rows = await this.db.select().from(schema.costStageLedger);
    return rows.map((r) => this.rowToEntry(r));
  }

  async append(entry: CostLedgerEntry): Promise<void> {
    const parsed = CostLedgerEntrySchema.parse(entry);
    const existing = await this.db
      .select({ id: schema.costStageLedger.id })
      .from(schema.costStageLedger)
      .where(eq(schema.costStageLedger.entryId, parsed.id))
      .limit(1);
    if (existing[0]) return;
    await this.db.insert(schema.costStageLedger).values({
      entryId: parsed.id,
      stage: parsed.stage,
      provider: parsed.provider,
      modelOrSku: parsed.modelOrSku ?? null,
      units: parsed.units,
      unitKind: parsed.unitKind,
      estimatedUsd: parsed.estimatedUsd,
      actualUsd: parsed.actualUsd ?? null,
      billingStatus: parsed.billingStatus,
      eventId: parsed.eventId ?? null,
      jobKey: parsed.jobKey ?? null,
      notes: parsed.notes ?? null,
      createdAt: new Date(parsed.createdAt),
    });
  }

  async updateEntry(entry: CostLedgerEntry): Promise<void> {
    const parsed = CostLedgerEntrySchema.parse(entry);
    const existing = await this.db
      .select({ id: schema.costStageLedger.id })
      .from(schema.costStageLedger)
      .where(eq(schema.costStageLedger.entryId, parsed.id))
      .limit(1);
    const row = {
      stage: parsed.stage,
      provider: parsed.provider,
      modelOrSku: parsed.modelOrSku ?? null,
      units: parsed.units,
      unitKind: parsed.unitKind,
      estimatedUsd: parsed.estimatedUsd,
      actualUsd: parsed.actualUsd ?? null,
      billingStatus: parsed.billingStatus,
      eventId: parsed.eventId ?? null,
      jobKey: parsed.jobKey ?? null,
      notes: parsed.notes ?? null,
    };
    if (existing[0]) {
      await this.db
        .update(schema.costStageLedger)
        .set(row)
        .where(eq(schema.costStageLedger.entryId, parsed.id));
    } else {
      await this.db.insert(schema.costStageLedger).values({
        entryId: parsed.id,
        ...row,
        createdAt: new Date(parsed.createdAt),
      });
    }
  }

  withLock<T>(fn: () => Promise<T>): Promise<T> {
    return this.mutex.run(() => withCrossProcessLock(this.lockPath, fn));
  }
}

/** Identity fields that must survive ranking / edition rebuilds. */
export const CLUSTER_IDENTITY_KEYS = [
  "durableNarrativeKey",
  "durableEventKey",
  "legacyDayScopedKey",
] as const;

export function mergeClusterSignificance(
  existing: unknown,
  rankingPatch: Record<string, unknown>,
): Record<string, unknown> {
  const prev =
    existing && typeof existing === "object" && !Array.isArray(existing)
      ? { ...(existing as Record<string, unknown>) }
      : {};
  const identity: Record<string, unknown> = {};
  for (const key of CLUSTER_IDENTITY_KEYS) {
    if (typeof prev[key] === "string" && prev[key]) {
      identity[key] = prev[key];
    }
  }
  return {
    ...prev,
    ranking: rankingPatch,
    ...identity,
  };
}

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
