/**
 * Normalize publisher / feed display names so registry lookups and lean tables
 * match despite feed suffixes ("Reuters World RSS", "BBC News - World", etc.).
 */

const ALIASES: Array<{ match: RegExp; canonical: string }> = [
  { match: /\breuters\b/i, canonical: "Reuters" },
  { match: /\bassociated press\b|\bap\b/i, canonical: "Associated Press" },
  { match: /\bnpr\b/i, canonical: "NPR" },
  { match: /\bbbc\b/i, canonical: "BBC News" },
  { match: /\bguardian\b/i, canonical: "The Guardian" },
  { match: /\bwall street journal\b|\bwsj\b/i, canonical: "Wall Street Journal" },
  { match: /\bwashington post\b|\bwapo\b/i, canonical: "Washington Post" },
  { match: /\bnew york times\b|\bnytimes\b|\bnyt\b/i, canonical: "New York Times" },
  { match: /\bfox news\b/i, canonical: "Fox News" },
  { match: /\bsky news\b/i, canonical: "Sky News" },
  { match: /\bal ?jazeera\b/i, canonical: "Al Jazeera" },
  { match: /\bbloomberg\b/i, canonical: "Bloomberg" },
  { match: /\bars technica\b/i, canonical: "Ars Technica" },
  { match: /\btechcrunch\b/i, canonical: "TechCrunch" },
  { match: /\bnasa\b/i, canonical: "NASA" },
  { match: /\bafp\b|agence france/i, canonical: "AFP" },
];

const NOISE = /\b(world|news|rss|feed|online|digital|agency|wire)\b/gi;

export function normalizePublisherKey(publisher: string): string {
  return publisher
    .trim()
    .toLowerCase()
    .replace(NOISE, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function canonicalPublisherName(publisher: string): string {
  const raw = publisher.trim();
  if (!raw) return "Unknown";
  for (const { match, canonical } of ALIASES) {
    if (match.test(raw)) return canonical;
  }
  // Strip common feed suffixes for display
  return raw
    .replace(/\s*[|–—-]\s*(RSS|Feed|World|News).*$/i, "")
    .replace(/\s+RSS$/i, "")
    .trim() || raw;
}

export function publisherLookupKeys(publisher: string): string[] {
  const canonical = canonicalPublisherName(publisher);
  const keys = new Set<string>([
    publisher.trim().toLowerCase(),
    canonical.toLowerCase(),
    normalizePublisherKey(publisher),
    normalizePublisherKey(canonical),
  ]);
  if (/associated press/i.test(canonical)) keys.add("ap");
  if (/wall street journal/i.test(canonical)) keys.add("wsj");
  if (/bbc/i.test(canonical)) keys.add("bbc");
  if (/guardian/i.test(canonical)) keys.add("guardian");
  if (/reuters/i.test(canonical)) keys.add("reuters");
  if (/npr/i.test(canonical)) keys.add("npr");
  return [...keys].filter(Boolean);
}
