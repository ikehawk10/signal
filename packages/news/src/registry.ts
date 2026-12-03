import type { CoverageMode } from "@signal/domain";

export interface SourceRegistryEntry {
  id: string;
  kind: "rss" | "fixture" | "api";
  name: string;
  url?: string;
  topics: string[];
  coverageMode: CoverageMode;
  scheduleMinutes: number;
  licenseNotes: string;
  enabledByDefault: boolean;
  /**
   * Operational notes for integrators (not shown in consumer UI).
   * Agent 1 owns URL replacement when a feed is known-broken.
   */
  operationalNotes?: string;
}

/**
 * Curated configurable source registry across topics.
 * Full-text republication is never enabled — RSS fields are excerpt/headline only.
 * Paywalls are never bypassed.
 */
export const SOURCE_REGISTRY: SourceRegistryEntry[] = [
  {
    id: "fixture-corpus",
    kind: "fixture",
    name: "Phase 2 fixture corpus",
    topics: ["world", "business", "technology", "climate", "health", "security"],
    coverageMode: "excerpt",
    scheduleMinutes: 0,
    licenseNotes:
      "Synthetic fixture headlines/snippets for demo only. Not real news. Clearly labeled in UI.",
    enabledByDefault: true,
  },
  {
    id: "reuters-world",
    kind: "rss",
    name: "Reuters World RSS",
    url: "https://www.reutersagency.com/feed/?taxonomy=best-topics&post_type=best",
    topics: ["world", "business"],
    coverageMode: "excerpt",
    scheduleMinutes: 60,
    licenseNotes:
      "RSS metadata for personal non-substitutive use; link out; do not republish full text. No paywall bypass.",
    // Keep enabled so health reports the failure; Agent 1 owns replacement URL.
    enabledByDefault: true,
    operationalNotes:
      "VERIFIED BROKEN 2026-12-02: agency feed returns HTTP 404 after redirect. Direct reuters.com RSS often 401/bot-gated. Agent 1 must replace or disable with a license-compatible source — do not fabricate articles. Failures surface in DevPanel/source health only.",
  },
  {
    id: "npr-news",
    kind: "rss",
    name: "NPR News RSS",
    url: "https://feeds.npr.org/1001/rss.xml",
    topics: ["world", "politics", "health"],
    coverageMode: "excerpt",
    scheduleMinutes: 60,
    licenseNotes:
      "NPR RSS terms: attribution + link-back; snippets only; no full-text hosting.",
    enabledByDefault: true,
  },
  {
    id: "bbc-world",
    kind: "rss",
    name: "BBC World RSS",
    url: "http://feeds.bbci.co.uk/news/world/rss.xml",
    topics: ["world", "security"],
    coverageMode: "excerpt",
    scheduleMinutes: 45,
    licenseNotes:
      "BBC RSS for personal use with linking; do not scrape paywalled/full body beyond feed fields.",
    enabledByDefault: true,
  },
  {
    id: "guardian-world",
    kind: "rss",
    name: "The Guardian World RSS",
    url: "https://www.theguardian.com/world/rss",
    topics: ["world", "climate"],
    coverageMode: "excerpt",
    scheduleMinutes: 60,
    licenseNotes:
      "Guardian Open Platform / RSS: use feed fields with attribution; no wholesale republication.",
    enabledByDefault: true,
  },
  {
    id: "guardian-tech",
    kind: "rss",
    name: "The Guardian Technology RSS",
    url: "https://www.theguardian.com/technology/rss",
    topics: ["technology", "business"],
    coverageMode: "excerpt",
    scheduleMinutes: 90,
    licenseNotes:
      "Guardian RSS technology section; snippets + links only.",
    enabledByDefault: true,
  },
  {
    id: "bbc-science",
    kind: "rss",
    name: "BBC Science & Environment RSS",
    url: "http://feeds.bbci.co.uk/news/science_and_environment/rss.xml",
    topics: ["science", "climate"],
    coverageMode: "excerpt",
    scheduleMinutes: 120,
    licenseNotes: "BBC RSS; link out; no full-body scrape.",
    enabledByDefault: true,
  },
];

export function registryById(id: string): SourceRegistryEntry | undefined {
  return SOURCE_REGISTRY.find((s) => s.id === id);
}
