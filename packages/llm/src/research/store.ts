import {
  EvidencePacketSchema,
  ResearchJobSchema,
  type EvidencePacket,
  type ResearchJob,
} from "@signal/domain";

/**
 * Persistence ports for evidence packets + research jobs.
 * Memory impl for tests; DB wiring can wrap Drizzle tables later (Agent 5 tip / Agent 2 follow-up).
 */

export interface EvidencePacketStore {
  upsert(packet: EvidencePacket): Promise<void>;
  getByPacketId(packetId: string): Promise<EvidencePacket | null>;
  listByEventId(eventId: string): Promise<EvidencePacket[]>;
}

export interface ResearchJobStore {
  /** Returns existing job when idempotencyKey already seen. */
  upsertByIdempotency(job: ResearchJob): Promise<ResearchJob>;
  getByJobKey(jobKey: string): Promise<ResearchJob | null>;
  getByIdempotencyKey(key: string): Promise<ResearchJob | null>;
  update(job: ResearchJob): Promise<void>;
}

export class MemoryEvidencePacketStore implements EvidencePacketStore {
  private readonly byId = new Map<string, EvidencePacket>();

  async upsert(packet: EvidencePacket): Promise<void> {
    const parsed = EvidencePacketSchema.parse(packet);
    this.byId.set(parsed.packetId, parsed);
  }

  async getByPacketId(packetId: string): Promise<EvidencePacket | null> {
    return this.byId.get(packetId) ?? null;
  }

  async listByEventId(eventId: string): Promise<EvidencePacket[]> {
    return [...this.byId.values()].filter((p) => p.eventId === eventId);
  }
}

export class MemoryResearchJobStore implements ResearchJobStore {
  private readonly byKey = new Map<string, ResearchJob>();
  private readonly byIdem = new Map<string, string>();

  async upsertByIdempotency(job: ResearchJob): Promise<ResearchJob> {
    const parsed = ResearchJobSchema.parse(job);
    const existingKey = this.byIdem.get(parsed.idempotencyKey);
    if (existingKey) {
      const existing = this.byKey.get(existingKey);
      if (existing) return existing;
    }
    this.byKey.set(parsed.jobKey, parsed);
    this.byIdem.set(parsed.idempotencyKey, parsed.jobKey);
    return parsed;
  }

  async getByJobKey(jobKey: string): Promise<ResearchJob | null> {
    return this.byKey.get(jobKey) ?? null;
  }

  async getByIdempotencyKey(key: string): Promise<ResearchJob | null> {
    const jobKey = this.byIdem.get(key);
    if (!jobKey) return null;
    return this.byKey.get(jobKey) ?? null;
  }

  async update(job: ResearchJob): Promise<void> {
    const parsed = ResearchJobSchema.parse(job);
    this.byKey.set(parsed.jobKey, parsed);
    this.byIdem.set(parsed.idempotencyKey, parsed.jobKey);
  }
}
