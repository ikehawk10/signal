import type {
  CoverageMode,
  RetrievalPermission,
} from "@signal/domain";

/**
 * Content acquisition tiers (Phase 4 Agent 1).
 * Never bypass paywalls / auth. Never upgrade beyond the source's retrieval permission.
 */

export type AcquisitionTier =
  | "headline_only"
  | "rss_excerpt"
  | "extended_excerpt"
  | "permitted_full_article"
  | "primary_source_document"
  | "structured_dataset"
  | "transcript";

export interface AcquiredContent {
  tier: AcquisitionTier;
  title: string;
  body: string;
  coverageMode: CoverageMode;
  canonicalUrl: string;
  retrievedAt: string;
  /** True when body was stripped of nav/ads/boilerplate heuristics. */
  cleaned: boolean;
  warnings: string[];
}

const BOILERPLATE_PATTERNS = [
  /cookie\s+policy/i,
  /accept\s+(all\s+)?cookies/i,
  /subscribe\s+now/i,
  /sign\s+up\s+for\s+our\s+newsletter/i,
  /advertisement/i,
  /related\s+stories/i,
  /you\s+may\s+also\s+like/i,
  /share\s+this\s+(article|story)/i,
  /comments?\s+are\s+closed/i,
];

/** Map registry retrieval permission → acquisition ceiling. */
export function tierCeiling(
  permission: RetrievalPermission | undefined,
): AcquisitionTier {
  switch (permission) {
    case "headline_only":
      return "headline_only";
    case "rss_excerpt":
      return "rss_excerpt";
    case "extended_excerpt":
      return "extended_excerpt";
    case "permitted_full_article":
      return "permitted_full_article";
    case "prohibited":
      return "headline_only";
    case "unknown":
    default:
      // Unknown stays conservative: RSS fields only when present; never full fetch.
      return "rss_excerpt";
  }
}

export function stripHtmlBoilerplate(htmlOrText: string): {
  text: string;
  cleaned: boolean;
} {
  let text = htmlOrText
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<nav[\s\S]*?<\/nav>/gi, " ")
    .replace(/<footer[\s\S]*?<\/footer>/gi, " ")
    .replace(/<aside[\s\S]*?<\/aside>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  let cleaned = text !== htmlOrText.trim();
  const before = text;
  for (const re of BOILERPLATE_PATTERNS) {
    text = text.replace(re, " ");
  }
  text = text.replace(/\s+/g, " ").trim();
  if (text !== before) cleaned = true;
  return { text, cleaned };
}

/**
 * Classify and cap content from already-fetched feed fields.
 * Does **not** perform network I/O — full-article fetch is intentionally absent
 * unless a future verified `permitted_full_article` path is added with SSRF gates.
 */
export function acquireFromFeedFields(input: {
  title: string;
  snippetOrHtml: string;
  canonicalUrl: string;
  retrievalPermission?: RetrievalPermission;
  sourceType?: string;
}): AcquiredContent {
  const warnings: string[] = [];
  const ceiling = tierCeiling(input.retrievalPermission);
  const retrievedAt = new Date().toISOString();
  const title = input.title.trim();
  const { text: cleanedBody, cleaned } = stripHtmlBoilerplate(
    input.snippetOrHtml ?? "",
  );

  if (input.retrievalPermission === "prohibited") {
    warnings.push(
      "Retrieval prohibited — storing headline metadata only; no body retained.",
    );
    return {
      tier: "headline_only",
      title,
      body: "",
      coverageMode: "headline",
      canonicalUrl: input.canonicalUrl,
      retrievedAt,
      cleaned: false,
      warnings,
    };
  }

  if (input.retrievalPermission === "unknown") {
    warnings.push(
      "Retrieval permission unknown — using RSS/headline fields only; no full-article fetch.",
    );
  }

  if (ceiling === "headline_only" || cleanedBody.length === 0) {
    return {
      tier: "headline_only",
      title,
      body: "",
      coverageMode: "headline",
      canonicalUrl: input.canonicalUrl,
      retrievedAt,
      cleaned,
      warnings,
    };
  }

  let tier: AcquisitionTier = "rss_excerpt";
  let body = cleanedBody.slice(0, 600);
  let coverageMode: CoverageMode = "excerpt";

  if (ceiling === "extended_excerpt" && cleanedBody.length > 600) {
    tier = "extended_excerpt";
    body = cleanedBody.slice(0, 2_000);
  }

  if (
    ceiling === "permitted_full_article" &&
    cleanedBody.length >= 1_200
  ) {
    // Feed already supplied a long body field — still not a paywall bypass.
    tier = "permitted_full_article";
    body = cleanedBody.slice(0, 12_000);
    coverageMode = "full";
    warnings.push(
      "Long feed body stored under permitted_full_article ceiling; no separate HTML scrape performed.",
    );
  }

  if (input.sourceType === "dataset") {
    tier = "structured_dataset";
  } else if (
    (input.sourceType === "government" || input.sourceType === "academic") &&
    ceiling === "permitted_full_article"
  ) {
    // Primary docs still come from feed fields here; Agent 2/4 may deepen.
    tier = "primary_source_document";
  }

  // Cap to ceiling ordering (headline_only already returned above).
  const order: AcquisitionTier[] = [
    "headline_only",
    "rss_excerpt",
    "extended_excerpt",
    "permitted_full_article",
    "primary_source_document",
    "structured_dataset",
    "transcript",
  ];
  const ceilingIdx = order.indexOf(ceiling);
  const tierIdx = order.indexOf(tier);
  if (tierIdx > ceilingIdx && ceilingIdx >= 0) {
    warnings.push(
      `Downgraded acquisition from ${tier} to ${ceiling} per retrieval permission.`,
    );
    tier = ceiling;
    if (tier === "rss_excerpt" || tier === "extended_excerpt") {
      body = cleanedBody.slice(0, tier === "rss_excerpt" ? 600 : 2_000);
      coverageMode = "excerpt";
    }
  }

  return {
    tier,
    title,
    body,
    coverageMode,
    canonicalUrl: input.canonicalUrl,
    retrievedAt,
    cleaned,
    warnings,
  };
}
