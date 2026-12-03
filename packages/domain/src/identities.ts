import { canonicalizeUrl } from "./clustering.js";
import { canonicalPublisherName } from "./publishers.js";

/**
 * Durable identity helpers for Phase 3 contracts.
 * Prefer stable keys over ephemeral DB UUIDs when linking across editions.
 * Pure JS hash — safe for shared domain imports (no node:crypto).
 */

function fnv1a(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  // unsigned + hex
  return (h >>> 0).toString(16).padStart(8, "0");
}

export function hashId(parts: string[], prefix: string): string {
  const payload = parts.map((p) => p.trim().toLowerCase()).join("|");
  const a = fnv1a(payload);
  const b = fnv1a(`${payload}#${prefix}`);
  const c = fnv1a(`${prefix}|${payload}|${a}`);
  return `${prefix}_${a}${b}${c}`.slice(0, prefix.length + 1 + 24);
}

/**
 * Event / development fingerprint — paraphrase-oriented title tokens + host path.
 * Day is intentionally omitted so same-event coverage stays stable across days.
 * Prefer clustering.durableEventKey when article entities/locations are available.
 */
export function durableEventId(input: {
  canonicalTitle: string;
  primaryUrl?: string;
  /** @deprecated Ignored for stability — retained for call-site compatibility. */
  firstSeenDay?: string;
}): string {
  let hostPath = "";
  if (input.primaryUrl) {
    try {
      const u = new URL(canonicalizeUrl(input.primaryUrl));
      hostPath = `${u.hostname}${u.pathname}`;
    } catch {
      hostPath = input.primaryUrl;
    }
  }
  void input.firstSeenDay;
  return hashId([input.canonicalTitle, hostPath], "evt");
}

/**
 * Narrative identity — topic + entity anchors; survives edition rebuilds,
 * paraphrased headlines, and publication-day drift (Agent 4 Following).
 */
export function durableNarrativeId(input: {
  topicKey: string;
  entityKeys?: string[];
}): string {
  const entities = [...(input.entityKeys ?? [])].map((e) => e.toLowerCase()).sort();
  return hashId([input.topicKey, ...entities], "nar");
}

/** Trend identity for Horizon structure (not a single headline). */
export function durableTrendId(input: {
  theme: string;
  windowDays: number;
}): string {
  return hashId([input.theme, String(input.windowDays)], "trd");
}

/** Forecast identity — attributed statement + horizon bucket. */
export function durableForecastId(input: {
  text: string;
  attribution?: string;
  horizon?: string;
}): string {
  return hashId(
    [input.text, input.attribution ?? "unattributed", input.horizon ?? "near-term"],
    "fc",
  );
}

/** Source identity — canonical publisher + feed URL when present. */
export function durableSourceId(input: {
  publisher: string;
  feedUrl?: string;
}): string {
  return hashId(
    [canonicalPublisherName(input.publisher), input.feedUrl ?? ""],
    "src",
  );
}
