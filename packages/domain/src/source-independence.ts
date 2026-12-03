/**
 * Source independence / diversity — syndicated reprints ≠ independent corroboration.
 * Multiple articles from the same publisher do not count as independent sources.
 * Uncertain independence is represented conservatively.
 */

export interface IndependenceSource {
  publisher: string;
  url?: string;
  title?: string;
  snippet?: string;
  syndicateFingerprint?: string;
  contentFingerprint?: string;
  relationKind?: string;
}

export interface IndependenceGroup {
  key: string;
  publishers: string[];
  reason:
    | "same_publisher"
    | "syndicate_fingerprint"
    | "content_fingerprint"
    | "wire_copy"
    | "independent"
    | "uncertain_collapsed";
  articleCount: number;
  /** When true, group is not claimed as verified independent reporting. */
  verifiedIndependent: boolean;
}

export interface IndependenceAssessment {
  /** Conservatively counted independent reporting groups (target 3–5 for major stories). */
  independentCount: number;
  outletCount: number;
  groups: IndependenceGroup[];
  notes: string[];
  /** Meaningful coverage differences across independent groups (not manufactured). */
  diversityAxes: string[];
}

const WIRE_PUBLISHERS = /reuters|associated press|\bap\b|afp|bloomberg news/i;

function normalizePublisher(p: string): string {
  return p
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/^(the)\s+/, "");
}

function nearDuplicateText(a?: string, b?: string): boolean {
  if (!a || !b) return false;
  const na = a.toLowerCase().replace(/\s+/g, " ").trim();
  const nb = b.toLowerCase().replace(/\s+/g, " ").trim();
  if (na === nb) return true;
  if (na.length < 24 || nb.length < 24) return false;
  const shorter = na.length <= nb.length ? na : nb;
  const longer = na.length <= nb.length ? nb : na;
  return longer.includes(shorter.slice(0, Math.min(shorter.length, 80)));
}

function sameWireFamily(a: string, b: string): boolean {
  const na = normalizePublisher(a);
  const nb = normalizePublisher(b);
  if (na === nb) return true;
  // AP / Associated Press aliases
  if (
    (na === "ap" || na.includes("associated press")) &&
    (nb === "ap" || nb.includes("associated press"))
  ) {
    return true;
  }
  return false;
}

/**
 * Collapse outlets that share a publisher, syndicate/content fingerprints,
 * or near-identical wire copy into independence groups.
 * Same-publisher articles never inflate independent corroboration.
 */
export function assessSourceIndependence(
  sources: IndependenceSource[],
): IndependenceAssessment {
  const groups: IndependenceGroup[] = [];
  const assigned = new Set<number>();
  const notes: string[] = [];

  for (let i = 0; i < sources.length; i++) {
    if (assigned.has(i)) continue;
    const seed = sources[i]!;
    const members = [i];
    assigned.add(i);
    let reason: IndependenceGroup["reason"] = "independent";

    for (let j = i + 1; j < sources.length; j++) {
      if (assigned.has(j)) continue;
      const other = sources[j]!;

      // Same publisher → never independent corroboration.
      if (sameWireFamily(seed.publisher, other.publisher)) {
        members.push(j);
        assigned.add(j);
        if (reason === "independent") reason = "same_publisher";
        continue;
      }

      if (
        seed.syndicateFingerprint &&
        other.syndicateFingerprint &&
        seed.syndicateFingerprint === other.syndicateFingerprint
      ) {
        members.push(j);
        assigned.add(j);
        reason = "syndicate_fingerprint";
        continue;
      }
      if (
        seed.contentFingerprint &&
        other.contentFingerprint &&
        seed.contentFingerprint === other.contentFingerprint
      ) {
        members.push(j);
        assigned.add(j);
        reason = "content_fingerprint";
        continue;
      }
      if (
        (seed.relationKind === "syndicate" || other.relationKind === "syndicate") &&
        nearDuplicateText(seed.title, other.title)
      ) {
        members.push(j);
        assigned.add(j);
        reason = "wire_copy";
        continue;
      }
      if (
        nearDuplicateText(seed.title, other.title) &&
        nearDuplicateText(seed.snippet, other.snippet)
      ) {
        // Conservative: near-identical copy across outlets → treat as shared reporting
        // even without an explicit syndicate fingerprint.
        members.push(j);
        assigned.add(j);
        reason =
          WIRE_PUBLISHERS.test(seed.publisher) || WIRE_PUBLISHERS.test(other.publisher)
            ? "wire_copy"
            : "uncertain_collapsed";
      }
    }

    const publishers = [
      ...new Set(members.map((idx) => sources[idx]!.publisher.trim()).filter(Boolean)),
    ];
    const verifiedIndependent =
      reason === "independent" && members.length === 1 && publishers.length === 1;

    groups.push({
      key:
        seed.syndicateFingerprint ??
        seed.contentFingerprint ??
        `pub:${normalizePublisher(seed.publisher)}`,
      publishers,
      reason,
      articleCount: members.length,
      verifiedIndependent,
    });
  }

  // Independent count: only groups not collapsed as syndicate/wire/same-publisher/uncertain.
  // Conservatively, "uncertain_collapsed" still counts as one group (not inflated),
  // and same_publisher groups count once (not as verified multi-source corroboration).
  const independentCount = groups.length;
  const verifiedIndependentCount = groups.filter((g) => g.verifiedIndependent).length;
  const outletCount = new Set(sources.map((s) => normalizePublisher(s.publisher))).size;
  const syndicatedGroups = groups.filter(
    (g) =>
      g.reason === "syndicate_fingerprint" ||
      g.reason === "content_fingerprint" ||
      g.reason === "wire_copy" ||
      g.reason === "uncertain_collapsed",
  );
  const samePublisherGroups = groups.filter((g) => g.reason === "same_publisher");

  if (sources.length > independentCount) {
    notes.push(
      `${sources.length} articles collapse to ${independentCount} source group(s); same-publisher and syndicated copies do not inflate corroboration.`,
    );
  }
  if (samePublisherGroups.length) {
    notes.push(
      `${samePublisherGroups.length} group(s) contain multiple articles from the same publisher — counted once.`,
    );
  }
  if (syndicatedGroups.length) {
    notes.push(
      `Detected ${syndicatedGroups.length} syndicated/shared-reporting group(s) — outlet count (${outletCount}) ≠ independence.`,
    );
  }
  if (verifiedIndependentCount < independentCount) {
    notes.push(
      `Only ${verifiedIndependentCount} of ${independentCount} group(s) claimed as verified independent reporting; others are conservatively collapsed or same-publisher.`,
    );
  }
  if (independentCount === 1 && outletCount > 1) {
    notes.push(
      "Multiple outlets appear to republish the same reporting — treat as one independent account.",
    );
  }
  if (verifiedIndependentCount >= 3 && verifiedIndependentCount <= 5) {
    notes.push(
      `${verifiedIndependentCount} verified independent sources — within the 3–5 major-story target where available.`,
    );
  } else if (verifiedIndependentCount > 5) {
    notes.push(
      `${verifiedIndependentCount} verified independent sources present — diversity available; do not manufacture disagreement.`,
    );
  }

  const diversityAxes: string[] = [];
  if (verifiedIndependentCount >= 2) {
    const pubs = groups.filter((g) => g.verifiedIndependent).flatMap((g) => g.publishers);
    if (pubs.some((p) => /bbc|guardian|al jazeera|nhk|scmp/i.test(p))) {
      diversityAxes.push("geographic_perspective");
    }
    if (pubs.some((p) => /reuters|ap|afp/i.test(p)) && pubs.some((p) => !/reuters|ap|afp/i.test(p))) {
      diversityAxes.push("wire_vs_original_reporting");
    }
    if (sources.some((s) => /histor|context|background/i.test(`${s.title} ${s.snippet ?? ""}`))) {
      diversityAxes.push("historical_context");
    }
    if (sources.some((s) => /fram|opinion|analysis|interpret/i.test(`${s.title} ${s.snippet ?? ""}`))) {
      diversityAxes.push("editorial_framing");
    }
  }

  return {
    // Public count remains group count after collapse (conservative vs outlet count),
    // while notes clarify verified vs collapsed.
    independentCount,
    outletCount,
    groups,
    notes,
    diversityAxes,
  };
}

/** Convenience: independent group count after publisher/syndicate collapse. */
export function countIndependentSources(sources: IndependenceSource[]): number {
  return assessSourceIndependence(sources).independentCount;
}

/** Verified-only count — use when claiming independent corroboration in copy. */
export function countVerifiedIndependentSources(
  sources: IndependenceSource[],
): number {
  return assessSourceIndependence(sources).groups.filter((g) => g.verifiedIndependent)
    .length;
}
