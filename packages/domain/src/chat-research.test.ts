import { describe, expect, it } from "vitest";
import { EvidencePacketSchema } from "./phase4/evidence-packet.js";
import { BudgetEnvelopeSchema } from "./phase4/cost-accounting.js";
import { StoryAnalysisSchema } from "./schemas.js";
import {
  planChatEvidenceAnswer,
  STORY_EXPLORATION_PROMPTS,
} from "./chat-research.js";

const analysis = StoryAnalysisSchema.parse({
  whatHappened: "Agency published guidance.",
  whyItMatters: "Compliance timelines shift.",
  implications: "Monitor rulemaking calendar.",
  claims: [
    {
      id: "c1",
      text: "Guidance published",
      label: "fact",
      citations: [
        {
          articleId: "a1",
          url: "https://example.gov/g",
          publisher: "Agency",
          title: "Guidance",
        },
      ],
    },
  ],
  framing: {
    tone: "neutral",
    emotionalLanguage: [],
    selectiveEmphasis: [],
    coverageDifferences: [],
    summary: "Neutral",
    confidence: "low",
    evidence: [],
  },
});

describe("planChatEvidenceAnswer", () => {
  it("answers from a sufficient packet", () => {
    const packet = EvidencePacketSchema.parse({
      packetId: "pkt-chat",
      eventId: "e1",
      createdAt: new Date().toISOString(),
      sufficiency: "sufficient",
      coverageLabel: "fully_researched",
      supportingEvidence: ["Section 2 sets a 90-day clock"],
      documents: [
        {
          id: "d1",
          url: "https://example.gov/g",
          title: "Guidance",
          publisher: "Agency",
          retrievedAt: new Date().toISOString(),
          sourceClass: "primary",
        },
      ],
      excerpts: [
        {
          id: "e1",
          sourceDocumentId: "d1",
          text: "90-day clock",
          retrievedAt: new Date().toISOString(),
        },
      ],
    });
    const plan = planChatEvidenceAnswer({
      analysis,
      packet,
      userText: "What is the strongest evidence?",
    });
    expect(plan.mode).toBe("packet");
    expect(plan.researchAuthorized).toBe(false);
    expect(plan.evidenceBlock).toMatch(/90-day/);
  });

  it("refuses invented research when budget disabled", () => {
    const plan = planChatEvidenceAnswer({
      analysis,
      packet: null,
      userText: "Can you dig deeper and find more evidence?",
      auth: {
        allowBoundedResearch: true,
        estimatedResearchUsd: 0.5,
        envelope: BudgetEnvelopeSchema.parse({ chatLimitUsd: 0 }),
      },
    });
    expect(plan.mode).toBe("insufficient");
    expect(plan.researchAuthorized).toBe(false);
    expect(plan.refusalReason).toMatch(/disabled|budget|opt-in/i);
  });

  it("authorizes zero-cost bounded research when opted in", () => {
    const plan = planChatEvidenceAnswer({
      analysis,
      packet: null,
      userText: "What might happen next — research more if needed",
      auth: {
        allowBoundedResearch: true,
        estimatedResearchUsd: 0,
        envelope: BudgetEnvelopeSchema.parse({}),
      },
    });
    expect(plan.mode).toBe("bounded_research");
    expect(plan.researchAuthorized).toBe(true);
  });

  it("exposes exploration prompts", () => {
    expect(STORY_EXPLORATION_PROMPTS.length).toBeGreaterThanOrEqual(6);
  });
});
