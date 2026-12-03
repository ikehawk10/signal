import { XMLParser } from "fast-xml-parser";
import {
  assertSafeOutboundUrl,
  canonicalizeUrl,
  contentHash,
  type NormalizedArticle,
} from "@signal/domain";

export interface RssFetchResult {
  articles: NormalizedArticle[];
  warnings: string[];
}

function asArray<T>(value: T | T[] | undefined | null): T[] {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}

function textOf(node: unknown): string {
  if (node == null) return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (typeof node === "object" && node && "#text" in node) {
    return String((node as { "#text": unknown })["#text"] ?? "");
  }
  return "";
}

export async function fetchRssFeed(
  url: string,
  opts: { publisherHint?: string; timeoutMs?: number } = {},
): Promise<RssFetchResult> {
  const warnings: string[] = [];
  const safe = assertSafeOutboundUrl(url);
  if (!safe.ok) {
    return { articles: [], warnings: [`SSRF blocked ${url}: ${safe.reason}`] };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 12_000);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent": "SignalNewsBot/0.2 (+local; personal RSS reader)",
        Accept: "application/rss+xml, application/xml, text/xml, */*",
      },
      redirect: "follow",
    });
    if (!res.ok) {
      return {
        articles: [],
        warnings: [`RSS fetch failed ${res.status} for ${url}`],
      };
    }
    // Refuse to follow redirects onto clearly private hosts (basic SSRF)
    if (res.url) {
      const redirected = assertSafeOutboundUrl(res.url);
      if (!redirected.ok) {
        return {
          articles: [],
          warnings: [`RSS redirect blocked for ${url}: ${redirected.reason}`],
        };
      }
    }
    const xml = await res.text();
    const parser = new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: "@_",
    });
    const doc = parser.parse(xml);
    const channel = doc?.rss?.channel ?? doc?.feed;
    const items = asArray(channel?.item ?? channel?.entry);
    const channelTitle = textOf(channel?.title) || opts.publisherHint || "RSS";

    const articles: NormalizedArticle[] = [];
    for (const item of items) {
      const title = textOf(item.title).trim();
      const link =
        textOf(item.link) ||
        textOf(item.id) ||
        (typeof item.link === "object" && item.link?.["@_href"]) ||
        "";
      const snippet = textOf(item.description || item.summary || item.content)
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 600);
      if (!title || !link) continue;
      let absolute: string;
      try {
        absolute = canonicalizeUrl(new URL(String(link), url).toString());
      } catch {
        warnings.push(`Skipping bad URL in feed ${url}: ${link}`);
        continue;
      }
      const publishedRaw = textOf(item.pubDate || item.published || item.updated);
      let publishedAt: string | undefined;
      if (publishedRaw) {
        const d = new Date(publishedRaw);
        if (!Number.isNaN(d.getTime())) publishedAt = d.toISOString();
      }
      const coverageMode = snippet ? ("excerpt" as const) : ("headline" as const);
      articles.push({
        externalId: textOf(item.guid) || absolute,
        url: absolute,
        canonicalUrl: absolute,
        title,
        snippet,
        publisher: opts.publisherHint || channelTitle,
        publishedAt,
        language: "en",
        topics: [],
        contentHash: contentHash([absolute, title, snippet]),
        coverageMode,
        freshnessHours: publishedAt
          ? Math.max(0, (Date.now() - new Date(publishedAt).getTime()) / 3_600_000)
          : undefined,
        rejected: false,
        provenance: { feedName: opts.publisherHint || channelTitle, fetchedAt: new Date().toISOString() },
        rawPayload: { feedUrl: url },
        isFixture: false,
      });
    }
    return { articles, warnings };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { articles: [], warnings: [`RSS error for ${url}: ${message}`] };
  } finally {
    clearTimeout(timer);
  }
}

export function normalizeFixtureArticle(input: {
  externalId: string;
  url: string;
  title: string;
  snippet: string;
  publisher: string;
  publishedAt?: string;
  topics?: string[];
}): NormalizedArticle {
  const url = canonicalizeUrl(input.url);
  return {
    externalId: input.externalId,
    url,
    canonicalUrl: url,
    title: input.title,
    snippet: input.snippet,
    publisher: input.publisher,
    publishedAt: input.publishedAt,
    language: "en",
    topics: input.topics ?? [],
    contentHash: contentHash([url, input.title, input.snippet]),
    coverageMode: input.snippet ? "excerpt" : "headline",
    freshnessHours: input.publishedAt
      ? Math.max(0, (Date.now() - new Date(input.publishedAt).getTime()) / 3_600_000)
      : undefined,
    rejected: false,
    provenance: {
      feedName: "fixture",
      fetchedAt: new Date().toISOString(),
      licenseNotes: "Synthetic fixture — not live news.",
    },
    rawPayload: { fixture: true },
    isFixture: true,
  };
}
