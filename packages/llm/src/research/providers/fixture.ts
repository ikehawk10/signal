import {
  ResearchProviderHealthSchema,
  ResearchQuerySchema,
  ResearchResultSchema,
  type ResearchProvider,
  type ResearchQuery,
  type ResearchResult,
} from "@signal/domain";
import { contentHash } from "@signal/domain";

export interface FixtureDocument {
  url: string;
  title: string;
  snippet: string;
  publisher?: string;
  publishedAt?: string;
  sourceClass?: "primary" | "secondary" | "wire" | "opinion" | "dataset";
  /** Keywords that cause this doc to match a query. */
  matchTerms: string[];
  independenceGroup?: string;
  syndicateFingerprint?: string;
}

export interface FixtureResearchProviderOptions {
  documents?: FixtureDocument[];
  /** Simulated per-query cost (default 0 — free fixture). */
  costPerQueryUsd?: number;
  /** Force health() failure for degradation tests. */
  unhealthy?: boolean;
  latencyMs?: number;
}

const DEFAULT_FIXTURES: FixtureDocument[] = [
  {
    url: "https://www.federalreserve.gov/newsevents/pressreleases/monetary20260315a.htm",
    title: "Federal Reserve issues FOMC statement",
    snippet:
      "The Federal Open Market Committee decided to lower the target range for the federal funds rate by 50 basis points to 4.00–4.25 percent, citing easing inflation and a cooling labor market.",
    publisher: "Federal Reserve",
    publishedAt: "2026-03-15T18:00:00.000Z",
    sourceClass: "primary",
    matchTerms: ["federal reserve", "rate", "fomc", "interest", "central bank"],
    independenceGroup: "federal_reserve",
  },
  {
    url: "https://www.reuters.com/markets/us/fed-cuts-rates-50-bp-unexpected-move-2026-03-15/",
    title: "Fed cuts rates by 50 bp in unexpected move",
    snippet:
      "The U.S. Federal Reserve unexpectedly cut interest rates by half a percentage point on Wednesday, surprising markets that had priced in a hold.",
    publisher: "Reuters",
    publishedAt: "2026-03-15T19:10:00.000Z",
    sourceClass: "secondary",
    matchTerms: ["federal reserve", "rate", "cut", "unexpected", "interest"],
    independenceGroup: "reuters",
  },
  {
    url: "https://www.ft.com/content/fed-rate-cut-analysis-2026",
    title: "Economists split on Fed’s surprise half-point cut",
    snippet:
      "Some economists welcomed the cut as overdue; others warned it risks reigniting inflation if wage growth remains elevated.",
    publisher: "Financial Times",
    publishedAt: "2026-03-15T21:00:00.000Z",
    sourceClass: "secondary",
    matchTerms: [
      "federal reserve",
      "rate",
      "economist",
      "inflation",
      "disagree",
      "counter",
    ],
    independenceGroup: "ft",
  },
  {
    url: "https://www.bls.gov/news.release/empsit.nr0.htm",
    title: "Employment Situation Summary",
    snippet:
      "Total nonfarm payroll employment rose by 120,000 in February, and the unemployment rate was little changed at 4.2 percent.",
    publisher: "Bureau of Labor Statistics",
    publishedAt: "2026-03-07T12:30:00.000Z",
    sourceClass: "primary",
    matchTerms: ["employment", "inflation", "labor", "bls", "payroll", "jobs"],
    independenceGroup: "bls",
  },
  {
    url: "https://apnews.com/article/fed-rate-cut-wire-copy",
    title: "Fed cuts rates by 50 bp in unexpected move",
    snippet:
      "The U.S. Federal Reserve unexpectedly cut interest rates by half a percentage point on Wednesday, surprising markets that had priced in a hold.",
    publisher: "Associated Press",
    publishedAt: "2026-03-15T19:12:00.000Z",
    sourceClass: "wire",
    matchTerms: ["federal reserve", "rate", "cut", "wire"],
    independenceGroup: "ap_wire",
    syndicateFingerprint: "wire:fed-cut-50bp-2026-03-15",
  },
];

function matchesQuery(doc: FixtureDocument, query: ResearchQuery): boolean {
  const hay = `${doc.title} ${doc.snippet} ${doc.matchTerms.join(" ")}`.toLowerCase();
  const needle = query.text.toLowerCase();
  const terms = needle.split(/\s+/).filter((t) => t.length > 2);
  if (terms.length === 0) return true;
  const hit = terms.filter((t) => hay.includes(t)).length;
  if (hit >= Math.min(2, terms.length)) return true;
  return doc.matchTerms.some((t) => needle.includes(t.toLowerCase()));
}

function applyDomainFilters(
  docs: FixtureDocument[],
  query: ResearchQuery,
): FixtureDocument[] {
  let out = docs;
  if (query.domainAllowlist.length > 0) {
    out = out.filter((d) =>
      query.domainAllowlist.some((dom) => {
        try {
          return new URL(d.url).hostname.includes(dom.replace(/^www\./, ""));
        } catch {
          return false;
        }
      }),
    );
  }
  if (query.domainBlocklist.length > 0) {
    out = out.filter(
      (d) =>
        !query.domainBlocklist.some((dom) => {
          try {
            return new URL(d.url).hostname.includes(dom.replace(/^www\./, ""));
          } catch {
            return false;
          }
        }),
    );
  }
  return out;
}

/**
 * Deterministic CI/fixture research provider — no network, $0 by default.
 */
export class FixtureResearchProvider implements ResearchProvider {
  readonly id = "fixture" as const;
  private readonly documents: FixtureDocument[];
  private readonly costPerQueryUsd: number;
  private readonly unhealthy: boolean;
  private readonly latencyMs: number;

  constructor(opts: FixtureResearchProviderOptions = {}) {
    this.documents = opts.documents ?? DEFAULT_FIXTURES;
    this.costPerQueryUsd = opts.costPerQueryUsd ?? 0;
    this.unhealthy = opts.unhealthy ?? false;
    this.latencyMs = opts.latencyMs ?? 1;
  }

  async health() {
    const checkedAt = new Date().toISOString();
    if (this.unhealthy) {
      return ResearchProviderHealthSchema.parse({
        provider: this.id,
        ok: false,
        latencyMs: this.latencyMs,
        error: "Fixture provider forced unhealthy",
        checkedAt,
      });
    }
    return ResearchProviderHealthSchema.parse({
      provider: this.id,
      ok: true,
      latencyMs: this.latencyMs,
      checkedAt,
    });
  }

  async search(
    query: ResearchQuery,
    _opts?: { allowPaid?: boolean; timeoutMs?: number },
  ): Promise<{ results: ResearchResult[]; costUsd: number; warnings: string[] }> {
    const q = ResearchQuerySchema.parse(query);
    const retrievedAt = new Date().toISOString();
    const matched = applyDomainFilters(this.documents, q)
      .filter((d) => matchesQuery(d, q))
      .slice(0, q.maxResults);

    const results = matched.map((d, i) =>
      ResearchResultSchema.parse({
        id: `fix_${contentHash([q.id, d.url]).slice(0, 12)}`,
        queryId: q.id,
        url: d.url,
        title: d.title,
        snippet: d.snippet,
        publisher: d.publisher,
        publishedAt: d.publishedAt,
        retrievedAt,
        score: 1 - i * 0.05,
        provider: this.id,
        contentFingerprint: contentHash([
          d.url,
          d.title,
          d.snippet,
          d.publishedAt ?? "",
        ]),
      }),
    );

    return {
      results,
      costUsd: this.costPerQueryUsd,
      warnings: results.length === 0 ? ["fixture_no_matches"] : [],
    };
  }

  /** Expose fixture metadata for packet classification (test/orchestration helper). */
  lookupDocument(url: string): FixtureDocument | undefined {
    return this.documents.find((d) => d.url === url);
  }

  getDocuments(): FixtureDocument[] {
    return [...this.documents];
  }
}
