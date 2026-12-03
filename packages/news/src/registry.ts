import type { CoverageMode } from "@signal/domain";

export interface SourceRegistryEntry {
  id: string;
  kind: "rss" | "fixture" | "api";
  name: string;
  /** Short publisher label used for lean lookup + diversity — never invent under another brand. */
  publisher: string;
  url?: string;
  topics: string[];
  coverageMode: CoverageMode;
  scheduleMinutes: number;
  licenseNotes: string;
  enabledByDefault: boolean;
  /** When disabled, explain why (broken feed, gated, intentional pause). */
  disabledReason?: string;
  /** Optional integrator notes (DevPanel / ops — not consumer UI). */
  operationalNotes?: string;
}

/**
 * Curated configurable source registry across topics and orientations.
 * Full-text republication is never enabled — RSS fields are excerpt/headline only.
 * Paywalls are never bypassed.
 *
 * Reuters consumer/agency RSS is currently gated or 404 — see disabled `reuters-world`.
 * Replacement wire-quality coverage comes from other named publishers, not a silent rename.
 */
export const SOURCE_REGISTRY: SourceRegistryEntry[] = [
  {
    id: "fixture-corpus",
    kind: "fixture",
    name: "Phase 2 fixture corpus",
    publisher: "Fixture Corpus",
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
    publisher: "Reuters",
    url: "https://www.reutersagency.com/feed/?taxonomy=best-topics&post_type=best",
    topics: ["world", "business"],
    coverageMode: "excerpt",
    scheduleMinutes: 60,
    licenseNotes:
      "RSS metadata for personal non-substitutive use; link out; do not republish full text. No paywall bypass.",
    enabledByDefault: false,
    disabledReason:
      "Verified broken 2026-12-02: agency URL 404 after redirect; reuters.com consumer RSS 401/bot-gated. Kept for provenance — do not fetch or invent stand-ins under the Reuters name.",
  },
  {
    id: "npr-news",
    kind: "rss",
    name: "NPR News RSS",
    publisher: "NPR",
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
    publisher: "BBC",
    url: "https://feeds.bbci.co.uk/news/world/rss.xml",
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
    publisher: "The Guardian",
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
    publisher: "The Guardian",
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
    publisher: "BBC",
    url: "https://feeds.bbci.co.uk/news/science_and_environment/rss.xml",
    topics: ["science", "climate"],
    coverageMode: "excerpt",
    scheduleMinutes: 120,
    licenseNotes: "BBC RSS; link out; no full-body scrape.",
    enabledByDefault: true,
  },
  {
    id: "nyt-world",
    kind: "rss",
    name: "NYTimes World RSS",
    publisher: "New York Times",
    url: "https://rss.nytimes.com/services/xml/rss/nyt/World.xml",
    topics: ["world", "politics"],
    coverageMode: "excerpt",
    scheduleMinutes: 60,
    licenseNotes:
      "NYT RSS headlines/snippets for personal use with link-out; no full-text republication or paywall bypass.",
    enabledByDefault: true,
  },
  {
    id: "wsj-world",
    kind: "rss",
    name: "WSJ World News RSS",
    publisher: "Wall Street Journal",
    url: "https://feeds.a.dj.com/rss/RSSWorldNews.xml",
    topics: ["world", "business"],
    coverageMode: "excerpt",
    scheduleMinutes: 60,
    licenseNotes:
      "WSJ RSS feed fields only; link out; do not scrape subscriber full text.",
    enabledByDefault: true,
  },
  {
    id: "wapo-world",
    kind: "rss",
    name: "Washington Post World RSS",
    publisher: "Washington Post",
    url: "https://feeds.washingtonpost.com/rss/world",
    topics: ["world", "politics"],
    coverageMode: "excerpt",
    scheduleMinutes: 60,
    licenseNotes:
      "Washington Post RSS snippets with attribution; no wholesale republication.",
    enabledByDefault: true,
  },
  {
    id: "aljazeera-english",
    kind: "rss",
    name: "Al Jazeera English RSS",
    publisher: "Al Jazeera",
    url: "https://www.aljazeera.com/xml/rss/all.xml",
    topics: ["world", "security"],
    coverageMode: "excerpt",
    scheduleMinutes: 60,
    licenseNotes:
      "Al Jazeera English RSS; attribution + link-out; snippets only.",
    enabledByDefault: true,
  },
  {
    id: "fox-world",
    kind: "rss",
    name: "Fox News World RSS",
    publisher: "Fox News",
    url: "https://moxie.foxnews.com/google-publisher/world.xml",
    topics: ["world", "politics"],
    coverageMode: "excerpt",
    scheduleMinutes: 60,
    licenseNotes:
      "Fox News RSS fields for personal reading with link-out; no full-body scrape.",
    enabledByDefault: true,
  },
  {
    id: "sky-world",
    kind: "rss",
    name: "Sky News World RSS",
    publisher: "Sky News",
    url: "https://feeds.skynews.com/feeds/rss/world.xml",
    topics: ["world", "security"],
    coverageMode: "excerpt",
    scheduleMinutes: 60,
    licenseNotes:
      "Sky News RSS; personal use with linking; feed fields only.",
    enabledByDefault: true,
  },
  {
    id: "bloomberg-markets",
    kind: "rss",
    name: "Bloomberg Markets RSS",
    publisher: "Bloomberg",
    url: "https://feeds.bloomberg.com/markets/news.rss",
    topics: ["business"],
    coverageMode: "excerpt",
    scheduleMinutes: 60,
    licenseNotes:
      "Bloomberg RSS headlines/snippets; link out; no paywall bypass.",
    enabledByDefault: true,
  },
  {
    id: "ars-technica",
    kind: "rss",
    name: "Ars Technica RSS",
    publisher: "Ars Technica",
    url: "https://feeds.arstechnica.com/arstechnica/index",
    topics: ["technology", "science"],
    coverageMode: "excerpt",
    scheduleMinutes: 90,
    licenseNotes:
      "Ars Technica RSS; attribution + link-back; snippets only.",
    enabledByDefault: true,
  },
  {
    id: "techcrunch",
    kind: "rss",
    name: "TechCrunch RSS",
    publisher: "TechCrunch",
    url: "https://techcrunch.com/feed/",
    topics: ["technology", "business"],
    coverageMode: "excerpt",
    scheduleMinutes: 90,
    licenseNotes:
      "TechCrunch RSS feed fields; link out; no wholesale republication.",
    enabledByDefault: true,
  },
  {
    id: "nasa-releases",
    kind: "rss",
    name: "NASA News Releases RSS",
    publisher: "NASA",
    url: "https://www.nasa.gov/news-release/feed/",
    topics: ["science"],
    coverageMode: "excerpt",
    scheduleMinutes: 180,
    licenseNotes:
      "NASA public news-release RSS; US government work generally linkable; store feed fields only.",
    enabledByDefault: true,
  },
];

export function registryById(id: string): SourceRegistryEntry | undefined {
  return SOURCE_REGISTRY.find((s) => s.id === id);
}

/** Enabled live RSS entries only — never includes fixture corpus. */
export function enabledRssFeeds(): SourceRegistryEntry[] {
  return SOURCE_REGISTRY.filter(
    (f) => f.kind === "rss" && f.enabledByDefault && Boolean(f.url),
  );
}

/** Fixture registry rows — isolated from live ingest. */
export function fixtureRegistryEntries(): SourceRegistryEntry[] {
  return SOURCE_REGISTRY.filter((f) => f.kind === "fixture");
}
