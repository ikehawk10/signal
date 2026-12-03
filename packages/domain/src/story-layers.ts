/**
 * Phase 4 Agent 4 — layered story intelligence (§18).
 * Projects progressive-disclosure layers from StoryAnalysis + optional EvidencePacket.
 * Never invents experts, history, or primary-document content absent from inputs.
 */

import type { EvidencePacket } from "./phase4/evidence-packet.js";
import type { Preferences, StoryAnalysis, StoryLayers } from "./schemas.js";
import { personalRelevance, type RankableStory } from "./personalization.js";

function take(lines: string[] | undefined, n: number): string[] {
  return (lines ?? []).map((l) => l.trim()).filter(Boolean).slice(0, n);
}

function unique(lines: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of lines) {
    const key = line.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(line);
  }
  return out;
}

/**
 * Build the eight analytical layers for progressive disclosure.
 * Briefing stays on whatHappened / whyItMatters / implications; deeper layers
 * pull from packets, horizon notes, claims, and framing when present.
 */
export function projectStoryLayers(
  analysis: StoryAnalysis,
  opts?: {
    packet?: EvidencePacket | null;
    story?: RankableStory;
    prefs?: Preferences;
  },
): StoryLayers {
  const packet = opts?.packet;
  const notes = analysis.horizonNotes;

  const context = unique([
    ...take(packet?.historicalContext, 4),
    ...(analysis.narrativeContinuity ? [analysis.narrativeContinuity] : []),
    ...take(analysis.events, 3),
  ]);

  const evidence = unique([
    ...take(packet?.supportingEvidence, 6),
    ...take(
      analysis.claims
        .filter((c) => c.label === "fact" || c.label === "claim")
        .map((c) => c.text),
      4,
    ),
    ...take(notes?.facts, 4),
    ...(packet?.statistics ?? []).slice(0, 3).map((s) =>
      s.asOf ? `${s.claim}: ${s.value} (as of ${s.asOf})` : `${s.claim}: ${s.value}`,
    ),
  ]);

  const disagreement = unique([
    ...take(packet?.conflictingEvidence, 4),
    ...take(notes?.competingPerspectives, 4),
    ...take(notes?.competingScenarios, 3),
    ...take(
      analysis.claims
        .filter((c) => c.contradictedBy?.length)
        .map((c) => `Disputed: ${c.text}`),
      3,
    ),
    ...take(
      analysis.framing.coverageDifferences.map(
        (d) => `${d.publisher} emphasizes: ${d.emphasis}`,
      ),
      3,
    ),
  ]);

  const watch = unique([
    ...take(notes?.monitoringSignals, 4),
    ...take(packet?.unresolvedQuestions, 4),
    ...take(notes?.uncertainty, 3),
    ...take(
      analysis.claims
        .filter((c) =>
          ["prediction", "forecast", "speculation"].includes(c.label),
        )
        .map((c) => `Watch: ${c.text}`),
      3,
    ),
  ]);

  let personalRelevanceNote: string | undefined;
  if (opts?.story && opts?.prefs) {
    const score = personalRelevance(opts.story, opts.prefs);
    if (score >= 0.45) {
      personalRelevanceNote = `Weighted toward your configured interests (${(score * 100) | 0}/100 ordinal).`;
    } else if (
      opts.prefs.professionalInterests?.some((p) =>
        `${opts.story!.title} ${opts.story!.summary ?? ""} ${(opts.story!.topics ?? []).join(" ")}`
          .toLowerCase()
          .includes(p.toLowerCase()),
      )
    ) {
      personalRelevanceNote =
        "Overlaps a professional interest you configured — still verify evidence before acting.";
    }
  }

  const sufficiency =
    packet?.sufficiency ??
    (evidence.length >= 2 ? "partial" : "insufficient");

  return {
    development: analysis.whatHappened,
    significance: analysis.whyItMatters,
    context,
    evidence,
    disagreement,
    implications: analysis.implications,
    watch,
    personalRelevance: personalRelevanceNote,
    packetId: packet?.packetId,
    evidenceSufficiency: sufficiency,
  };
}

/** Attach projected layers onto analysis without inventing narrative fields. */
export function withProjectedLayers(
  analysis: StoryAnalysis,
  opts?: Parameters<typeof projectStoryLayers>[1],
): StoryAnalysis {
  if (analysis.layers?.development && analysis.layers?.significance) {
    return analysis;
  }
  return {
    ...analysis,
    layers: projectStoryLayers(analysis, opts),
  };
}

/** Briefing-safe summary: only the three concise fields. */
export function briefingDigest(analysis: StoryAnalysis): {
  development: string;
  significance: string;
  implications: string;
} {
  return {
    development: analysis.whatHappened,
    significance: analysis.whyItMatters,
    implications: analysis.implications,
  };
}
