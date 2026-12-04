/**
 * Strict JSON Schemas for Briefing Lab OpenAI Responses / Ollama format.
 * OpenAI strict mode requires every property key in `required`.
 */
import { toOpenAiStrictSchema } from "./analysis-json-schema.js";
import {
  LAB_BRIEFING_STORIES,
  LAB_DEFERRED_NEAR_MISS_MAX,
} from "@signal/domain";

const RESEARCH_OBJECTIVES = [
  "development",
  "historical_context",
  "competing_perspectives",
  "evidence_gaps",
  "primary_source",
] as const;

export const LAB_SLATE_OLLAMA_FORMAT = {
  type: "object",
  additionalProperties: false,
  required: ["selected", "deferred", "groups", "omissionsNote"],
  properties: {
    selected: {
      type: "array",
      maxItems: LAB_BRIEFING_STORIES.max,
      items: {
        type: "object",
        additionalProperties: false,
        required: [
          "id",
          "rank",
          "groupId",
          "theme",
          "whySelected",
          "personalVsGlobal",
          "researchObjectives",
        ],
        properties: {
          id: { type: "string", minLength: 1 },
          rank: { type: "integer", minimum: 1 },
          groupId: { type: "string" },
          theme: { type: "string" },
          whySelected: { type: "string", minLength: 1 },
          personalVsGlobal: {
            type: "string",
            enum: ["global", "personal", "both"],
          },
          researchObjectives: {
            type: "array",
            items: { type: "string", enum: [...RESEARCH_OBJECTIVES] },
          },
        },
      },
    },
    deferred: {
      type: "array",
      maxItems: LAB_DEFERRED_NEAR_MISS_MAX,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "reason"],
        properties: {
          id: { type: "string", minLength: 1 },
          reason: { type: "string", minLength: 1 },
        },
      },
    },
    groups: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "label", "memberIds"],
        properties: {
          id: { type: "string", minLength: 1 },
          label: { type: "string", minLength: 1 },
          memberIds: { type: "array", items: { type: "string" } },
        },
      },
    },
    omissionsNote: { type: "string" },
  },
} as const;

export const LAB_STORY_OLLAMA_FORMAT = {
  type: "object",
  additionalProperties: false,
  required: [
    "id",
    "rank",
    "headline",
    "facts",
    "interpretation",
    "uncertainty",
    "implications",
    "theme",
    "groupId",
    "whyIncluded",
    "sourcesUsed",
    "factualClaims",
    "citations",
    "packetId",
  ],
  properties: {
    id: { type: "string", minLength: 1 },
    rank: { type: "integer", minimum: 1 },
    headline: { type: "string", minLength: 1 },
    facts: { type: "string", minLength: 1 },
    interpretation: { type: "string", minLength: 1 },
    uncertainty: { type: "string" },
    implications: { type: "string", minLength: 1 },
    theme: { type: "string" },
    groupId: { type: "string" },
    whyIncluded: { type: "string" },
    sourcesUsed: { type: "array", items: { type: "string" } },
    factualClaims: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["text", "sourceIds"],
        properties: {
          text: { type: "string", minLength: 1 },
          sourceIds: { type: "array", items: { type: "string" } },
        },
      },
    },
    citations: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["label", "url"],
        properties: {
          label: { type: "string", minLength: 1 },
          url: { type: "string" },
        },
      },
    },
    packetId: { type: "string" },
  },
} as const;

export const LAB_EDITION_REVIEW_OLLAMA_FORMAT = {
  type: "object",
  additionalProperties: false,
  required: [
    "keptIds",
    "removed",
    "redundancyNotes",
    "balanceNotes",
    "coherenceNotes",
    "significanceNotes",
    "overallNote",
  ],
  properties: {
    keptIds: { type: "array", items: { type: "string" } },
    removed: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "reason"],
        properties: {
          id: { type: "string", minLength: 1 },
          reason: { type: "string", minLength: 1 },
        },
      },
    },
    redundancyNotes: { type: "array", items: { type: "string" } },
    balanceNotes: { type: "array", items: { type: "string" } },
    coherenceNotes: { type: "array", items: { type: "string" } },
    significanceNotes: { type: "array", items: { type: "string" } },
    overallNote: { type: "string" },
  },
} as const;

export const LAB_SLATE_OPENAI_FORMAT = toOpenAiStrictSchema(
  LAB_SLATE_OLLAMA_FORMAT as unknown as Record<string, unknown>,
);
export const LAB_STORY_OPENAI_FORMAT = toOpenAiStrictSchema(
  LAB_STORY_OLLAMA_FORMAT as unknown as Record<string, unknown>,
);
export const LAB_EDITION_REVIEW_OPENAI_FORMAT = toOpenAiStrictSchema(
  LAB_EDITION_REVIEW_OLLAMA_FORMAT as unknown as Record<string, unknown>,
);

export function labFormatSchemaForProvider(
  provider: string,
  kind: "slate" | "story" | "review",
): Record<string, unknown> {
  if (provider === "openai") {
    if (kind === "slate") return LAB_SLATE_OPENAI_FORMAT;
    if (kind === "story") return LAB_STORY_OPENAI_FORMAT;
    return LAB_EDITION_REVIEW_OPENAI_FORMAT;
  }
  if (kind === "slate") {
    return LAB_SLATE_OLLAMA_FORMAT as unknown as Record<string, unknown>;
  }
  if (kind === "story") {
    return LAB_STORY_OLLAMA_FORMAT as unknown as Record<string, unknown>;
  }
  return LAB_EDITION_REVIEW_OLLAMA_FORMAT as unknown as Record<string, unknown>;
}
