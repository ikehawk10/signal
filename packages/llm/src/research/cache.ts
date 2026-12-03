import fs from "node:fs";
import path from "node:path";
import {
  EvidencePacketSchema,
  type EvidencePacket,
} from "@signal/domain";
import { contentHash } from "@signal/domain";
import { ensureDir, signalDataDir } from "../paths.js";
import { RESEARCH_WORKFLOW_VERSION } from "./config.js";

export type ResearchEditionMode = "fixture" | "live";

export interface ResearchCacheKeyInput {
  eventId: string;
  objectives: string[];
  workflowVersion?: string;
  providerConfigHash: string;
  contentFingerprints?: string[];
  freshnessWindowMs?: number;
  /**
   * Isolate fixture vs live cache namespaces so a fixture research packet
   * can never be reused as a live edition cache hit.
   */
  editionMode?: ResearchEditionMode;
}

export interface ResearchCacheEntry {
  cacheKey: string;
  eventId: string;
  workflowVersion: string;
  providerConfigHash: string;
  packet: EvidencePacket;
  contentFingerprints: string[];
  createdAt: string;
  invalidatedAt?: string;
}

export function buildResearchCacheKey(input: ResearchCacheKeyInput): string {
  return contentHash([
    input.eventId,
    ...(input.objectives ?? []).slice().sort(),
    input.workflowVersion ?? RESEARCH_WORKFLOW_VERSION,
    input.providerConfigHash,
    input.editionMode ?? "unspecified",
    ...(input.contentFingerprints ?? []).slice().sort(),
  ]);
}

export function hashProviderConfig(parts: {
  providerId: string;
  searchEnabled: boolean;
  searchLimitUsd: number;
  editionMode?: ResearchEditionMode;
}): string {
  return contentHash([
    parts.providerId,
    parts.searchEnabled ? "1" : "0",
    String(parts.searchLimitUsd),
    parts.editionMode ?? "unspecified",
  ]);
}

export interface ResearchCacheStore {
  get(cacheKey: string): ResearchCacheEntry | null;
  put(entry: ResearchCacheEntry): void;
  /** Soft-invalidate; preserves historical snapshot. */
  invalidate(cacheKey: string, reason?: string): void;
  /** Invalidate all live entries for an event (material development). */
  invalidateEvent(eventId: string, reason?: string): number;
  listForEvent(eventId: string): ResearchCacheEntry[];
}

function isFresh(
  entry: ResearchCacheEntry,
  freshnessWindowMs?: number,
): boolean {
  if (entry.invalidatedAt) return false;
  if (!freshnessWindowMs || freshnessWindowMs <= 0) return true;
  const created = Date.parse(entry.createdAt);
  if (!Number.isFinite(created)) return false;
  return Date.now() - created <= freshnessWindowMs;
}

/**
 * File-backed research cache. Invalidation marks entries; does not delete snapshots.
 */
export class FileResearchCacheStore implements ResearchCacheStore {
  private readonly dir: string;

  constructor(dir?: string) {
    this.dir = dir ?? path.join(signalDataDir(), "research-cache");
    ensureDir(this.dir);
  }

  private pathFor(cacheKey: string): string {
    return path.join(this.dir, `${cacheKey}.json`);
  }

  get(cacheKey: string): ResearchCacheEntry | null {
    try {
      const file = this.pathFor(cacheKey);
      if (!fs.existsSync(file)) return null;
      const raw = JSON.parse(fs.readFileSync(file, "utf8")) as ResearchCacheEntry;
      if (raw.cacheKey !== cacheKey) return null;
      EvidencePacketSchema.parse(raw.packet);
      return raw;
    } catch {
      return null;
    }
  }

  put(entry: ResearchCacheEntry): void {
    ensureDir(this.dir);
    EvidencePacketSchema.parse(entry.packet);
    fs.writeFileSync(this.pathFor(entry.cacheKey), JSON.stringify(entry, null, 2));
  }

  invalidate(cacheKey: string, _reason?: string): void {
    const existing = this.get(cacheKey);
    if (!existing || existing.invalidatedAt) return;
    const next: ResearchCacheEntry = {
      ...existing,
      invalidatedAt: new Date().toISOString(),
    };
    fs.writeFileSync(this.pathFor(cacheKey), JSON.stringify(next, null, 2));
  }

  invalidateEvent(eventId: string, reason?: string): number {
    let n = 0;
    for (const entry of this.listForEvent(eventId)) {
      if (!entry.invalidatedAt) {
        this.invalidate(entry.cacheKey, reason);
        n += 1;
      }
    }
    return n;
  }

  listForEvent(eventId: string): ResearchCacheEntry[] {
    ensureDir(this.dir);
    const out: ResearchCacheEntry[] = [];
    for (const name of fs.readdirSync(this.dir)) {
      if (!name.endsWith(".json")) continue;
      try {
        const raw = JSON.parse(
          fs.readFileSync(path.join(this.dir, name), "utf8"),
        ) as ResearchCacheEntry;
        if (raw.eventId === eventId) out.push(raw);
      } catch {
        /* skip corrupt */
      }
    }
    return out;
  }

  /** Lookup live fresh entry by key inputs. */
  lookupLive(
    input: ResearchCacheKeyInput,
  ): ResearchCacheEntry | null {
    const key = buildResearchCacheKey(input);
    const entry = this.get(key);
    if (!entry) return null;
    if (!isFresh(entry, input.freshnessWindowMs)) return null;
    return entry;
  }
}

/** In-memory cache for unit tests. */
export class MemoryResearchCacheStore implements ResearchCacheStore {
  private readonly map = new Map<string, ResearchCacheEntry>();

  get(cacheKey: string): ResearchCacheEntry | null {
    return this.map.get(cacheKey) ?? null;
  }

  put(entry: ResearchCacheEntry): void {
    EvidencePacketSchema.parse(entry.packet);
    this.map.set(entry.cacheKey, { ...entry });
  }

  invalidate(cacheKey: string): void {
    const existing = this.map.get(cacheKey);
    if (!existing || existing.invalidatedAt) return;
    this.map.set(cacheKey, {
      ...existing,
      invalidatedAt: new Date().toISOString(),
    });
  }

  invalidateEvent(eventId: string): number {
    let n = 0;
    for (const [k, v] of this.map) {
      if (v.eventId === eventId && !v.invalidatedAt) {
        this.map.set(k, { ...v, invalidatedAt: new Date().toISOString() });
        n += 1;
      }
    }
    return n;
  }

  listForEvent(eventId: string): ResearchCacheEntry[] {
    return [...this.map.values()].filter((e) => e.eventId === eventId);
  }

  lookupLive(input: ResearchCacheKeyInput): ResearchCacheEntry | null {
    const key = buildResearchCacheKey(input);
    const entry = this.get(key);
    if (!entry || !isFresh(entry, input.freshnessWindowMs)) return null;
    return entry;
  }
}

/**
 * Detect material development: new fingerprints not present in cached set.
 */
export function shouldInvalidateForMaterialChange(input: {
  cachedFingerprints: string[];
  incomingFingerprints: string[];
}): boolean {
  const cached = new Set(input.cachedFingerprints.filter(Boolean));
  if (cached.size === 0) return false;
  return input.incomingFingerprints.some((fp) => fp && !cached.has(fp));
}
