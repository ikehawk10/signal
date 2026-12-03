import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterEach, describe, expect, it } from "vitest";
import { emptyEvidencePacket, ResearchJobSchema } from "@signal/domain";
import { applyMigrations } from "./migrate.js";
import * as schema from "./schema.js";
import {
  DrizzleEvidencePacketStore,
  DrizzleResearchJobStore,
  appendCostStageEntries,
} from "./research-stores.js";

let client: PGlite | null = null;

afterEach(async () => {
  if (client) {
    await client.close();
    client = null;
  }
});

describe("Phase 4 Drizzle research stores", () => {
  it("upserts packets and jobs without wiping prior rows", async () => {
    client = new PGlite();
    await client.waitReady;
    await applyMigrations(client);
    const db = drizzle(client, { schema });

    const packets = new DrizzleEvidencePacketStore(db);
    const jobs = new DrizzleResearchJobStore(db);

    const packet = emptyEvidencePacket({
      packetId: "pkt_tip_1",
      eventId: "evt_tip_1",
      coverageLabel: "fixture",
    });
    await packets.upsert(packet);
    await packets.upsert({ ...packet, sufficiency: "partial" });

    const loaded = await packets.getByPacketId("pkt_tip_1");
    expect(loaded?.sufficiency).toBe("partial");
    expect((await packets.listByEventId("evt_tip_1")).length).toBe(1);

    const job = ResearchJobSchema.parse({
      jobKey: "rj_tip_1",
      eventId: "evt_tip_1",
      idempotencyKey: "idem_tip_1",
      status: "completed",
      plan: {
        eventId: "evt_tip_1",
        objectives: ["Find primary source"],
      },
    });
    const first = await jobs.upsertByIdempotency(job);
    const again = await jobs.upsertByIdempotency({
      ...job,
      status: "running",
    });
    expect(again.status).toBe(first.status);
    expect(again.status).toBe("completed");

    await jobs.update({ ...job, status: "degraded", costUsd: 0.01 });
    const updated = await jobs.getByJobKey("rj_tip_1");
    expect(updated?.status).toBe("degraded");

    await appendCostStageEntries(db, [
      {
        id: "cost_tip_1",
        stage: "search",
        provider: "fixture",
        estimatedUsd: 0,
        createdAt: new Date().toISOString(),
        units: 0,
        unitKind: "usd_direct",
        billingStatus: "estimated",
      },
    ]);
    // Second append with same entryId is a no-op (append-only / idempotent).
    await appendCostStageEntries(db, [
      {
        id: "cost_tip_1",
        stage: "search",
        provider: "fixture",
        estimatedUsd: 0,
        createdAt: new Date().toISOString(),
        units: 0,
        unitKind: "usd_direct",
        billingStatus: "estimated",
      },
    ]);
    const ledger = await db.select().from(schema.costStageLedger);
    expect(ledger.length).toBe(1);
  });
});
