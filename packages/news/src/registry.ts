import type { CoverageMode } from "@signal/domain";

/** High-level editorial source categories for diversity + diagnostics. */
export type SourceCategory =
  | "global"
  | "us"
  | "economics"
  | "ai"
  | "technology"
  | "science"
  | "medicine"
  | "culture"
  | "constructive"
  | "regional"
  | "primary"
  | "fixture";

export interface SourceRegistryEntry {
  id: string;
  kind: "rss" | "fixture" | "api";
  name: string;
  /** Short publisher label used for lean lookup + diversity — never invent under another brand. */
  publisher: string;
  url?: string;
  topics: string[];
  categories: SourceCategory[];
  region?: string;
  coverageMode: CoverageMode;
  scheduleMinutes: number;
  licenseNotes: string;
  /** Human-readable coverage limitations for downstream honesty. */
  coverageLimitations: string;
  enabledByDefault: boolean;
  /** When disabled, explain why (broken feed, gated, intentional pause). */
  disabledReason?: string;
  /** Optional integrator notes (DevPanel / ops — not consumer UI). */
  operationalNotes?: string;
}

function feed(
  partial: Omit<SourceRegistryEntry, "coverageLimitations"> & {
    coverageLimitations?: string;
  },
): SourceRegistryEntry {
  return {
    coverageLimitations:
      partial.coverageLimitations ??
      "RSS headline/excerpt fields only; no paywall bypass; link out for full article.",
    ...partial,
  };
}

/**
 * Curated maintainable source registry across topics, regions, and primary sources.
 * Full-text republication is never enabled — RSS fields are excerpt/headline only.
 *
 * Reuters consumer/agency RSS is gated/404 — see disabled `reuters-world`.
 */
export const SOURCE_REGISTRY: SourceRegistryEntry[] = [
  feed({
    id: "fixture-corpus",
    kind: "fixture",
    name: "Phase 2 fixture corpus",
    publisher: "Fixture Corpus",
    topics: ["world", "business", "technology", "climate", "health", "security"],
    categories: ["fixture"],
    coverageMode: "excerpt",
    scheduleMinutes: 0,
    licenseNotes:
      "Synthetic fixture headlines/snippets for demo only. Not real news. Clearly labeled in UI.",
    coverageLimitations: "Synthetic fixtures — isolated from live ingest.",
    enabledByDefault: true,
  }),
  feed({
    id: "reuters-world",
    kind: "rss",
    name: "Reuters World RSS",
    publisher: "Reuters",
    url: "https://www.reutersagency.com/feed/?taxonomy=best-topics&post_type=best",
    topics: ["world", "business"],
    categories: ["global", "economics"],
    coverageMode: "excerpt",
    scheduleMinutes: 60,
    licenseNotes:
      "RSS metadata for personal non-substitutive use; link out; do not republish full text. No paywall bypass.",
    enabledByDefault: false,
    disabledReason:
      "Verified broken 2026-12-02: agency URL 404 after redirect; reuters.com consumer RSS 401/bot-gated. Kept for provenance — do not fetch or invent stand-ins under the Reuters name.",
  }),

  // —— Global affairs ——
  feed({
    id: "bbc-world",
    kind: "rss",
    name: "BBC World RSS",
    publisher: "BBC",
    url: "https://feeds.bbci.co.uk/news/world/rss.xml",
    topics: ["world", "security"],
    categories: ["global"],
    coverageMode: "excerpt",
    scheduleMinutes: 45,
    licenseNotes:
      "BBC RSS for personal use with linking; do not scrape paywalled/full body beyond feed fields.",
    enabledByDefault: true,
  }),
  feed({
    id: "guardian-world",
    kind: "rss",
    name: "The Guardian World RSS",
    publisher: "The Guardian",
    url: "https://www.theguardian.com/world/rss",
    topics: ["world", "climate"],
    categories: ["global"],
    coverageMode: "excerpt",
    scheduleMinutes: 60,
    licenseNotes:
      "Guardian Open Platform / RSS: use feed fields with attribution; no wholesale republication.",
    enabledByDefault: true,
  }),
  feed({
    id: "nyt-world",
    kind: "rss",
    name: "NYTimes World RSS",
    publisher: "New York Times",
    url: "https://rss.nytimes.com/services/xml/rss/nyt/World.xml",
    topics: ["world", "politics"],
    categories: ["global"],
    coverageMode: "excerpt",
    scheduleMinutes: 60,
    licenseNotes:
      "NYT RSS headlines/snippets for personal use with link-out; no full-text republication or paywall bypass.",
    enabledByDefault: true,
  }),
  feed({
    id: "aljazeera-english",
    kind: "rss",
    name: "Al Jazeera English RSS",
    publisher: "Al Jazeera",
    url: "https://www.aljazeera.com/xml/rss/all.xml",
    topics: ["world", "security"],
    categories: ["global"],
    coverageMode: "excerpt",
    scheduleMinutes: 60,
    licenseNotes:
      "Al Jazeera English RSS; attribution + link-out; snippets only.",
    enabledByDefault: true,
  }),
  feed({
    id: "sky-world",
    kind: "rss",
    name: "Sky News World RSS",
    publisher: "Sky News",
    url: "https://feeds.skynews.com/feeds/rss/world.xml",
    topics: ["world", "security"],
    categories: ["global"],
    coverageMode: "excerpt",
    scheduleMinutes: 60,
    licenseNotes: "Sky News RSS; personal use with linking; feed fields only.",
    enabledByDefault: true,
  }),

  // —— United States ——
  feed({
    id: "npr-news",
    kind: "rss",
    name: "NPR News RSS",
    publisher: "NPR",
    url: "https://feeds.npr.org/1001/rss.xml",
    topics: ["world", "politics", "health"],
    categories: ["us", "global"],
    coverageMode: "excerpt",
    scheduleMinutes: 60,
    licenseNotes:
      "NPR RSS terms: attribution + link-back; snippets only; no full-text hosting.",
    enabledByDefault: true,
  }),
  feed({
    id: "guardian-us",
    kind: "rss",
    name: "The Guardian US RSS",
    publisher: "The Guardian",
    url: "https://www.theguardian.com/us-news/rss",
    topics: ["politics", "world"],
    categories: ["us"],
    region: "US",
    coverageMode: "excerpt",
    scheduleMinutes: 60,
    licenseNotes:
      "Guardian US RSS; attribution; snippets + links only.",
    enabledByDefault: true,
  }),
  feed({
    id: "wapo-world",
    kind: "rss",
    name: "Washington Post World RSS",
    publisher: "Washington Post",
    url: "https://feeds.washingtonpost.com/rss/world",
    topics: ["world", "politics"],
    categories: ["us", "global"],
    coverageMode: "excerpt",
    scheduleMinutes: 60,
    licenseNotes:
      "Washington Post RSS snippets with attribution; no wholesale republication.",
    enabledByDefault: true,
  }),
  feed({
    id: "fox-world",
    kind: "rss",
    name: "Fox News World RSS",
    publisher: "Fox News",
    url: "https://moxie.foxnews.com/google-publisher/world.xml",
    topics: ["world", "politics"],
    categories: ["us", "global"],
    coverageMode: "excerpt",
    scheduleMinutes: 60,
    licenseNotes:
      "Fox News RSS fields for personal reading with link-out; no full-body scrape.",
    enabledByDefault: true,
  }),

  // —— Economics / business ——
  feed({
    id: "bbc-business",
    kind: "rss",
    name: "BBC Business RSS",
    publisher: "BBC",
    url: "https://feeds.bbci.co.uk/news/business/rss.xml",
    topics: ["business"],
    categories: ["economics"],
    coverageMode: "excerpt",
    scheduleMinutes: 60,
    licenseNotes: "BBC Business RSS; link out; feed fields only.",
    enabledByDefault: true,
  }),
  feed({
    id: "nyt-business",
    kind: "rss",
    name: "NYTimes Business RSS",
    publisher: "New York Times",
    url: "https://rss.nytimes.com/services/xml/rss/nyt/Business.xml",
    topics: ["business"],
    categories: ["economics"],
    coverageMode: "excerpt",
    scheduleMinutes: 60,
    licenseNotes: "NYT Business RSS; snippets + link-out only.",
    enabledByDefault: true,
  }),
  feed({
    id: "wsj-world",
    kind: "rss",
    name: "WSJ World News RSS",
    publisher: "Wall Street Journal",
    url: "https://feeds.a.dj.com/rss/RSSWorldNews.xml",
    topics: ["world", "business"],
    categories: ["economics", "global"],
    coverageMode: "excerpt",
    scheduleMinutes: 60,
    licenseNotes:
      "WSJ RSS feed fields only; link out; do not scrape subscriber full text.",
    enabledByDefault: true,
  }),
  feed({
    id: "bloomberg-markets",
    kind: "rss",
    name: "Bloomberg Markets RSS",
    publisher: "Bloomberg",
    url: "https://feeds.bloomberg.com/markets/news.rss",
    topics: ["business"],
    categories: ["economics"],
    coverageMode: "excerpt",
    scheduleMinutes: 60,
    licenseNotes:
      "Bloomberg RSS headlines/snippets; link out; no paywall bypass.",
    enabledByDefault: true,
  }),
  feed({
    id: "federal-reserve-press",
    kind: "rss",
    name: "Federal Reserve Press RSS",
    publisher: "Federal Reserve",
    url: "https://www.federalreserve.gov/feeds/press_all.xml",
    topics: ["business"],
    categories: ["economics", "primary"],
    region: "US",
    coverageMode: "excerpt",
    scheduleMinutes: 180,
    licenseNotes:
      "US government press RSS; public domain / official notices; store feed fields.",
    coverageLimitations: "Official press notices — not market commentary.",
    enabledByDefault: true,
  }),

  // —— AI / technology ——
  feed({
    id: "bbc-technology",
    kind: "rss",
    name: "BBC Technology RSS",
    publisher: "BBC",
    url: "https://feeds.bbci.co.uk/news/technology/rss.xml",
    topics: ["technology"],
    categories: ["technology", "ai"],
    coverageMode: "excerpt",
    scheduleMinutes: 90,
    licenseNotes: "BBC Technology RSS; link out; feed fields only.",
    enabledByDefault: true,
  }),
  feed({
    id: "guardian-tech",
    kind: "rss",
    name: "The Guardian Technology RSS",
    publisher: "The Guardian",
    url: "https://www.theguardian.com/technology/rss",
    topics: ["technology", "business"],
    categories: ["technology", "ai"],
    coverageMode: "excerpt",
    scheduleMinutes: 90,
    licenseNotes: "Guardian RSS technology section; snippets + links only.",
    enabledByDefault: true,
  }),
  feed({
    id: "nyt-technology",
    kind: "rss",
    name: "NYTimes Technology RSS",
    publisher: "New York Times",
    url: "https://rss.nytimes.com/services/xml/rss/nyt/Technology.xml",
    topics: ["technology"],
    categories: ["technology", "ai"],
    coverageMode: "excerpt",
    scheduleMinutes: 90,
    licenseNotes: "NYT Technology RSS; snippets + link-out only.",
    enabledByDefault: true,
  }),
  feed({
    id: "ars-technica",
    kind: "rss",
    name: "Ars Technica RSS",
    publisher: "Ars Technica",
    url: "https://feeds.arstechnica.com/arstechnica/index",
    topics: ["technology", "science"],
    categories: ["technology"],
    coverageMode: "excerpt",
    scheduleMinutes: 90,
    licenseNotes: "Ars Technica RSS; attribution + link-back; snippets only.",
    enabledByDefault: true,
  }),
  feed({
    id: "techcrunch",
    kind: "rss",
    name: "TechCrunch RSS",
    publisher: "TechCrunch",
    url: "https://techcrunch.com/feed/",
    topics: ["technology", "business"],
    categories: ["technology", "ai"],
    coverageMode: "excerpt",
    scheduleMinutes: 90,
    licenseNotes:
      "TechCrunch RSS feed fields; link out; no wholesale republication.",
    enabledByDefault: true,
  }),
  feed({
    id: "npr-technology",
    kind: "rss",
    name: "NPR Technology RSS",
    publisher: "NPR",
    url: "https://feeds.npr.org/1019/rss.xml",
    topics: ["technology"],
    categories: ["technology", "us"],
    coverageMode: "excerpt",
    scheduleMinutes: 120,
    licenseNotes: "NPR Technology RSS; attribution + link-back; snippets only.",
    enabledByDefault: true,
  }),
  feed({
    id: "sciencedaily-ai",
    kind: "rss",
    name: "ScienceDaily AI RSS",
    publisher: "ScienceDaily",
    url: "https://www.sciencedaily.com/rss/computers_math/artificial_intelligence.xml",
    topics: ["technology", "science"],
    categories: ["ai", "science"],
    coverageMode: "excerpt",
    scheduleMinutes: 180,
    licenseNotes: "ScienceDaily research summaries RSS; attribution; snippets.",
    enabledByDefault: true,
  }),
  feed({
    id: "mit-ai-news",
    kind: "rss",
    name: "MIT News AI RSS",
    publisher: "MIT News",
    url: "https://news.mit.edu/rss/topic/artificial-intelligence2",
    topics: ["technology", "science"],
    categories: ["ai", "primary", "science"],
    coverageMode: "excerpt",
    scheduleMinutes: 180,
    licenseNotes: "MIT News institutional RSS; attribution + link-out.",
    enabledByDefault: true,
  }),
  feed({
    id: "openai-blog",
    kind: "rss",
    name: "OpenAI Blog RSS",
    publisher: "OpenAI",
    url: "https://openai.com/blog/rss.xml",
    topics: ["technology"],
    categories: ["ai", "primary"],
    coverageMode: "excerpt",
    scheduleMinutes: 360,
    licenseNotes: "Company blog RSS — primary announcements; not independent journalism.",
    coverageLimitations:
      "Vendor primary source — treat as announcement, not independent corroboration.",
    enabledByDefault: true,
  }),
  feed({
    id: "google-blog",
    kind: "rss",
    name: "Google Blog RSS",
    publisher: "Google",
    url: "https://blog.google/rss/",
    topics: ["technology"],
    categories: ["technology", "ai", "primary"],
    coverageMode: "excerpt",
    scheduleMinutes: 360,
    licenseNotes: "Company blog RSS — primary announcements; link out.",
    coverageLimitations:
      "Vendor primary source — treat as announcement, not independent corroboration.",
    enabledByDefault: true,
  }),

  // —— Science / medicine ——
  feed({
    id: "bbc-science",
    kind: "rss",
    name: "BBC Science & Environment RSS",
    publisher: "BBC",
    url: "https://feeds.bbci.co.uk/news/science_and_environment/rss.xml",
    topics: ["science", "climate"],
    categories: ["science"],
    coverageMode: "excerpt",
    scheduleMinutes: 120,
    licenseNotes: "BBC RSS; link out; no full-body scrape.",
    enabledByDefault: true,
  }),
  feed({
    id: "guardian-science",
    kind: "rss",
    name: "The Guardian Science RSS",
    publisher: "The Guardian",
    url: "https://www.theguardian.com/science/rss",
    topics: ["science"],
    categories: ["science"],
    coverageMode: "excerpt",
    scheduleMinutes: 120,
    licenseNotes: "Guardian Science RSS; snippets + links only.",
    enabledByDefault: true,
  }),
  feed({
    id: "nyt-science",
    kind: "rss",
    name: "NYTimes Science RSS",
    publisher: "New York Times",
    url: "https://rss.nytimes.com/services/xml/rss/nyt/Science.xml",
    topics: ["science"],
    categories: ["science"],
    coverageMode: "excerpt",
    scheduleMinutes: 120,
    licenseNotes: "NYT Science RSS; snippets + link-out only.",
    enabledByDefault: true,
  }),
  feed({
    id: "nyt-health",
    kind: "rss",
    name: "NYTimes Health RSS",
    publisher: "New York Times",
    url: "https://rss.nytimes.com/services/xml/rss/nyt/Health.xml",
    topics: ["health"],
    categories: ["medicine"],
    coverageMode: "excerpt",
    scheduleMinutes: 120,
    licenseNotes: "NYT Health RSS; snippets + link-out only.",
    enabledByDefault: true,
  }),
  feed({
    id: "npr-science",
    kind: "rss",
    name: "NPR Science RSS",
    publisher: "NPR",
    url: "https://feeds.npr.org/1007/rss.xml",
    topics: ["science"],
    categories: ["science", "us"],
    coverageMode: "excerpt",
    scheduleMinutes: 120,
    licenseNotes: "NPR Science RSS; attribution + link-back.",
    enabledByDefault: true,
  }),
  feed({
    id: "sciencedaily-health",
    kind: "rss",
    name: "ScienceDaily Health RSS",
    publisher: "ScienceDaily",
    url: "https://www.sciencedaily.com/rss/top/health.xml",
    topics: ["health", "science"],
    categories: ["medicine", "science"],
    coverageMode: "excerpt",
    scheduleMinutes: 180,
    licenseNotes: "ScienceDaily health summaries; attribution; snippets.",
    enabledByDefault: true,
  }),
  feed({
    id: "who-news",
    kind: "rss",
    name: "WHO News RSS",
    publisher: "WHO",
    url: "https://www.who.int/rss-feeds/news-english.xml",
    topics: ["health"],
    categories: ["medicine", "primary", "global"],
    coverageMode: "excerpt",
    scheduleMinutes: 180,
    licenseNotes: "WHO public news RSS; official notices; attribution.",
    coverageLimitations: "Intergovernmental primary source — not independent press.",
    enabledByDefault: true,
  }),
  feed({
    id: "nasa-releases",
    kind: "rss",
    name: "NASA News Releases RSS",
    publisher: "NASA",
    url: "https://www.nasa.gov/news-release/feed/",
    topics: ["science"],
    categories: ["science", "primary"],
    region: "US",
    coverageMode: "excerpt",
    scheduleMinutes: 180,
    licenseNotes:
      "NASA public news-release RSS; US government work generally linkable; store feed fields only.",
    enabledByDefault: true,
  }),

  // —— Culture ——
  feed({
    id: "nyt-arts",
    kind: "rss",
    name: "NYTimes Arts RSS",
    publisher: "New York Times",
    url: "https://rss.nytimes.com/services/xml/rss/nyt/Arts.xml",
    topics: ["culture"],
    categories: ["culture"],
    coverageMode: "excerpt",
    scheduleMinutes: 180,
    licenseNotes: "NYT Arts RSS; snippets + link-out only.",
    enabledByDefault: true,
  }),

  // —— Constructive developments ——
  feed({
    id: "good-news-network",
    kind: "rss",
    name: "Good News Network RSS",
    publisher: "Good News Network",
    url: "https://www.goodnewsnetwork.org/category/news/feed/",
    topics: ["world", "culture"],
    categories: ["constructive"],
    coverageMode: "excerpt",
    scheduleMinutes: 180,
    licenseNotes: "Good News Network RSS; attribution + link-out; snippets.",
    coverageLimitations:
      "Constructive/uplift editorial lens — useful for Discovery, not a substitute for hard-news corroboration.",
    enabledByDefault: true,
  }),

  // —— Regional ——
  feed({
    id: "bbc-africa",
    kind: "rss",
    name: "BBC Africa RSS",
    publisher: "BBC",
    url: "https://feeds.bbci.co.uk/news/world/africa/rss.xml",
    topics: ["world"],
    categories: ["regional", "global"],
    region: "Africa",
    coverageMode: "excerpt",
    scheduleMinutes: 120,
    licenseNotes: "BBC Africa RSS; link out; feed fields only.",
    enabledByDefault: true,
  }),
  feed({
    id: "bbc-asia",
    kind: "rss",
    name: "BBC Asia RSS",
    publisher: "BBC",
    url: "https://feeds.bbci.co.uk/news/world/asia/rss.xml",
    topics: ["world"],
    categories: ["regional", "global"],
    region: "Asia",
    coverageMode: "excerpt",
    scheduleMinutes: 120,
    licenseNotes: "BBC Asia RSS; link out; feed fields only.",
    enabledByDefault: true,
  }),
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

export function listRegistry(): SourceRegistryEntry[] {
  return [...SOURCE_REGISTRY];
}
