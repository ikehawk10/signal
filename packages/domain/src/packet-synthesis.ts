/**
 * Phase 4 Agent 4 — evidence-packet consumption for Horizon / Following / Discovery.
 * Empty or insufficient packets → honest degradation; never fabricate experts/forecasts.
 */

import type { EvidencePacket } from "./phase4/evidence-packet.js";
import { emptyEvidencePacket } from "./phase4/evidence-packet.js";
import {
  runClaimVerificationWorkflow,
  type ClaimVerificationWorkflowResult,
} from "./phase4/claim-verification.js";
import type {
  MaterialChangeKind,
  Preferences,
  StoryAnalysis,
} from "./schemas.js";
import { projectHorizonNotes } from "./horizon.js";
import { classifyNarrativeChange, type NarrativeCandidate, type NarrativeKnowledge } from "./narrative-memory.js";
import { projectStoryLayers, withProjectedLayers } from "./story-layers.js";
import type { RankableStory } from "./personalization.js";
import {
  deriveEditorialHeadline,
  isEmptyDiscoverySection,
  isUnsupportedCuriosityPrompt,
  sanitizeReaderProse,
  synthesizeBriefingFromPacket,
} from "./editorial-synthesis.js";

export type PacketEnrichment = {
  analysis: StoryAnalysis;
  verification?: ClaimVerificationWorkflowResult;
  primaryDocumentCount: number;
  usedPacket: boolean;
  warnings: string[];
};

function packetUsable(packet: EvidencePacket | null | undefined): packet is EvidencePacket {
  if (!packet) return false;
  return (
    packet.documents.length > 0 ||
    packet.excerpts.length > 0 ||
    packet.supportingEvidence.length > 0 ||
    packet.conflictingEvidence.length > 0 ||
    packet.historicalContext.length > 0
  );
}

/**
 * Enrich analysis with packet-backed layers + optional claim verification.
 * Does not invent evidence when the packet is empty/discovery_only.
 */
export function enrichAnalysisFromPacket(
  analysis: StoryAnalysis,
  packet: EvidencePacket | null | undefined,
  opts?: {
    story?: RankableStory;
    prefs?: Preferences;
    runVerification?: boolean;
  },
): PacketEnrichment {
  const warnings: string[] = [...(analysis.warnings ?? [])];
  const usable = packetUsable(packet);
  const effective =
    packet ??
    emptyEvidencePacket({
      packetId: `empty:${analysis.whatHappened.slice(0, 24)}`,
      eventId: "unknown",
      coverageLabel: "discovery_only",
    });

  if (!usable) {
    warnings.push(
      "PACKET_INSUFFICIENT: No researched evidence packet available — layers projected from titles/snippets/analysis only.",
    );
  }

  const primaryDocumentCount = effective.documents.filter(
    (d) => d.sourceClass === "primary",
  ).length;

  let next = withProjectedLayers(analysis, {
    packet: usable ? effective : null,
    story: opts?.story,
    prefs: opts?.prefs,
  });

  // Merge packet historical context into horizonNotes without inventing forecasts.
  if (usable && next.horizonNotes) {
    const projected = projectHorizonNotes(next);
    if (projected) {
      next = {
        ...next,
        horizonNotes: {
          ...projected,
          facts: uniqueLines([
            ...projected.facts,
            ...effective.supportingEvidence.slice(0, 4),
          ]),
          uncertainty: uniqueLines([
            ...projected.uncertainty,
            ...effective.unresolvedQuestions.slice(0, 4),
          ]),
          competingPerspectives: uniqueLines([
            ...projected.competingPerspectives,
            ...effective.conflictingEvidence.slice(0, 4),
          ]),
          monitoringSignals: uniqueLines([
            ...(projected.monitoringSignals ?? []),
            ...effective.unresolvedQuestions.slice(0, 3),
          ]),
        },
      };
    }
  } else if (usable && !next.horizonNotes) {
    // Do not fabricate expertPredictions / forecasts from thin packets.
    next = {
      ...next,
      horizonNotes: {
        facts: effective.supportingEvidence.slice(0, 4),
        expertPredictions: [],
        aiAnalysis: [],
        competingPerspectives: effective.conflictingEvidence.slice(0, 4),
        uncertainty: effective.unresolvedQuestions.slice(0, 4),
        emergingTrends: [],
        structuralChanges: effective.historicalContext.slice(0, 3),
        competingScenarios: effective.conflictingEvidence.slice(0, 3),
        monitoringSignals: effective.unresolvedQuestions.slice(0, 4),
        forecasts: [],
      },
    };
  }

  // Briefing-visible synthesis: coherent packet-grounded narrative (not append-only).
  if (usable) {
    const briefingLift = liftBriefingFromPacket(next, effective);
    next = {
      ...next,
      whatHappened: briefingLift.whatHappened,
      whyItMatters: briefingLift.whyItMatters,
      implications: briefingLift.implications,
      headline: briefingLift.headline ?? next.headline,
      discoveryAngle: scrubDiscoveryAngle(next.discoveryAngle),
    };
    warnings.push(
      ...briefingLift.warnings,
      `RESEARCH_PACKET_CONSUMED:${effective.packetId}:${effective.coverageLabel}:${effective.sufficiency}`,
    );
  } else if (next.discoveryAngle) {
    next = { ...next, discoveryAngle: scrubDiscoveryAngle(next.discoveryAngle) };
  }

  // Re-project layers after horizon merge + briefing lift.
  next = {
    ...next,
    layers: projectStoryLayers(next, {
      packet: usable ? effective : null,
      story: opts?.story,
      prefs: opts?.prefs,
    }),
    warnings: uniqueLines(warnings),
  };

  let verification: ClaimVerificationWorkflowResult | undefined;
  if (opts?.runVerification !== false && usable) {
    verification = runClaimVerificationWorkflow({
      eventId: effective.eventId,
      packet: effective,
      claims: next.claims,
    });
    if (verification.materialUnsupported.length) {
      next = {
        ...next,
        warnings: uniqueLines([
          ...next.warnings,
          ...verification.materialUnsupported.map(
            (id) => `VERIFICATION_UNSUPPORTED:${id}`,
          ),
        ]),
      };
    }
  }

  return {
    analysis: next,
    verification,
    primaryDocumentCount,
    usedPacket: usable,
    warnings: next.warnings,
  };
}

function uniqueLines(lines: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of lines) {
    const t = line.trim();
    if (!t) continue;
    const key = t.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }
  return out;
}

/**
 * Deterministic briefing lift from a researched packet — used when LLM prompts
 * could not run or still paraphrase headlines. Never invents facts.
 * Phase 5: coherent synthesis (what / why / implications / headline) instead of
 * append-only Context:/Disagreement:/Watch: fragments.
 */
export function liftBriefingFromPacket(
  analysis: StoryAnalysis,
  packet: EvidencePacket,
): {
  whatHappened: string;
  whyItMatters: string;
  implications: string;
  headline?: string;
  warnings: string[];
} {
  const synth = synthesizeBriefingFromPacket(analysis, packet);
  // Keep legacy warning tags so existing DevPanel / tests still see lift signals.
  const legacyTags = synth.warnings.map((w) =>
    w.startsWith("BRIEFING_SYNTH:historical_context")
      ? "BRIEFING_LIFTED:historical_context"
      : w.startsWith("BRIEFING_SYNTH:supporting_evidence")
        ? "BRIEFING_LIFTED:supporting_evidence"
        : w.startsWith("BRIEFING_SYNTH:disagreement")
          ? "BRIEFING_LIFTED:conflicting_evidence"
          : w.startsWith("BRIEFING_SYNTH:watch_next")
            ? "BRIEFING_LIFTED:unresolved_question"
            : w,
  );
  return {
    whatHappened: synth.whatHappened,
    whyItMatters: synth.whyItMatters,
    implications: synth.implications,
    headline: synth.headline,
    warnings: legacyTags,
  };
}

const GENERIC_DISCOVERY_RE =
  /\b(sits outside breaking-news tempo|aggregators under-weight|outside the briefing core|concrete under-covered detail|curiosity,? not bait|overlooked stories? in the latest edition|verify evidence before treating as settled|offers an unfamiliar angle that counters a narrow news diet|shows constructive capacity outside the usual)\b/i;

function scrubDiscoveryAngle(
  angle: StoryAnalysis["discoveryAngle"],
): StoryAnalysis["discoveryAngle"] | undefined {
  if (!angle) return undefined;
  const whyRaw = sanitizeReaderProse(angle.whyOverlooked ?? "", 280);
  const curiosityRaw = sanitizeReaderProse(angle.curiosityHook ?? "", 240);
  const worldviewRaw = angle.worldviewExpansion
    ? sanitizeReaderProse(angle.worldviewExpansion, 240)
    : "";

  const whyOverlooked =
    !isEmptyDiscoverySection(whyRaw) &&
    !isUnsupportedCuriosityPrompt(whyRaw) &&
    !GENERIC_DISCOVERY_RE.test(whyRaw)
      ? whyRaw
      : undefined;
  const curiosityHook =
    !isUnsupportedCuriosityPrompt(curiosityRaw) &&
    !GENERIC_DISCOVERY_RE.test(curiosityRaw)
      ? curiosityRaw
      : undefined;
  const worldviewExpansion =
    !isEmptyDiscoverySection(worldviewRaw) &&
    !GENERIC_DISCOVERY_RE.test(worldviewRaw)
      ? worldviewRaw
      : undefined;

  // Suppress the whole block when nothing substantive remains — no generic fillers.
  if (!whyOverlooked && !curiosityHook && !worldviewExpansion) {
    return undefined;
  }

  return {
    // Keep required string fields, but leave unsupported ones empty so the UI
    // can suppress them — never invent generic curiosity / overlooked copy.
    whyOverlooked: whyOverlooked ?? "",
    curiosityHook: curiosityHook ?? "",
    positiveOrConstructive: angle.positiveOrConstructive,
    worldviewExpansion,
  };
}

/** Test helper — true when discovery scrub would drop generic fallback copy. */
export function isGenericDiscoveryCopy(text: string | undefined): boolean {
  if (!text?.trim()) return true;
  return (
    isEmptyDiscoverySection(text) ||
    isUnsupportedCuriosityPrompt(text) ||
    GENERIC_DISCOVERY_RE.test(text)
  );
}

/** @deprecated Prefer sanitizeReaderProse / stripPublisherPrefix from editorial-synthesis. */
export function stripPublisherPrefixLegacy(line: string): string {
  const idx = line.indexOf(": ");
  if (idx > 0 && idx < 48) return line.slice(idx + 2).trim();
  return line.trim();
}

export { deriveEditorialHeadline, sanitizeReaderProse };

export type FollowingPacketAssessment = {
  decision: ReturnType<typeof classifyNarrativeChange>;
  materialChangeKinds: MaterialChangeKind[];
  packetBacked: boolean;
  rationale: string;
};

/**
 * Following (§20): assess material change using packet deltas when present.
 * Preserves prior narrative knowledge; quiet repetitive coverage.
 */
export function assessFollowingFromPacket(
  knowledge: NarrativeKnowledge,
  candidate: NarrativeCandidate,
  packet: EvidencePacket | null | undefined,
  opts?: { quietRepetitive?: boolean },
): FollowingPacketAssessment {
  const enrichedCandidate: NarrativeCandidate = {
    ...candidate,
    evidenceNotes: [
      ...(candidate.evidenceNotes ?? []),
      ...((packet?.supportingEvidence ?? []).slice(0, 4)),
    ],
    contradictionNotes: [
      ...(candidate.contradictionNotes ?? []),
      ...((packet?.conflictingEvidence ?? []).slice(0, 4)),
    ],
    body: [
      candidate.body ?? "",
      ...(packet?.historicalContext ?? []).slice(0, 2),
      ...(packet?.unresolvedQuestions ?? []).slice(0, 2),
    ]
      .filter(Boolean)
      .join(" "),
  };

  const decision = classifyNarrativeChange(knowledge, enrichedCandidate, {
    quietRepetitive: opts?.quietRepetitive ?? true,
  });

  const kinds: MaterialChangeKind[] = [decision.changeKind];
  if ((packet?.conflictingEvidence.length ?? 0) > 0) {
    kinds.push("contradiction");
  }
  if ((packet?.supportingEvidence.length ?? 0) >= 2 && decision.changeKind === "repetitive_coverage") {
    // New corroborating evidence may still be material even if titles echo.
    kinds.push("new_corroboration");
  }

  const packetBacked = packetUsable(packet);
  const rationale = packetBacked
    ? `Packet ${packet!.packetId} (${packet!.sufficiency}): support=${packet!.supportingEvidence.length}, conflict=${packet!.conflictingEvidence.length}, unresolved=${packet!.unresolvedQuestions.length}.`
    : "No usable evidence packet — Following decision is lexical/heuristic only.";

  return {
    decision,
    materialChangeKinds: [...new Set(kinds)],
    packetBacked,
    rationale,
  };
}

const ALARMIST_RE =
  /\b(shocking|catastrophe|chaos|meltdown|destroy(?:s|ed)?|apocalypse|panic)\b/i;
const CONSTRUCTIVE_RE =
  /\b(breakthrough|open[- ]source|restoration|vaccine|peer[- ]reviewed|toolkit|conservation|achievement|milestone)\b/i;
const SCIENCE_RE =
  /\b(study|trial|arxiv|journal|genome|climate model|clinical)\b/i;

/**
 * Discovery (§21): worldview expansion scoring — constructive / overlooked /
 * scientific — same evidence standards; not alarming clickbait.
 */
export function scoreDiscoveryWorldview(input: {
  title: string;
  summary?: string;
  topics?: string[];
  packet?: EvidencePacket | null;
  discoveryAngle?: StoryAnalysis["discoveryAngle"];
}): {
  score: number;
  constructive: boolean;
  alarming: boolean;
  evidenceOk: boolean;
  worldviewExpansion: string;
  reasons: string[];
} {
  const hay = `${input.title} ${input.summary ?? ""} ${(input.topics ?? []).join(" ")}`;
  const alarming = ALARMIST_RE.test(hay);
  const constructive =
    Boolean(input.discoveryAngle?.positiveOrConstructive) || CONSTRUCTIVE_RE.test(hay);
  const scientific = SCIENCE_RE.test(hay) || (input.topics ?? []).some((t) =>
    /science|health|climate|technology/i.test(t),
  );

  const reasons: string[] = [];
  let score = 0.2;
  if (constructive) {
    score += 0.28;
    reasons.push("Constructive / progress-oriented framing.");
  }
  if (scientific) {
    score += 0.18;
    reasons.push("Scientific or technical development signal.");
  }
  if (alarming) {
    score -= 0.35;
    reasons.push("Alarmist lexicon — deprioritized for Discovery.");
  }
  if (input.discoveryAngle?.worldviewExpansion) {
    score += 0.15;
    reasons.push("Analyzer provided worldview-expansion note.");
  }

  const packet = input.packet;
  const evidenceOk =
    !packet ||
    packet.sufficiency === "sufficient" ||
    packet.sufficiency === "partial" ||
    packet.coverageLabel === "fixture" ||
    packet.supportingEvidence.length > 0 ||
    packet.documents.length > 0;

  if (packetUsable(packet)) {
    if (packet!.primarySourceCoverage) {
      score += 0.12;
      reasons.push("Primary-source coverage in packet.");
    }
    if (!evidenceOk) {
      score -= 0.2;
      reasons.push("Packet marked insufficient — Discovery still requires evidence standards.");
    }
  } else {
    reasons.push("No packet — Discovery angle must stay excerpt-honest.");
  }

  const worldviewExpansion =
    input.discoveryAngle?.worldviewExpansion?.trim() ||
    (constructive && scientific
      ? "Surfaces a constructive scientific or technical development outside the Briefing core."
      : constructive
        ? "Highlights a constructive development that may expand the user’s worldview."
        : scientific
          ? "Scientific/technical item outside established Briefing interests."
          : "Overlooked item relative to personal briefing weights — verify evidence before treating as settled.");

  return {
    score: Math.max(0, Math.min(1, score)),
    constructive,
    alarming,
    evidenceOk,
    worldviewExpansion,
    reasons,
  };
}

/**
 * Horizon honesty gate (§19): refuse to publish attributed expert forecasts
 * without grounding; prefer empty over fabricated.
 */
export function filterFabricatedHorizonForecasts(analysis: StoryAnalysis): StoryAnalysis {
  const notes = analysis.horizonNotes;
  if (!notes) return analysis;
  const forecasts = (notes.forecasts ?? []).filter((f) => {
    if (f.kind === "expert" || f.attribution === "expert") {
      return Boolean(f.sourceUrl || f.publisher);
    }
    return true;
  });
  const expertPredictions = (notes.expertPredictions ?? []).filter((line) => {
    // Keep only lines that look attributed in-text; drop bare invented expert claims.
    return /\b(according to|said|forecast by|analysts? at|IMF|OECD|Fed|IPCC)\b/i.test(line);
  });
  return {
    ...analysis,
    horizonNotes: {
      ...notes,
      forecasts,
      expertPredictions,
    },
  };
}
