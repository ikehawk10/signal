/**
 * Optional unpaid local journalist via Ollama (editorial-eval path, not STRUCTURAL tests).
 * Never used for CI assertions of editorial quality.
 */
import {
  LabV3StoryDraftSchema,
  type LabV3EvidenceDossier,
  type LabV3ResearchBrief,
  type LabV3StoryDraft,
} from "@signal/domain";
import { getLlmConfig } from "../config.js";
import { checkOllamaHealth, ollamaChatJson } from "../ollama.js";
import { buildLabV3JournalistPrompts, type LabV3Journalist } from "./journalist.js";

export async function createOllamaLabV3Journalist(opts?: {
  model?: string;
  timeoutMs?: number;
}): Promise<{
  feasible: boolean;
  reason?: string;
  model?: string;
  journalist?: LabV3Journalist;
}> {
  const cfg = getLlmConfig();
  const model = opts?.model ?? cfg.ollamaModel;
  const health = await checkOllamaHealth({
    ...cfg,
    ollamaModel: model,
    ollamaTimeoutMs: opts?.timeoutMs ?? cfg.ollamaTimeoutMs,
  });
  if (!health.ok) {
    return {
      feasible: false,
      reason: health.error ?? "ollama_unreachable",
      model,
    };
  }
  if (!health.modelAvailable) {
    return {
      feasible: false,
      reason: `model_unavailable:${model};installed=${health.models.join(",")}`,
      model,
    };
  }

  const journalist: LabV3Journalist = async ({ brief, dossier }) => {
    const prompts = buildLabV3JournalistPrompts({ brief, dossier });
    const ids = dossier.documents.map((d) => d.id);
    const result = await ollamaChatJson({
      system: prompts.system,
      user: `${prompts.user}\n\nAllowed sourceIds ONLY: ${ids.join(", ")}. Return the exact JSON keys requested.`,
      cfg: {
        ...cfg,
        ollamaModel: model,
        ollamaTimeoutMs: opts?.timeoutMs ?? Math.max(cfg.ollamaTimeoutMs, 90_000),
      },
      numPredict: 1200,
      formatSchema: {
        type: "object",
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
      },
    });
    if (!result.content) {
      throw new Error(`ollama_journalist_empty:${result.error ?? "no_content"}`);
    }
    const parsed = normalizeDraftJson(extractJsonObject(result.content), ids);
    return LabV3StoryDraftSchema.parse(parsed);
  };

  return { feasible: true, model, journalist };
}

function extractJsonObject(text: string): Record<string, unknown> {
  const trimmed = text.trim();
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fence?.[1]?.trim() ?? trimmed;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start < 0 || end <= start) {
    throw new Error("ollama_journalist_no_json");
  }
  return JSON.parse(candidate.slice(start, end + 1)) as Record<string, unknown>;
}

/** Best-effort coerce of small-model JSON into LabV3StoryDraft fields. */
function normalizeDraftJson(
  parsed: Record<string, unknown>,
  allowedSourceIds: string[],
): Record<string, unknown> {
  const nested =
    parsed.draft && typeof parsed.draft === "object"
      ? (parsed.draft as Record<string, unknown>)
      : parsed.article && typeof parsed.article === "object"
        ? (parsed.article as Record<string, unknown>)
        : parsed;
  const headline =
    (typeof nested.headline === "string" && nested.headline) ||
    (typeof nested.title === "string" && nested.title) ||
    "";
  const body =
    (typeof nested.body === "string" && nested.body) ||
    (typeof nested.article === "string" && nested.article) ||
    (typeof nested.text === "string" && nested.text) ||
    "";
  const claimsRaw = Array.isArray(nested.claims) ? nested.claims : [];
  const claims = claimsRaw.map((c, i) => {
    const row = (c && typeof c === "object" ? c : {}) as Record<string, unknown>;
    const sourceIds = Array.isArray(row.sourceIds)
      ? (row.sourceIds as unknown[]).map(String).filter((id) => allowedSourceIds.includes(id))
      : [];
    return {
      id: String(row.id ?? `c_${i}`),
      text: String(row.text ?? ""),
      consequential: row.consequential !== false,
      sourceIds:
        sourceIds.length > 0
          ? sourceIds
          : allowedSourceIds.slice(0, 1),
      uncertain: Boolean(row.uncertain),
    };
  });
  return {
    headline,
    headlineRewritten: Boolean(nested.headlineRewritten ?? true),
    body,
    uncertaintyNotes: Array.isArray(nested.uncertaintyNotes)
      ? nested.uncertaintyNotes.map(String)
      : [],
    claims,
    narrowedScope: Boolean(nested.narrowedScope ?? true),
  };
}

/** Convenience for scripts that only need a draft from a frozen dossier. */
export async function runOllamaJournalistOnDossier(input: {
  brief: LabV3ResearchBrief;
  dossier: LabV3EvidenceDossier;
  model?: string;
}): Promise<{
  feasible: boolean;
  reason?: string;
  model?: string;
  draft?: LabV3StoryDraft;
  error?: string;
}> {
  const created = await createOllamaLabV3Journalist({ model: input.model });
  if (!created.feasible || !created.journalist) {
    return {
      feasible: false,
      reason: created.reason,
      model: created.model,
    };
  }
  try {
    const draft = await created.journalist({
      brief: input.brief,
      dossier: input.dossier,
    });
    return { feasible: true, model: created.model, draft };
  } catch (err) {
    return {
      feasible: true,
      model: created.model,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
