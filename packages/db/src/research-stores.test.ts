import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildPrimaryOnlyEvidencePacket,
  candidateToPrimaryDocument,
  discoverPrimary,
  emptyEvidencePacket,
  ResearchJobSchema,
} from "@signal/domain";
import { applyMigrations } from "./migrate.js";
import * as schema from "./schema.js";
import {
  DrizzleCostLedgerStore,
  DrizzleEvidencePacketStore,
  DrizzleResearchJobStore,
  appendCostStageEntries,
  mergeClusterSignificance,
} from "./research-stores.js";
import { costLedgerLockPath } from "./cross-process-lock.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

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

  it("DrizzleCostLedgerStore preserves pending→confirmed across list/update", async () => {
    client = new PGlite();
    await client.waitReady;
    await applyMigrations(client);
    const db = drizzle(client, { schema });
    const store = new DrizzleCostLedgerStore(db);

    await store.append({
      id: "cost_reserve_1",
      stage: "search",
      provider: "tavily",
      estimatedUsd: 0.25,
      billingStatus: "estimated",
      units: 1,
      unitKind: "usd_direct",
      notes: "reservation:pending",
      eventId: "evt_durable_a",
      jobKey: "job_a",
      createdAt: new Date().toISOString(),
    });

    const listed = await store.list();
    expect(listed).toHaveLength(1);
    expect(listed[0]!.billingStatus).toBe("estimated");
    expect(listed[0]!.notes).toContain("reservation:pending");

    await store.updateEntry({
      ...listed[0]!,
      billingStatus: "confirmed",
      actualUsd: 0.22,
      notes: "settled",
    });

    const after = await store.list();
    expect(after).toHaveLength(1);
    expect(after[0]!.billingStatus).toBe("confirmed");
    expect(after[0]!.actualUsd).toBe(0.22);

    // Restart simulation: new store instance sees shared history.
    const store2 = new DrizzleCostLedgerStore(db);
    const restarted = await store2.list();
    expect(restarted).toHaveLength(1);
    expect(restarted[0]!.estimatedUsd).toBe(0.25);
  });

  it("primary-only packets for unrelated events do not overwrite each other", async () => {
    client = new PGlite();
    await client.waitReady;
    await applyMigrations(client);
    const db = drizzle(client, { schema });
    const packets = new DrizzleEvidencePacketStore(db);

    const { candidates } = await discoverPrimary("federal_reserve", {
      mode: "fixture",
    });
    const docs = candidates.map((c) => candidateToPrimaryDocument(c));
    const pktA = buildPrimaryOnlyEvidencePacket({
      durableEventKey: "evt_alpha_rates",
      documents: docs,
      coverageLabel: "fixture",
    });
    const pktB = buildPrimaryOnlyEvidencePacket({
      durableEventKey: "evt_beta_housing",
      documents: docs,
      coverageLabel: "fixture",
    });
    expect(pktA.packetId).not.toBe(pktB.packetId);

    await packets.upsert(pktA);
    await packets.upsert(pktB);

    const loadedA = await packets.getByPacketId(pktA.packetId);
    const loadedB = await packets.getByPacketId(pktB.packetId);
    expect(loadedA?.eventId).toBe("evt_alpha_rates");
    expect(loadedB?.eventId).toBe("evt_beta_housing");
    expect((await packets.listByEventId("evt_alpha_rates")).map((p) => p.packetId)).toEqual([
      pktA.packetId,
    ]);
    expect((await packets.listByEventId("evt_beta_housing")).map((p) => p.packetId)).toEqual([
      pktB.packetId,
    ]);
    expect(await packets.getByPacketId(pktA.packetId)).not.toBeNull();
    // Shared connector docs must not collapse identities.
    expect(loadedA?.packetId).not.toBe(loadedB?.packetId);
  });

  it("cross-process withLock serializes concurrent reserve-style appends", async () => {
    client = new PGlite();
    await client.waitReady;
    await applyMigrations(client);
    const db = drizzle(client, { schema });
    const lockDir = fs.mkdtempSync(path.join(os.tmpdir(), "signal-ledger-lock-"));
    const lockPath = costLedgerLockPath(lockDir);
    const storeA = new DrizzleCostLedgerStore(db, { lockPath });
    const storeB = new DrizzleCostLedgerStore(db, { lockPath });

    const limitUsd = 0.5;
    const attempt = async (store: DrizzleCostLedgerStore, id: string) => {
      return store.withLock(async () => {
        const entries = await store.list();
        const reserved = entries
          .filter((e) => e.stage === "search")
          .reduce((s, e) => s + e.estimatedUsd, 0);
        if (reserved + 0.4 > limitUsd) {
          return { ok: false as const, id };
        }
        await store.append({
          id,
          stage: "search",
          provider: "tavily",
          estimatedUsd: 0.4,
          billingStatus: "estimated",
          units: 1,
          unitKind: "usd_direct",
          notes: "reservation:pending",
          createdAt: new Date().toISOString(),
        });
        return { ok: true as const, id };
      });
    };

    const results = await Promise.all([
      attempt(storeA, "cost_race_a"),
      attempt(storeB, "cost_race_b"),
    ]);
    const oks = results.filter((r) => r.ok);
    expect(oks).toHaveLength(1);
    const listed = await storeA.list();
    expect(listed).toHaveLength(1);
    expect(listed[0]!.estimatedUsd).toBe(0.4);
  });

  it("mergeClusterSignificance preserves identity across consecutive ranking writes", () => {
    const identity = {
      durableNarrativeKey: "nar_abc",
      durableEventKey: "evt_abc",
      legacyDayScopedKey: "legacy_abc",
    };
    const edition1 = mergeClusterSignificance(identity, {
      experience: "briefing",
      rank: 1,
      reasons: ["important"],
    });
    expect(edition1.durableNarrativeKey).toBe("nar_abc");
    expect(edition1.durableEventKey).toBe("evt_abc");
    expect(edition1.legacyDayScopedKey).toBe("legacy_abc");
    expect((edition1.ranking as { rank: number }).rank).toBe(1);

    const edition2 = mergeClusterSignificance(edition1, {
      experience: "briefing",
      rank: 2,
      reasons: ["still important"],
    });
    expect(edition2.durableNarrativeKey).toBe("nar_abc");
    expect(edition2.durableEventKey).toBe("evt_abc");
    expect(edition2.legacyDayScopedKey).toBe("legacy_abc");
    expect((edition2.ranking as { rank: number }).rank).toBe(2);
    // Ranking overwrite must not destroy identity even if patch tries.
    const hostile = mergeClusterSignificance(edition2, {
      durableEventKey: "should_not_win",
      rank: 3,
    });
    expect(hostile.durableEventKey).toBe("evt_abc");
  });
});
