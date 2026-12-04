/**
 * Phase 4 Agent 4 — conversational exploration over evidence packets (§22).
 * Answer from packet when sufficient; otherwise bounded research under chat budget
 * or explicit insufficiency. Preserve provenance; never invent facts.
 */

import type { EvidencePacket } from "./phase4/evidence-packet.js";
import {
  assertStageBudget,
  DEFAULT_BUDGET_ENVELOPE,
  type BudgetEnvelope,
} from "./phase4/cost-accounting.js";
import type { StoryAnalysis } from "./schemas.js";
import { buildBoundedChatContext } from "./chat-memory.js";
import { projectStoryLayers } from "./story-layers.js";

export type ChatResearchAuthorization = {
  /** Founder/user opt-in for on-demand research during chat. */
  allowBoundedResearch: boolean;
  envelope?: BudgetEnvelope;
  /** Spend already attributed to the chat stage. */
  chatSpentUsd?: number;
  /** Estimated cost of the proposed bounded research op. */
  estimatedResearchUsd?: number;
};

export type ChatEvidenceAnswerPlan = {
  mode: "packet" | "analysis_only" | "bounded_research" | "insufficient";
  systemGuidance: string;
  evidenceBlock: string;
  layersBlock: string;
  provenanceNotes: string[];
  researchAuthorized: boolean;
  refusalReason?: string;
};

function packetSufficient(packet: EvidencePacket | null | undefined): boolean {
  if (!packet) return false;
  if (packet.sufficiency === "sufficient" || packet.sufficiency === "partial") {
    return (
      packet.documents.length > 0 ||
      packet.excerpts.length > 0 ||
      packet.supportingEvidence.length > 0
    );
  }
  return (
    packet.coverageLabel === "fixture" &&
    (packet.supportingEvidence.length > 0 || packet.excerpts.length > 0)
  );
}

/**
 * Compact trusted packet block for chat / story-analysis prompts.
 * Never invents fields — only projects what the packet already contains.
 */
export function formatEvidencePacketForPrompt(packet: EvidencePacket): string {
  const primaryIds = new Set(
    packet.documents.filter((d) => d.sourceClass === "primary").map((d) => d.id),
  );
  return JSON.stringify(
    {
      packetId: packet.packetId,
      sufficiency: packet.sufficiency,
      coverageLabel: packet.coverageLabel,
      primarySourceCoverage: packet.primarySourceCoverage,
      independentSourceCount: packet.independentSourceCount,
      independenceNotes: (packet.independenceNotes ?? []).slice(0, 3),
      researchObjectives: (packet.researchObjectives ?? []).slice(0, 6),
      supportingEvidence: packet.supportingEvidence.slice(0, 6),
      conflictingEvidence: packet.conflictingEvidence.slice(0, 4),
      historicalContext: packet.historicalContext.slice(0, 4),
      unresolvedQuestions: packet.unresolvedQuestions.slice(0, 4),
      statistics: packet.statistics.slice(0, 4),
      // Quality over quantity: prefer primary + independent docs; note sourceClass.
      documents: packet.documents.slice(0, 6).map((d) => ({
        id: d.id,
        url: d.url,
        publisher: d.publisher,
        title: d.title.slice(0, 120),
        sourceClass: d.sourceClass,
        independenceGroup: d.independenceGroup,
      })),
      excerpts: packet.excerpts.slice(0, 6).map((e) => ({
        id: e.id,
        // Longer primary excerpts — research paid for them.
        text: e.text.slice(0, primaryIds.has(e.sourceDocumentId) ? 480 : 280),
        sourceDocumentId: e.sourceDocumentId,
        primary: primaryIds.has(e.sourceDocumentId),
      })),
      editorialGuidance:
        "Synthesize a coherent narrative. Do not paste publisher-prefixed excerpts, Markdown tables, or duplicated sentences. Prefer evidence quality (primary/independent) over document count.",
    },
    null,
    0,
  );
}

/** @deprecated Prefer formatEvidencePacketForPrompt — kept as alias for chat call sites. */
function formatPacketBlock(packet: EvidencePacket): string {
  return formatEvidencePacketForPrompt(packet);
}

/**
 * Decide how chat should answer: packet-first, analysis-only, bounded research, or refuse.
 */
export function planChatEvidenceAnswer(input: {
  analysis: StoryAnalysis;
  packet?: EvidencePacket | null;
  userText: string;
  history?: Array<{ role: string; text: string }>;
  narrativeContinuity?: string;
  auth?: ChatResearchAuthorization;
}): ChatEvidenceAnswerPlan {
  const layers = input.analysis.layers ?? projectStoryLayers(input.analysis, {
    packet: input.packet,
  });
  const layersBlock = JSON.stringify(
    {
      development: layers.development.slice(0, 400),
      significance: layers.significance.slice(0, 300),
      context: layers.context.slice(0, 4),
      evidence: layers.evidence.slice(0, 6),
      disagreement: layers.disagreement.slice(0, 4),
      implications: layers.implications.slice(0, 300),
      watch: layers.watch.slice(0, 4),
      personalRelevance: layers.personalRelevance,
      evidenceSufficiency: layers.evidenceSufficiency,
    },
    null,
    0,
  );

  const bounded = buildBoundedChatContext({
    messages: input.history ?? [],
    narrativeContinuity: input.narrativeContinuity ?? input.analysis.narrativeContinuity,
    newEvidenceNotes: input.packet?.supportingEvidence?.slice(0, 3),
  });

  const provenanceNotes = [
    bounded.continuity,
    bounded.evidence,
    input.packet
      ? `Evidence packet ${input.packet.packetId} · ${input.packet.coverageLabel} · sufficiency=${input.packet.sufficiency}`
      : "No evidence packet attached to this chat turn.",
  ].filter(Boolean);

  if (packetSufficient(input.packet)) {
    return {
      mode: "packet",
      systemGuidance:
        "Answer from the evidence packet and stored analysis. Distinguish established evidence, attributed primary statements, and interpretation. Never invent experts or statistics.",
      evidenceBlock: formatPacketBlock(input.packet!),
      layersBlock,
      provenanceNotes,
      researchAuthorized: false,
    };
  }

  const wantsMore =
    /\b(more evidence|research|dig deeper|what else|find (?:out|sources)|verify further|need more)\b/i.test(
      input.userText,
    ) ||
    /\b(what might happen next|strongest evidence|critics say|change your assessment)\b/i.test(
      input.userText,
    );

  const auth = input.auth;
  if (wantsMore && auth?.allowBoundedResearch) {
    const envelope = auth.envelope ?? DEFAULT_BUDGET_ENVELOPE;
    const estimated = auth.estimatedResearchUsd ?? 0;
    const gate = assertStageBudget({
      stage: "chat",
      estimatedUsd: estimated,
      envelope,
      spentUsd: auth.chatSpentUsd ?? 0,
    });
    if (!gate.ok) {
      return {
        mode: "insufficient",
        systemGuidance:
          "Tell the user that additional research is required but the chat research budget is unavailable. Do not invent evidence.",
        evidenceBlock: input.packet ? formatPacketBlock(input.packet) : "{}",
        layersBlock,
        provenanceNotes: [
          ...provenanceNotes,
          `RESEARCH_REFUSED:${gate.code}:${gate.reason}`,
        ],
        researchAuthorized: false,
        refusalReason: gate.reason,
      };
    }
    if (estimated === 0 && !envelope.chatLimitUsd && !envelope.searchEnabled) {
      // Authorized path with zero-dollar fixture/local research only.
      return {
        mode: "bounded_research",
        systemGuidance:
          "Bounded zero-cost research authorized (fixtures/local only). If no new evidence arrives, say so explicitly. Do not call paid APIs.",
        evidenceBlock: input.packet ? formatPacketBlock(input.packet) : "{}",
        layersBlock,
        provenanceNotes: [
          ...provenanceNotes,
          "BOUNDED_RESEARCH:authorized_zero_cost",
        ],
        researchAuthorized: true,
      };
    }
    return {
      mode: "bounded_research",
      systemGuidance:
        "Bounded budget-authorized research may run. Incorporate only returned evidence; label uncertainty; preserve prior chat provenance.",
      evidenceBlock: input.packet ? formatPacketBlock(input.packet) : "{}",
      layersBlock,
      provenanceNotes: [
        ...provenanceNotes,
        `BOUNDED_RESEARCH:authorized estimatedUsd=${estimated}`,
      ],
      researchAuthorized: true,
    };
  }

  if (!input.packet || input.packet.sufficiency === "insufficient") {
    return {
      mode: wantsMore ? "insufficient" : "analysis_only",
      systemGuidance: wantsMore
        ? "More evidence is required. State that explicitly. Do not invent historical context or expert quotes. Offer that bounded research needs authorization/budget."
        : "Answer only from stored story analysis and allowlisted sources. If evidence is thin, say so.",
      evidenceBlock: input.packet ? formatPacketBlock(input.packet) : "{}",
      layersBlock,
      provenanceNotes: [
        ...provenanceNotes,
        wantsMore
          ? "INSUFFICIENT_EVIDENCE:user_requested_more_without_usable_packet"
          : "ANALYSIS_ONLY",
      ],
      researchAuthorized: false,
      refusalReason: wantsMore
        ? "Additional evidence required; bounded research not authorized or packet empty."
        : undefined,
    };
  }

  return {
    mode: "analysis_only",
    systemGuidance:
      "Answer from stored analysis and the attached (partial) packet. Label gaps. Never invent.",
    evidenceBlock: formatPacketBlock(input.packet),
    layersBlock,
    provenanceNotes,
    researchAuthorized: false,
  };
}

/** Suggested user questions for story exploration UX. */
export const STORY_EXPLORATION_PROMPTS = [
  "How did we get here?",
  "What is the strongest evidence?",
  "What do critics say?",
  "What does this mean for the economy?",
  "What might happen next?",
  "What would change your assessment?",
] as const;
