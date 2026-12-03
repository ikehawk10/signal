import {
  PublisherRegistryEntrySchema,
  type AiProcessingPermission,
  type CoverageMode,
  type EditorialLean,
  type PublisherRegistryEntry,
  type RetentionPolicy,
  type RetrievalPermission,
} from "@signal/domain";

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
  | "politics"
  | "fixture";

export type RegistrySourceType =
  | "wire"
  | "newspaper"
  | "broadcast"
  | "magazine"
  | "trade"
  | "ngo"
  | "government"
  | "academic"
  | "dataset"
  | "other";

export interface SourceRegistryEntry {
  id: string;
  kind: "rss" | "fixture" | "api" | "gdelt";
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
  /** Phase 4 publisher registry fields — unknown stays unknown. */
  ownership?: string;
  language?: string;
  sourceType?: RegistrySourceType;
  retrievalPermission?: RetrievalPermission;
  aiProcessingPermission?: AiProcessingPermission;
  retentionPolicy?: RetentionPolicy;
  documentedOrientation?: EditorialLean;
  orientationEvidence?: string[];
  orientationAssessedAt?: string;
  /** ISO date when feed URL was last live-verified by an agent/founder. */
  feedVerifiedAt?: string;
}

function inferSourceType(
  categories: SourceCategory[],
  kind: SourceRegistryEntry["kind"],
): RegistrySourceType {
  if (kind === "fixture") return "other";
  if (categories.includes("primary") && categories.includes("economics")) {
    return "government";
  }
  if (categories.includes("primary")) return "government";
  if (categories.includes("science") || categories.includes("medicine")) {
    return "academic";
  }
  if (categories.includes("constructive")) return "ngo";
  if (categories.includes("economics")) return "newspaper";
  return "other";
}

function feed(
  partial: Omit<SourceRegistryEntry, "coverageLimitations"> & {
    coverageLimitations?: string;
  },
): SourceRegistryEntry {
  const enabled = partial.enabledByDefault;
  const defaultRetrieval: RetrievalPermission = partial.disabledReason
    ? "unknown"
    : enabled
      ? "rss_excerpt"
      : "unknown";
  return {
    coverageLimitations:
      partial.coverageLimitations ??
      "RSS headline/excerpt fields only; no paywall bypass; link out for full article.",
    // Permissions / orientation stay unknown unless explicitly documented.
    language: "en",
    sourceType: inferSourceType(partial.categories, partial.kind),
    retrievalPermission: defaultRetrieval,
    aiProcessingPermission: "unknown",
    retentionPolicy: "unknown",
    documentedOrientation: "unknown",
    orientationEvidence: [],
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
    ownership: "Thomson Reuters",
    url: "https://www.reutersagency.com/feed/?taxonomy=best-topics&post_type=best",
    topics: ["world", "business"],
    categories: ["global", "economics"],
    sourceType: "wire",
    coverageMode: "excerpt",
    scheduleMinutes: 60,
    licenseNotes:
      "RSS metadata for personal non-substitutive use; link out; do not republish full text. No paywall bypass.",
    enabledByDefault: false,
    retrievalPermission: "prohibited",
    feedVerifiedAt: "2026-12-03",
    disabledReason:
      "Re-verified broken 2026-12-03: reutersagency.com/feed 404; reuters.com/rssFeed/worldNews 401. Kept for provenance — do not fetch or invent stand-ins under the Reuters name.",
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
    enabledByDefault: false,
    disabledReason:
      "Sectional duplicate — BBC already enabled via world/regional feeds; kept as candidate.",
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
    enabledByDefault: false,
    disabledReason:
      "Sectional duplicate — NYT already enabled via World; kept as candidate.",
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
    enabledByDefault: false,
    disabledReason:
      "Sectional duplicate — BBC already enabled via world/regional feeds; kept as candidate.",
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
    enabledByDefault: false,
    disabledReason:
      "Sectional duplicate — Guardian World already enabled; kept as candidate.",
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
    enabledByDefault: false,
    disabledReason:
      "Sectional duplicate — NYT World already enabled; kept as candidate.",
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
    enabledByDefault: false,
    disabledReason:
      "Sectional duplicate — NPR News + Politics already enabled; kept as candidate.",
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
    enabledByDefault: false,
    disabledReason:
      "Sectional duplicate — ScienceDaily Health already enabled; kept as candidate.",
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
    enabledByDefault: false,
    disabledReason:
      "Vendor announcement feed — kept as primary-source candidate; not default discovery.",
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
    enabledByDefault: false,
    disabledReason:
      "Vendor announcement feed — kept as primary-source candidate; not default discovery.",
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
    enabledByDefault: false,
    disabledReason:
      "Sectional duplicate — BBC world/regional already enabled; science covered via Nature/Science/Quanta.",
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
    enabledByDefault: false,
    disabledReason:
      "Sectional duplicate — Guardian World already enabled; kept as candidate.",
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
    enabledByDefault: false,
    disabledReason:
      "Sectional duplicate — NYT World already enabled; science via Nature/Science/Quanta.",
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
    enabledByDefault: false,
    disabledReason:
      "Sectional duplicate — NYT World already enabled; health via WHO/ScienceDaily.",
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
    enabledByDefault: false,
    disabledReason:
      "Sectional duplicate — NPR News already enabled; kept as candidate.",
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
    enabledByDefault: false,
    disabledReason:
      "Sectional duplicate — culture covered via Smithsonian; kept as candidate.",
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

  // —— Phase 4 candidate expansion (verified 2026-12-03; no invented URLs) ——
  feed({
    id: "pbs-newshour",
    kind: "rss",
    name: "PBS NewsHour Headlines RSS",
    publisher: "PBS NewsHour",
    ownership: "PBS / WETA",
    url: "https://www.pbs.org/newshour/feeds/rss/headlines",
    topics: ["world", "politics"],
    categories: ["us", "global", "politics"],
    sourceType: "broadcast",
    coverageMode: "excerpt",
    scheduleMinutes: 60,
    licenseNotes: "PBS NewsHour RSS; attribution + link-out; feed fields only.",
    enabledByDefault: true,
    feedVerifiedAt: "2026-12-03",
  }),
  feed({
    id: "dw-english",
    kind: "rss",
    name: "Deutsche Welle English RSS",
    publisher: "Deutsche Welle",
    ownership: "Federal Republic of Germany",
    url: "https://rss.dw.com/xml/rss-en-all",
    topics: ["world"],
    categories: ["global", "regional"],
    region: "Europe",
    sourceType: "broadcast",
    coverageMode: "excerpt",
    scheduleMinutes: 60,
    licenseNotes: "DW English RSS; attribution + link-out; feed fields only.",
    enabledByDefault: true,
    feedVerifiedAt: "2026-12-03",
  }),
  feed({
    id: "france24-en",
    kind: "rss",
    name: "France 24 English RSS",
    publisher: "France 24",
    url: "https://www.france24.com/en/rss",
    topics: ["world"],
    categories: ["global", "regional"],
    region: "Europe",
    sourceType: "broadcast",
    coverageMode: "excerpt",
    scheduleMinutes: 60,
    licenseNotes: "France 24 English RSS; attribution; snippets + links only.",
    enabledByDefault: true,
    feedVerifiedAt: "2026-12-03",
  }),
  feed({
    id: "nikkei-asia",
    kind: "rss",
    name: "Nikkei Asia RSS",
    publisher: "Nikkei Asia",
    ownership: "Nikkei Inc.",
    url: "https://asia.nikkei.com/rss/feed/nar",
    topics: ["world", "business"],
    categories: ["global", "economics", "regional"],
    region: "Asia",
    sourceType: "newspaper",
    coverageMode: "excerpt",
    scheduleMinutes: 90,
    licenseNotes:
      "Nikkei Asia RSS headlines; subscriber full text off-limits; no paywall bypass.",
    coverageLimitations:
      "RDF feed often headline-only; paywalled body never fetched.",
    enabledByDefault: true,
    feedVerifiedAt: "2026-12-03",
  }),
  feed({
    id: "politico",
    kind: "rss",
    name: "Politico Politics RSS",
    publisher: "Politico",
    url: "https://rss.politico.com/politics-news.xml",
    topics: ["politics"],
    categories: ["us", "politics"],
    sourceType: "newspaper",
    coverageMode: "excerpt",
    scheduleMinutes: 60,
    licenseNotes: "Politico RSS; attribution + link-out; feed fields only.",
    enabledByDefault: true,
    feedVerifiedAt: "2026-12-03",
  }),
  feed({
    id: "axios",
    kind: "rss",
    name: "Axios Feed RSS",
    publisher: "Axios",
    url: "https://api.axios.com/feed/",
    topics: ["politics", "business", "technology"],
    categories: ["us", "politics", "economics"],
    sourceType: "newspaper",
    coverageMode: "excerpt",
    scheduleMinutes: 60,
    licenseNotes: "Axios RSS; attribution + link-out; feed fields only.",
    enabledByDefault: true,
    feedVerifiedAt: "2026-12-03",
  }),
  feed({
    id: "propublica",
    kind: "rss",
    name: "ProPublica Main RSS",
    publisher: "ProPublica",
    ownership: "ProPublica Inc. (nonprofit)",
    url: "https://www.propublica.org/feeds/propublica/main",
    topics: ["politics", "world"],
    categories: ["us", "politics"],
    sourceType: "ngo",
    coverageMode: "excerpt",
    scheduleMinutes: 120,
    licenseNotes:
      "ProPublica RSS; nonprofit investigative reporting; attribution + link-out.",
    enabledByDefault: true,
    feedVerifiedAt: "2026-12-03",
  }),
  feed({
    id: "npr-politics",
    kind: "rss",
    name: "NPR Politics RSS",
    publisher: "NPR",
    url: "https://feeds.npr.org/1014/rss.xml",
    topics: ["politics"],
    categories: ["us", "politics"],
    sourceType: "broadcast",
    coverageMode: "excerpt",
    scheduleMinutes: 60,
    licenseNotes: "NPR Politics RSS; attribution + link-back; snippets only.",
    enabledByDefault: true,
    feedVerifiedAt: "2026-12-03",
  }),
  feed({
    id: "cnbc-world",
    kind: "rss",
    name: "CNBC World RSS",
    publisher: "CNBC",
    ownership: "NBCUniversal / Comcast",
    url: "https://www.cnbc.com/id/100727362/device/rss/rss.html",
    topics: ["business", "world"],
    categories: ["economics", "global"],
    sourceType: "broadcast",
    coverageMode: "excerpt",
    scheduleMinutes: 60,
    licenseNotes: "CNBC World RSS; feed fields only; no paywall bypass.",
    enabledByDefault: true,
    feedVerifiedAt: "2026-12-03",
  }),
  feed({
    id: "ft-home",
    kind: "rss",
    name: "Financial Times Home RSS",
    publisher: "Financial Times",
    ownership: "Nikkei Inc.",
    url: "https://www.ft.com/rss/home",
    topics: ["business", "world"],
    categories: ["economics", "global"],
    sourceType: "newspaper",
    coverageMode: "excerpt",
    scheduleMinutes: 60,
    licenseNotes:
      "FT RSS headlines/snippets; subscriber content never scraped; no paywall bypass.",
    coverageLimitations: "Paywalled publisher — RSS fields only.",
    enabledByDefault: true,
    feedVerifiedAt: "2026-12-03",
  }),
  feed({
    id: "economist-finance",
    kind: "rss",
    name: "Economist Finance & Economics RSS",
    publisher: "The Economist",
    url: "https://www.economist.com/finance-and-economics/rss.xml",
    topics: ["business"],
    categories: ["economics"],
    sourceType: "magazine",
    coverageMode: "excerpt",
    scheduleMinutes: 120,
    licenseNotes:
      "Economist RSS; subscriber full text off-limits; no paywall bypass.",
    coverageLimitations: "Paywalled publisher — RSS fields only.",
    enabledByDefault: true,
    feedVerifiedAt: "2026-12-03",
  }),
  feed({
    id: "wired",
    kind: "rss",
    name: "Wired RSS",
    publisher: "Wired",
    ownership: "Condé Nast",
    url: "https://www.wired.com/feed/rss",
    topics: ["technology"],
    categories: ["technology", "ai"],
    sourceType: "magazine",
    coverageMode: "excerpt",
    scheduleMinutes: 90,
    licenseNotes: "Wired RSS; attribution + link-out; feed fields only.",
    enabledByDefault: true,
    feedVerifiedAt: "2026-12-03",
  }),
  feed({
    id: "mit-technology-review",
    kind: "rss",
    name: "MIT Technology Review RSS",
    publisher: "MIT Technology Review",
    ownership: "MIT",
    url: "https://www.technologyreview.com/feed/",
    topics: ["technology", "science"],
    categories: ["technology", "ai", "science"],
    sourceType: "magazine",
    coverageMode: "excerpt",
    scheduleMinutes: 120,
    licenseNotes:
      "MIT Technology Review RSS; attribution + link-out; feed fields only.",
    enabledByDefault: true,
    feedVerifiedAt: "2026-12-03",
  }),
  feed({
    id: "the-decoder",
    kind: "rss",
    name: "The Decoder RSS",
    publisher: "The Decoder",
    url: "https://the-decoder.com/feed/",
    topics: ["technology"],
    categories: ["ai", "technology"],
    sourceType: "trade",
    coverageMode: "excerpt",
    scheduleMinutes: 120,
    licenseNotes: "The Decoder RSS; AI industry coverage; link-out; snippets.",
    enabledByDefault: true,
    feedVerifiedAt: "2026-12-03",
  }),
  feed({
    id: "ieee-spectrum",
    kind: "rss",
    name: "IEEE Spectrum RSS",
    publisher: "IEEE Spectrum",
    ownership: "IEEE",
    url: "https://spectrum.ieee.org/feeds/feed.rss",
    topics: ["technology", "science"],
    categories: ["technology", "science"],
    sourceType: "magazine",
    coverageMode: "excerpt",
    scheduleMinutes: 180,
    licenseNotes: "IEEE Spectrum RSS; attribution + link-out; feed fields only.",
    enabledByDefault: true,
    feedVerifiedAt: "2026-12-03",
  }),
  feed({
    id: "nature-current",
    kind: "rss",
    name: "Nature Current RSS",
    publisher: "Nature",
    ownership: "Springer Nature",
    url: "https://www.nature.com/nature.rss",
    topics: ["science"],
    categories: ["science"],
    sourceType: "academic",
    coverageMode: "excerpt",
    scheduleMinutes: 180,
    licenseNotes:
      "Nature RDF/RSS; academic publisher — feed fields only; no paywall bypass.",
    enabledByDefault: true,
    feedVerifiedAt: "2026-12-03",
  }),
  feed({
    id: "science-news",
    kind: "rss",
    name: "Science Magazine News RSS",
    publisher: "Science",
    ownership: "AAAS",
    url: "https://www.science.org/rss/news_current.xml",
    topics: ["science"],
    categories: ["science"],
    sourceType: "academic",
    coverageMode: "excerpt",
    scheduleMinutes: 180,
    licenseNotes:
      "Science/AAAS RDF news feed; feed fields only; no paywall bypass.",
    enabledByDefault: true,
    feedVerifiedAt: "2026-12-03",
  }),
  feed({
    id: "quanta-magazine",
    kind: "rss",
    name: "Quanta Magazine RSS",
    publisher: "Quanta Magazine",
    ownership: "Simons Foundation",
    url: "https://api.quantamagazine.org/feed",
    topics: ["science"],
    categories: ["science"],
    sourceType: "magazine",
    coverageMode: "excerpt",
    scheduleMinutes: 180,
    licenseNotes: "Quanta Magazine RSS; attribution + link-out; snippets.",
    enabledByDefault: true,
    feedVerifiedAt: "2026-12-03",
  }),
  feed({
    id: "smithsonian-science",
    kind: "rss",
    name: "Smithsonian Science & Nature RSS",
    publisher: "Smithsonian Magazine",
    ownership: "Smithsonian Institution",
    url: "https://www.smithsonianmag.com/rss/science-nature/",
    topics: ["science", "culture"],
    categories: ["science", "culture"],
    sourceType: "magazine",
    coverageMode: "excerpt",
    scheduleMinutes: 180,
    licenseNotes:
      "Smithsonian Magazine section RSS (verified); attribution + link-out.",
    enabledByDefault: true,
    feedVerifiedAt: "2026-12-03",
  }),
  feed({
    id: "reasons-to-be-cheerful",
    kind: "rss",
    name: "Reasons to be Cheerful RSS",
    publisher: "Reasons to be Cheerful",
    url: "https://reasonstobecheerful.world/feed/",
    topics: ["world", "culture"],
    categories: ["constructive"],
    sourceType: "ngo",
    coverageMode: "excerpt",
    scheduleMinutes: 180,
    licenseNotes:
      "Reasons to be Cheerful RSS; constructive journalism; attribution + link-out.",
    coverageLimitations:
      "Constructive editorial lens — useful for Discovery, not hard-news corroboration.",
    enabledByDefault: true,
    feedVerifiedAt: "2026-12-03",
  }),
  feed({
    id: "our-world-in-data",
    kind: "rss",
    name: "Our World in Data Atom",
    publisher: "Our World in Data",
    ownership: "Global Change Data Lab",
    url: "https://ourworldindata.org/atom.xml",
    topics: ["science", "world", "health"],
    categories: ["science", "constructive", "primary"],
    sourceType: "dataset",
    coverageMode: "excerpt",
    scheduleMinutes: 360,
    licenseNotes:
      "OWID Atom feed; chart/essay metadata; dataset licensing varies by chart — link out.",
    coverageLimitations:
      "Structured/dataset publisher — treat as primary data context, not wire news.",
    enabledByDefault: true,
    feedVerifiedAt: "2026-12-03",
  }),

  // —— Candidates retained but not enabled (unverified / gated / no official feed) ——
  feed({
    id: "ap-news",
    kind: "rss",
    name: "Associated Press (candidate)",
    publisher: "Associated Press",
    ownership: "AP cooperative",
    topics: ["world", "politics", "business"],
    categories: ["global", "us", "politics"],
    sourceType: "wire",
    coverageMode: "excerpt",
    scheduleMinutes: 60,
    licenseNotes:
      "AP has no verified free public RSS usable by Signal; do not invent a stand-in URL.",
    enabledByDefault: false,
    retrievalPermission: "unknown",
    feedVerifiedAt: "2026-12-03",
    disabledReason:
      "Candidate only — no verified official public RSS (third-party mirrors rejected). Enable only after founder-approved official feed.",
  }),
  feed({
    id: "lawfare",
    kind: "rss",
    name: "Lawfare (candidate)",
    publisher: "Lawfare",
    url: "https://www.lawfaremedia.org/feed",
    topics: ["politics", "security"],
    categories: ["politics", "us"],
    sourceType: "other",
    coverageMode: "excerpt",
    scheduleMinutes: 180,
    licenseNotes: "Lawfare candidate — feed URL present but bot-gated from agent VM.",
    enabledByDefault: false,
    retrievalPermission: "unknown",
    feedVerifiedAt: "2026-12-03",
    disabledReason:
      "Candidate feed returned HTTP 403 from agent verification (2026-12-03). Not inventing alternate URLs; re-check from founder network before enabling.",
  }),
  feed({
    id: "positive-news",
    kind: "rss",
    name: "Positive News (candidate)",
    publisher: "Positive News",
    url: "https://www.positive.news/feed/",
    topics: ["world", "culture"],
    categories: ["constructive"],
    sourceType: "magazine",
    coverageMode: "excerpt",
    scheduleMinutes: 180,
    licenseNotes: "Positive News candidate — constructive journalism.",
    enabledByDefault: false,
    retrievalPermission: "unknown",
    feedVerifiedAt: "2026-12-03",
    disabledReason:
      "Candidate feed returned HTTP 403 from agent verification (2026-12-03). Re-check before enabling; no alternate URL invented.",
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

/** Map a registry row into the Agent 5 PublisherRegistryEntry contract. */
export function toPublisherRegistryEntry(
  entry: SourceRegistryEntry,
): PublisherRegistryEntry {
  const accessMethod =
    entry.kind === "gdelt"
      ? "gdelt"
      : entry.kind === "api"
        ? "news_api"
        : entry.kind === "fixture"
          ? "fixture"
          : "rss";
  return PublisherRegistryEntrySchema.parse({
    sourceId: entry.id,
    publisher: entry.publisher,
    ownership: entry.ownership,
    geographicFocus: entry.region ? [entry.region] : [],
    language: entry.language ?? "en",
    categories: entry.categories,
    sourceType: entry.sourceType ?? "other",
    accessMethod,
    retrievalPermission: entry.retrievalPermission ?? "unknown",
    aiProcessingPermission: entry.aiProcessingPermission ?? "unknown",
    retentionPolicy: entry.retentionPolicy ?? "unknown",
    documentedOrientation: entry.documentedOrientation ?? "unknown",
    orientationEvidence: entry.orientationEvidence ?? [],
    orientationAssessedAt: entry.orientationAssessedAt,
    enabled: entry.enabledByDefault,
    disabledReason: entry.disabledReason,
    feedUrl: entry.url,
    licenseNotes: entry.licenseNotes,
  });
}

export function listPublisherRegistry(): PublisherRegistryEntry[] {
  return SOURCE_REGISTRY.map(toPublisherRegistryEntry);
}

/** Candidate count helper for diagnostics / tests (includes disabled). */
export function registryCandidateStats(): {
  total: number;
  enabledRss: number;
  disabled: number;
  withVerifiedFeedUrl: number;
} {
  const rssish = SOURCE_REGISTRY.filter((e) => e.kind !== "fixture");
  return {
    total: rssish.length,
    enabledRss: enabledRssFeeds().length,
    disabled: rssish.filter((e) => !e.enabledByDefault).length,
    withVerifiedFeedUrl: rssish.filter((e) => Boolean(e.url)).length,
  };
}
