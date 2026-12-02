import { XMLParser } from "fast-xml-parser";
import {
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
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 12_000);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent": "SignalNewsBot/0.1 (+local; personal RSS reader)",
        Accept: "application/rss+xml, application/xml, text/xml, */*",
      },
    });
    if (!res.ok) {
      return {
        articles: [],
        warnings: [`RSS fetch failed ${res.status} for ${url}`],
      };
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
      articles.push({
        externalId: textOf(item.guid) || absolute,
        url: absolute,
        title,
        snippet,
        publisher: opts.publisherHint || channelTitle,
        publishedAt,
        language: "en",
        topics: [],
        contentHash: contentHash([absolute, title, snippet]),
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
    title: input.title,
    snippet: input.snippet,
    publisher: input.publisher,
    publishedAt: input.publishedAt,
    language: "en",
    topics: input.topics ?? [],
    contentHash: contentHash([url, input.title, input.snippet]),
    rawPayload: { fixture: true },
    isFixture: true,
  };
}
