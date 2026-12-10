/**
 * Dedicated LLM journalist for V3 — authorized live / unpaid model path.
 * Offline STRUCTURAL tests use createStructuralJournalist via explicit override.
 */
import {
  LabV3StoryDraftSchema,
  type LabV3EvidenceDossier,
  type LabV3ResearchBrief,
  type LabV3StoryDraft,
} from "@signal/domain";
import { completeJson, type LlmCallResult } from "../provider.js";
import { LAB_V3_PROMPT_VERSION } from "./constants.js";
import {
  buildLabV3JournalistPrompts,
  citableDossierDocIds,
  type LabV3Journalist,
} from "./journalist.js";

const JOURNALIST_FORMAT = {
  type: "object",
  additionalProperties: false,
  required: [
    "headline",
    "headlineRewritten",
    "body",
    "uncertaintyNotes",
    "claims",
    "narrowedScope",
  ],
  properties: {
    headline: { type: "string" },
    headlineRewritten: { type: "boolean" },
    body: { type: "string" },
    uncertaintyNotes: { type: "array", items: { type: "string" } },
    claims: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "text", "consequential", "sourceIds", "uncertain"],
        properties: {
          id: { type: "string" },
          text: { type: "string" },
          consequential: { type: "boolean" },
          sourceIds: { type: "array", items: { type: "string" } },
          uncertain: { type: "boolean" },
        },
      },
    },
    narrowedScope: { type: "boolean" },
  },
} as const;

export type CreateLlmJournalistOptions = {
  cacheOnly?: boolean;
  completeJsonImpl?: typeof completeJson;
  onCall?: (info: { result: LlmCallResult }) => void;
  reserveInference?: (input: {
    system: string;
    user: string;
    formatSchema: Record<string, unknown>;
    numPredict: number;
    label: string;
  }) => number;
  releaseInference?: (amount: number) => void;
};

export function createLlmJournalist(
  opts?: CreateLlmJournalistOptions,
): LabV3Journalist {
  const invoke = opts?.completeJsonImpl ?? completeJson;
  return async ({
    brief,
    dossier,
  }: {
    brief: LabV3ResearchBrief;
    dossier: LabV3EvidenceDossier;
  }): Promise<LabV3StoryDraft> => {
    const prompts = buildLabV3JournalistPrompts({ brief, dossier });
    // Provenance-gated: candidate_snippet ids are never citation-eligible.
    const allowed = [...citableDossierDocIds(dossier)];
    const user = `${prompts.user}\n\nAllowed sourceIds ONLY (extracted/intaken/fixture provenance): ${allowed.join(", ") || "(none)"}. Never cite candidate_snippet ids. Every consequential claim must cite allowed dossier ids. Uncertainty notes are not evidence.`;

    let reserved = 0;
    if (opts?.reserveInference) {
      reserved = opts.reserveInference({
        system: prompts.system,
        user,
        formatSchema: JOURNALIST_FORMAT as unknown as Record<string, unknown>,
        numPredict: 1200,
        label: `lab_v3_journalist:${brief.storyId}`,
      });
    }
    let result: LlmCallResult;
    try {
      result = await invoke({
        system: prompts.system,
        user,
        operation: "lab_v3_journalist",
        promptVersion: LAB_V3_PROMPT_VERSION,
        formatSchema: JOURNALIST_FORMAT as unknown as Record<string, unknown>,
        numPredict: 1200,
        schemaName: "lab_v3_journalist",
        cacheOnly: opts?.cacheOnly,
      });
    } finally {
      if (reserved > 0) opts?.releaseInference?.(reserved);
    }
    opts?.onCall?.({ result });
    if (!result.content) {
      throw new Error(
        `v3_journalist_empty:${result.error ?? result.failureClass ?? "no_content"}`,
      );
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(result.content);
    } catch {
      throw new Error("v3_journalist_invalid_json");
    }
    const draft = LabV3StoryDraftSchema.parse(parsed);
    // Drop invented source ids at the boundary.
    draft.claims = draft.claims.map((c) => ({
      ...c,
      sourceIds: c.sourceIds.filter((id) => allowed.includes(id)),
    }));
    return LabV3StoryDraftSchema.parse(draft);
  };
}
