/**
 * Source independence / diversity — syndicated reprints ≠ independent corroboration.
 * Five sites republishing the same wire do not count as five independent sources.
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
  reason: "syndicate_fingerprint" | "content_fingerprint" | "wire_copy" | "independent";
  articleCount: number;
}

export interface IndependenceAssessment {
  /** Genuinely independent reporting groups (target 3–5 for major stories). */
  independentCount: number;
  outletCount: number;
  groups: IndependenceGroup[];
  notes: string[];
  /** Meaningful coverage differences across independent groups (not manufactured). */
  diversityAxes: string[];
}

const WIRE_PUBLISHERS = /reuters|associated press|\bap\b|afp|bloomberg news/i;

function normalizePublisher(p: string): string {
  return p.trim().toLowerCase();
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

/**
 * Collapse outlets that share syndicate/content fingerprints or near-identical
 * wire copy into a single independent group.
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
        nearDuplicateText(seed.snippet, other.snippet) &&
        (WIRE_PUBLISHERS.test(seed.publisher) || WIRE_PUBLISHERS.test(other.publisher))
      ) {
        members.push(j);
        assigned.add(j);
        reason = "wire_copy";
      }
    }

    const publishers = [
      ...new Set(members.map((idx) => sources[idx]!.publisher.trim()).filter(Boolean)),
    ];
    groups.push({
      key:
        seed.syndicateFingerprint ??
        seed.contentFingerprint ??
        `pub:${normalizePublisher(seed.publisher)}:${i}`,
      publishers,
      reason,
      articleCount: members.length,
    });
  }

  const independentCount = groups.length;
  const outletCount = new Set(sources.map((s) => normalizePublisher(s.publisher))).size;
  const syndicatedGroups = groups.filter((g) => g.reason !== "independent");

  if (sources.length > independentCount) {
    notes.push(
      `${sources.length} articles collapse to ${independentCount} independent source group(s); syndicated/reprinted copies do not inflate corroboration.`,
    );
  }
  if (syndicatedGroups.length) {
    notes.push(
      `Detected ${syndicatedGroups.length} syndicated/shared-reporting group(s) — outlet count (${outletCount}) ≠ independence.`,
    );
  }
  if (independentCount === 1 && outletCount > 1) {
    notes.push(
      "Multiple outlets appear to republish the same reporting — treat as one independent account.",
    );
  }
  if (independentCount >= 3 && independentCount <= 5) {
    notes.push(
      `${independentCount} genuinely independent sources — within the 3–5 major-story target where available.`,
    );
  } else if (independentCount > 5) {
    notes.push(
      `${independentCount} independent sources present — diversity available; do not manufacture disagreement.`,
    );
  }

  const diversityAxes: string[] = [];
  if (independentCount >= 2) {
    const pubs = groups.flatMap((g) => g.publishers);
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
    independentCount,
    outletCount,
    groups,
    notes,
    diversityAxes,
  };
}

/** Convenience: independent group count after syndicate collapse. */
export function countIndependentSources(sources: IndependenceSource[]): number {
  return assessSourceIndependence(sources).independentCount;
}
