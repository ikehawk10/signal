/**
 * Phase 4 Agent 4 — primary-source connector framework (§17).
 * Few solid, free/public integrations over many incomplete stubs.
 * Primary docs evidence what authors published/stated — not automatic truth.
 *
 * Live fetches use only free public endpoints (no API keys). CI uses fixtures.
 * Paid discovery APIs are refused even if allowPaid is set here.
 */

import { z } from "zod";
import type {
  DiscoveryAdapter,
  DiscoveryAdapterHealth,
  DiscoveryCandidate,
} from "./phase4/discovery.js";
import { DiscoveryCandidateSchema } from "./phase4/discovery.js";
import type { EvidenceDocument } from "./phase4/evidence-packet.js";
import { EvidenceDocumentSchema } from "./phase4/evidence-packet.js";

export const PrimaryDomainSchema = z.enum([
  "economics",
  "business",
  "politics_policy",
  "technology_ai",
  "international",
  "science",
]);
export type PrimaryDomain = z.infer<typeof PrimaryDomainSchema>;

export const PrimaryConnectorIdSchema = z.enum([
  "federal_reserve",
  "sec_edgar",
  "arxiv",
  "congress_gov",
]);
export type PrimaryConnectorId = z.infer<typeof PrimaryConnectorIdSchema>;

export const PrimaryConnectorMetaSchema = z.object({
  id: PrimaryConnectorIdSchema,
  displayName: z.string(),
  domain: PrimaryDomainSchema,
  /** Free public endpoint — no API key. */
  endpoint: z.string().url(),
  publisher: z.string(),
  licenseNotes: z.string(),
  /** How Signal may use retrieved text. */
  retrievalPermission: z
    .enum([
      "headline_only",
      "rss_excerpt",
      "extended_excerpt",
      "permitted_full_article",
    ])
    .default("rss_excerpt"),
  caveat: z
    .string()
    .default(
      "Primary sources document what the institution published or stated — not independent proof that every claim is correct.",
    ),
});
export type PrimaryConnectorMeta = z.infer<typeof PrimaryConnectorMetaSchema>;

export const PRIMARY_CONNECTOR_CATALOG: PrimaryConnectorMeta[] = [
  PrimaryConnectorMetaSchema.parse({
    id: "federal_reserve",
    displayName: "Federal Reserve Press",
    domain: "economics",
    endpoint: "https://www.federalreserve.gov/feeds/press_all.xml",
    publisher: "Federal Reserve",
    licenseNotes: "Official US central-bank press RSS; public domain / government work norms.",
    retrievalPermission: "rss_excerpt",
  }),
  PrimaryConnectorMetaSchema.parse({
    id: "sec_edgar",
    displayName: "SEC EDGAR latest filings Atom",
    domain: "business",
    endpoint: "https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&output=atom",
    publisher: "U.S. Securities and Exchange Commission",
    licenseNotes: "SEC public disclosure Atom feed; government work.",
    retrievalPermission: "rss_excerpt",
  }),
  PrimaryConnectorMetaSchema.parse({
    id: "arxiv",
    displayName: "arXiv recent (cs.AI)",
    domain: "technology_ai",
    endpoint:
      "https://export.arxiv.org/api/query?search_query=cat:cs.AI&sortBy=submittedDate&sortOrder=descending&max_results=8",
    publisher: "arXiv",
    licenseNotes: "arXiv API (free, no key). Abstract text under author-chosen licenses.",
    retrievalPermission: "extended_excerpt",
  }),
  PrimaryConnectorMetaSchema.parse({
    id: "congress_gov",
    displayName: "Congress.gov most-viewed bills RSS",
    domain: "politics_policy",
    endpoint: "https://www.congress.gov/rss/most-viewed-bills.xml",
    publisher: "Congress.gov",
    licenseNotes: "Legislative information RSS; US government work.",
    retrievalPermission: "rss_excerpt",
  }),
];

export type PrimaryFetchMode = "fixture" | "live";

export type PrimaryDiscoverResult = {
  candidates: DiscoveryCandidate[];
  warnings: string[];
  mode: PrimaryFetchMode;
  costUsd: number;
};

type FixtureRow = {
  externalId: string;
  url: string;
  title: string;
  snippet: string;
  publishedAt?: string;
};

/** Deterministic fixtures for CI — labeled isFixture; never treated as live research. */
const FIXTURES: Record<PrimaryConnectorId, FixtureRow[]> = {
  federal_reserve: [
    {
      externalId: "fed-fixture-fomc-statement",
      url: "https://www.federalreserve.gov/newsevents/pressreleases/monetary20240131a.htm",
      title: "Federal Reserve issues FOMC statement (fixture)",
      snippet:
        "Fixture primary: The Federal Open Market Committee decided to maintain the target range for the federal funds rate. This is sample text for offline connector tests — not a live release.",
      publishedAt: "2024-01-31T19:00:00.000Z",
    },
  ],
  sec_edgar: [
    {
      externalId: "sec-fixture-10k",
      url: "https://www.sec.gov/Archives/edgar/data/0000320193/000032019324000001/aapl-20230930.htm",
      title: "Example 10-K filing index (fixture)",
      snippet:
        "Fixture primary: Form 10-K annual report excerpt placeholder for connector tests. Not a live EDGAR document body.",
      publishedAt: "2024-11-01T16:00:00.000Z",
    },
  ],
  arxiv: [
    {
      externalId: "arxiv-fixture-2401.00001",
      url: "https://arxiv.org/abs/2401.00001",
      title: "Fixture: Evaluating grounding in news intelligence systems",
      snippet:
        "Fixture abstract: We describe evaluation criteria for evidence packets and claim verification without inventing empirical results. Offline connector smoke only.",
      publishedAt: "2024-01-02T00:00:00.000Z",
    },
  ],
  congress_gov: [
    {
      externalId: "congress-fixture-hr1",
      url: "https://www.congress.gov/bill/118th-congress/house-bill/1",
      title: "H.R.1 — Fixture bill listing",
      snippet:
        "Fixture primary: Bill summary placeholder for Congress.gov RSS connector tests. Not live legislative text.",
      publishedAt: "2024-06-15T12:00:00.000Z",
    },
  ],
};

function metaFor(id: PrimaryConnectorId): PrimaryConnectorMeta {
  return PRIMARY_CONNECTOR_CATALOG.find((c) => c.id === id)!;
}

function toCandidate(
  id: PrimaryConnectorId,
  row: FixtureRow,
  retrievedAt: string,
  isFixture: boolean,
): DiscoveryCandidate {
  const meta = metaFor(id);
  return DiscoveryCandidateSchema.parse({
    externalId: row.externalId,
    url: row.url,
    canonicalUrl: row.url,
    title: row.title,
    snippet: row.snippet,
    publisher: meta.publisher,
    sourceId: `primary:${id}`,
    publishedAt: row.publishedAt,
    retrievedAt,
    language: "en",
    coverageMode: "excerpt",
    topics: [meta.domain],
    isFixture,
    provenance: {
      adapter: "primary_connector",
      rawRef: meta.endpoint,
      attribution: meta.caveat,
    },
  });
}

/** Map a discovery candidate into an EvidenceDocument with sourceClass primary. */
export function candidateToPrimaryDocument(
  candidate: DiscoveryCandidate,
): EvidenceDocument {
  const connectorId = candidate.sourceId.replace(/^primary:/, "") as PrimaryConnectorId;
  const meta = PRIMARY_CONNECTOR_CATALOG.find((c) => c.id === connectorId);
  const coverageMode =
    meta?.retrievalPermission === "extended_excerpt"
      ? ("extended_excerpt" as const)
      : candidate.coverageMode === "full"
        ? ("full" as const)
        : ("primary_document" as const);
  return EvidenceDocumentSchema.parse({
    id: `doc:${candidate.sourceId}:${candidate.externalId}`,
    url: candidate.url,
    title: candidate.title,
    publisher: candidate.publisher,
    publishedAt: candidate.publishedAt,
    retrievedAt: candidate.retrievedAt,
    sourceClass: "primary",
    independenceGroup: `primary:${candidate.publisher}`,
    coverageMode,
    permissionNotes: candidate.provenance?.attribution,
  });
}

function stripTags(xml: string): string {
  return xml
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractTag(block: string, tag: string): string {
  const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i");
  const m = block.match(re);
  return m ? stripTags(m[1] ?? "") : "";
}

function extractAttr(block: string, tag: string, attr: string): string {
  const re = new RegExp(`<${tag}[^>]*\\s${attr}=["']([^"']+)["'][^>]*/?>`, "i");
  const m = block.match(re);
  return m?.[1] ?? "";
}

/** Minimal RSS/Atom item parse — enough for official feeds; no invented fills. */
export function parseFeedItems(
  xml: string,
  opts?: { limit?: number },
): Array<{ title: string; link: string; summary: string; publishedAt?: string; id?: string }> {
  const limit = opts?.limit ?? 8;
  const items: Array<{
    title: string;
    link: string;
    summary: string;
    publishedAt?: string;
    id?: string;
  }> = [];

  const entryBlocks = [
    ...xml.matchAll(/<item\b[\s\S]*?<\/item>/gi),
    ...xml.matchAll(/<entry\b[\s\S]*?<\/entry>/gi),
  ].map((m) => m[0]!);

  for (const block of entryBlocks) {
    if (items.length >= limit) break;
    const title = extractTag(block, "title");
    let link =
      extractTag(block, "link") ||
      extractAttr(block, "link", "href") ||
      extractTag(block, "id");
    const summary =
      extractTag(block, "description") ||
      extractTag(block, "summary") ||
      extractTag(block, "content") ||
      extractTag(block, "subtitle");
    const publishedAt =
      extractTag(block, "pubDate") ||
      extractTag(block, "published") ||
      extractTag(block, "updated") ||
      undefined;
    const id = extractTag(block, "guid") || extractTag(block, "id") || link;
    if (!title || !link) continue;
    if (!/^https?:\/\//i.test(link)) continue;
    items.push({
      title: title.slice(0, 240),
      link,
      summary: summary.slice(0, 480),
      publishedAt: publishedAt || undefined,
      id: id || undefined,
    });
  }
  return items;
}

async function fetchLive(
  id: PrimaryConnectorId,
  limit: number,
): Promise<PrimaryDiscoverResult> {
  const meta = metaFor(id);
  const warnings: string[] = [];
  const retrievedAt = new Date().toISOString();
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12_000);
    const res = await fetch(meta.endpoint, {
      signal: controller.signal,
      headers: {
        Accept: "application/atom+xml, application/rss+xml, application/xml, text/xml, */*",
        "User-Agent": "SignalResearchBot/0.1 (primary-connector; offline-friendly)",
      },
    });
    clearTimeout(timer);
    if (!res.ok) {
      // Never silently substitute fixtures for a failed live request.
      warnings.push(
        `LIVE_FETCH_FAILED:${id}:HTTP_${res.status} — no fixture substitute; connector failed explicitly.`,
      );
      return { candidates: [], warnings, mode: "live", costUsd: 0 };
    }
    const xml = await res.text();
    const items = parseFeedItems(xml, { limit });
    if (!items.length) {
      warnings.push(
        `LIVE_PARSE_EMPTY:${id} — no fixture substitute; connector returned no parseable items.`,
      );
      return { candidates: [], warnings, mode: "live", costUsd: 0 };
    }
    const candidates = items.map((item, i) =>
      toCandidate(
        id,
        {
          externalId: item.id || `${id}-live-${i}`,
          url: item.link,
          title: item.title,
          snippet: item.summary || item.title,
          publishedAt: item.publishedAt
            ? safeIso(item.publishedAt)
            : undefined,
        },
        retrievedAt,
        false,
      ),
    );
    warnings.push(meta.caveat);
    return { candidates, warnings, mode: "live", costUsd: 0 };
  } catch (err) {
    warnings.push(
      `LIVE_FETCH_ERROR:${id}:${err instanceof Error ? err.message : "unknown"} — no fixture substitute; connector failed explicitly.`,
    );
    return { candidates: [], warnings, mode: "live", costUsd: 0 };
  }
}

function safeIso(raw: string): string | undefined {
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

function fixtureResult(
  id: PrimaryConnectorId,
  limit: number,
  extraWarnings: string[] = [],
): PrimaryDiscoverResult {
  const retrievedAt = new Date().toISOString();
  const rows = (FIXTURES[id] ?? []).slice(0, limit);
  return {
    candidates: rows.map((r) => toCandidate(id, r, retrievedAt, true)),
    warnings: [
      ...extraWarnings,
      `FIXTURE_MODE:${id} — offline/CI primary samples; not live institutional content.`,
      metaFor(id).caveat,
    ],
    mode: "fixture",
    costUsd: 0,
  };
}

export async function discoverPrimary(
  id: PrimaryConnectorId,
  opts?: { mode?: PrimaryFetchMode; limit?: number },
): Promise<PrimaryDiscoverResult> {
  const limit = opts?.limit ?? 5;
  const mode = opts?.mode ?? "fixture";
  if (mode === "live") return fetchLive(id, limit);
  return fixtureResult(id, limit);
}

/**
 * Map story topics to primary connector ids. Empty when no connector applies —
 * callers must not invent a catch-all primary source.
 */
export function primaryConnectorsForTopics(
  topics: string[],
): PrimaryConnectorId[] {
  const set = new Set<PrimaryConnectorId>();
  const normalized = topics.map((t) => t.toLowerCase());
  const has = (...needles: string[]) =>
    normalized.some((t) => needles.some((n) => t.includes(n)));

  if (has("econom", "macro", "monetary", "fed", "rates", "inflation")) {
    set.add("federal_reserve");
  }
  if (has("business", "market", "financ", "sec", "earning", "filing")) {
    set.add("sec_edgar");
  }
  if (has("tech", "ai", "science", "research", "arxiv", "ml")) {
    set.add("arxiv");
  }
  if (has("politic", "policy", "congress", "legislat", "govern")) {
    set.add("congress_gov");
  }
  if (has("international", "world", "diplomacy") && set.size === 0) {
    // Soft international coverage via official economic/policy primaries only
    // when no stronger domain match exists.
    set.add("federal_reserve");
    set.add("congress_gov");
  }
  return [...set];
}

export async function discoverAllPrimary(opts?: {
  mode?: PrimaryFetchMode;
  limitPerConnector?: number;
  ids?: PrimaryConnectorId[];
}): Promise<{
  byConnector: Record<PrimaryConnectorId, PrimaryDiscoverResult>;
  candidates: DiscoveryCandidate[];
  warnings: string[];
  primaryDocumentCount: number;
  /** Connectors that returned zero candidates in live mode (explicit failures). */
  failedConnectors: PrimaryConnectorId[];
}> {
  const ids = opts?.ids ?? PRIMARY_CONNECTOR_CATALOG.map((c) => c.id);
  const mode = opts?.mode ?? "fixture";
  const byConnector = {} as Record<PrimaryConnectorId, PrimaryDiscoverResult>;
  const candidates: DiscoveryCandidate[] = [];
  const warnings: string[] = [];
  const failedConnectors: PrimaryConnectorId[] = [];
  for (const id of ids) {
    const result = await discoverPrimary(id, {
      mode,
      limit: opts?.limitPerConnector ?? 3,
    });
    byConnector[id] = result;
    candidates.push(...result.candidates);
    warnings.push(...result.warnings);
    if (
      mode === "live" &&
      result.candidates.length === 0 &&
      result.warnings.some((w) => /LIVE_FETCH_|LIVE_PARSE_/i.test(w))
    ) {
      failedConnectors.push(id);
      warnings.push(
        `CONNECTOR_FAILED:${id} — live request failed; no fixture substitute applied.`,
      );
    }
  }
  return {
    byConnector,
    candidates,
    warnings,
    primaryDocumentCount: candidates.length,
    failedConnectors,
  };
}

/** DiscoveryAdapter wrapper — kind primary_connector; never initiates paid APIs. */
export function createPrimaryConnectorAdapter(
  id: PrimaryConnectorId,
  opts?: { defaultMode?: PrimaryFetchMode },
): DiscoveryAdapter {
  const meta = metaFor(id);
  const defaultMode = opts?.defaultMode ?? "fixture";
  return {
    id: `primary:${id}`,
    kind: "primary_connector",
    async health(): Promise<DiscoveryAdapterHealth> {
      const started = Date.now();
      const result = await discoverPrimary(id, { mode: defaultMode, limit: 1 });
      return {
        adapterId: `primary:${id}`,
        ok: result.candidates.length > 0,
        latencyMs: Date.now() - started,
        articlesReturned: result.candidates.length,
        rateLimited: false,
        checkedAt: new Date().toISOString(),
        error: result.candidates.length ? undefined : result.warnings.join("; "),
      };
    },
    async discover(input) {
      if (input.allowPaid) {
        return {
          candidates: [],
          warnings: [
            `REFUSED_PAID:${id} — primary connectors use free public feeds only; paid APIs require founder authorization outside this adapter.`,
          ],
          costUsd: 0,
        };
      }
      const mode: PrimaryFetchMode =
        process.env.SIGNAL_PRIMARY_LIVE === "1" ? "live" : defaultMode;
      const result = await discoverPrimary(id, {
        mode,
        limit: input.limit ?? 5,
      });
      return {
        candidates: result.candidates,
        warnings: [
          ...result.warnings,
          `${meta.displayName}: ${meta.licenseNotes}`,
        ],
        costUsd: 0,
      };
    },
  };
}

export function listPrimaryConnectorAdapters(opts?: {
  defaultMode?: PrimaryFetchMode;
}): DiscoveryAdapter[] {
  return PRIMARY_CONNECTOR_CATALOG.map((c) =>
    createPrimaryConnectorAdapter(c.id, opts),
  );
}

/**
 * Interpret a primary document for synthesis: attributed statement, not proven fact.
 */
export function interpretPrimaryDocument(doc: EvidenceDocument): {
  attribution: string;
  caveat: string;
  usableAs: "attributed_statement" | "dataset_point" | "publication_record";
} {
  const usableAs =
    doc.coverageMode === "dataset"
      ? ("dataset_point" as const)
      : ("publication_record" as const);
  return {
    attribution: `${doc.publisher} published “${doc.title || doc.url}”`,
    caveat:
      "Primary publication establishes what the author/institution stated — not open-world verification of every claim inside.",
    usableAs: doc.sourceClass === "dataset" ? "dataset_point" : usableAs,
  };
}
