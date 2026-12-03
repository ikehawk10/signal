import {
  ChatMessageSchema,
  formatChatHistoryForPrompt,
  windowChatHistory,
  type ChatMessage,
  type Citation,
  type StoryAnalysis,
  filterGroundedCitations,
  sanitizeUntrustedText,
  wrapUntrustedContext,
} from "@signal/domain";
import {
  CHAT_REPLY_OLLAMA_FORMAT,
  CHAT_REPLY_OPENAI_FORMAT,
} from "./analysis-json-schema.js";
import { CHAT_PROMPT_VERSION, getLlmConfig } from "./config.js";
import { buildCompactChatSystem } from "./prompts.js";
import { commitValidatedCache, completeJson } from "./provider.js";

export interface StoryChatContext {
  clusterTitle: string;
  analysis: StoryAnalysis;
  sources: Array<{
    articleId: string;
    url: string;
    title: string;
    snippet: string;
    publisher: string;
  }>;
  history: ChatMessage[];
}

function id(): string {
  return `m_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function groundedFallback(
  ctx: StoryChatContext,
  cleanUser: string,
  now: string,
  note?: string,
): ChatMessage {
  const allowedUrls = ctx.sources.map((s) => s.url);
  const primary = ctx.sources[0];
  const quoteSpan = primary
    ? sanitizeUntrustedText(primary.snippet, 160, allowedUrls)
        .replace(/…+/g, "")
        .trim()
    : "";
  const citations: Citation[] = primary
    ? filterGroundedCitations(
        [
          {
            articleId: primary.articleId,
            url: primary.url,
            publisher: primary.publisher,
            title: primary.title,
            ...(quoteSpan ? { quoteSpan } : {}),
          },
        ],
        allowedUrls,
      )
    : [];
  const q = cleanUser.toLowerCase();
  const facts = ctx.analysis.claims.filter(
    (c) => c.label === "fact" || c.label === "claim",
  );
  const interpretations = ctx.analysis.claims.filter((c) =>
    ["interpretation", "opinion", "speculation", "prediction", "forecast"].includes(
      c.label,
    ),
  );
  const uncertain = (ctx.analysis.warnings ?? []).filter((w) =>
    /INSUFFICIENT_EVIDENCE|UNCERTAIN|NARRATIVE_GROUNDING/i.test(w),
  );
  let text: string;
  if (/verif|fact|interpret|claim|ground|support|evidence|uncertain|monitor/.test(q)) {
    text = [
      `Known vs interpretation for “${ctx.clusterTitle}” (from stored analysis only):`,
      "",
      "Closer to verified / sourced claims:",
      ...(facts.length
        ? facts.map((c) => `• [${c.label}] ${c.text}`)
        : ["• No fact-labeled claims stored."]),
      "",
      "Interpretation / forecast:",
      ...(interpretations.length
        ? interpretations.map((c) => `• [${c.label}] ${c.text}`)
        : ["• None explicitly labeled."]),
      "",
      `Implications / monitor: ${ctx.analysis.implications}`,
      ...(uncertain.length ? ["", "Uncertainty notes:", ...uncertain.map((u) => `• ${u}`)] : []),
      note ?? "",
    ]
      .filter(Boolean)
      .join("\n");
  } else {
    text = [
      `Based only on stored analysis for “${ctx.clusterTitle}”:`,
      ctx.analysis.whatHappened,
      "",
      `Why it matters: ${ctx.analysis.whyItMatters}`,
      `Implications: ${ctx.analysis.implications}`,
      ...(uncertain.length ? [`Open uncertainty: ${uncertain[0]}`] : []),
      note ?? "",
    ]
      .filter(Boolean)
      .join("\n");
  }
  return ChatMessageSchema.parse({
    id: id(),
    role: "assistant",
    text,
    citations,
    createdAt: now,
    modality: "text",
  });
}

/**
 * Grounded story Q&A. Uses configured provider; no silent heuristic when AI selected
 * unless SIGNAL_ALLOW_HEURISTIC_FALLBACK=true.
 */
export async function chatAboutStory(
  ctx: StoryChatContext,
  userText: string,
): Promise<ChatMessage> {
  const allowedUrls = ctx.sources.map((s) => s.url);
  const cleanUser = sanitizeUntrustedText(userText, 2000, []);
  const now = new Date().toISOString();
  const cfg = getLlmConfig();

  if (cfg.provider === "heuristic") {
    return groundedFallback(
      ctx,
      cleanUser,
      now,
      "(DEGRADED: heuristic chat — SIGNAL_LLM_PROVIDER=heuristic.)",
    );
  }

  const sourceBlock = ctx.sources
    .slice(0, 4)
    .map((s, i) =>
      wrapUntrustedContext(
        `s${i}`,
        JSON.stringify({
          url: s.url,
          publisher: s.publisher,
          title: s.title.slice(0, 120),
          snippet: s.snippet.slice(0, 200),
        }),
        allowedUrls,
      ),
    )
    .join("\n");

  // Memory limits live in @signal/domain — callers should pre-window; re-window here as a backstop.
  const historyBlock = formatChatHistoryForPrompt(
    windowChatHistory(ctx.history).forPrompt,
  );

  const completion = await completeJson({
    system: buildCompactChatSystem(),
    user: `Title: ${ctx.clusterTitle.slice(0, 160)}
Analysis: ${JSON.stringify({
      whatHappened: ctx.analysis.whatHappened.slice(0, 400),
      whyItMatters: ctx.analysis.whyItMatters.slice(0, 300),
      implications: ctx.analysis.implications.slice(0, 300),
      claims: ctx.analysis.claims.slice(0, 6),
      warnings: (ctx.analysis.warnings ?? [])
        .filter((w) => /INSUFFICIENT|UNCERTAIN|NARRATIVE_GROUNDING|DEGRADED|AI_INFERENCE/i.test(w))
        .slice(0, 4),
    })}
Sources:
${sourceBlock}
History:
${historyBlock}
User: ${cleanUser}
Answer in plain spoken prose. Label interpretation when you leave sourced facts.`,
    operation: "story_chat",
    promptVersion: CHAT_PROMPT_VERSION,
    formatSchema:
      cfg.provider === "openai"
        ? CHAT_REPLY_OPENAI_FORMAT
        : (CHAT_REPLY_OLLAMA_FORMAT as unknown as Record<string, unknown>),
    numPredict:
      cfg.provider === "openai"
        ? Math.min(cfg.openaiMaxOutputTokens, 768)
        : Math.min(Math.max(cfg.ollamaNumPredict, 400), 768),
    schemaName: "signal_chat_reply",
    acceptCached: (content) => {
      try {
        const p = JSON.parse(content) as { text?: unknown };
        return typeof p.text === "string" && p.text.trim().length > 0;
      } catch {
        return false;
      }
    },
  });

  if (!completion.content) {
    if (cfg.allowHeuristicFallback) {
      return groundedFallback(
        ctx,
        cleanUser,
        now,
        `EXPLICIT_HEURISTIC_FALLBACK after AI chat failure: ${completion.error}`,
      );
    }
    return ChatMessageSchema.parse({
      id: id(),
      role: "assistant",
      text: `AI chat unavailable (${completion.error ?? "provider error"}). Heuristic substitute was not applied. Retry when ${cfg.provider} is healthy.`,
      citations: [],
      createdAt: now,
      modality: "text",
    });
  }

  try {
    const parsed = JSON.parse(completion.content) as {
      text?: string;
      citationUrls?: string[];
    };
    if (typeof parsed.text !== "string" || !parsed.text.trim()) {
      throw new Error("chat text missing");
    }
    const urls = (parsed.citationUrls ?? []).filter((u) => allowedUrls.includes(u));
    const citations = filterGroundedCitations(
      ctx.sources
        .filter((s) => urls.includes(s.url))
        .map((s) => ({
          articleId: s.articleId,
          url: s.url,
          publisher: s.publisher,
          title: s.title,
        })),
      allowedUrls,
    );
    if (
      !completion.cacheHit &&
      completion.fingerprint &&
      completion.promptVersion
    ) {
      commitValidatedCache({
        fingerprint: completion.fingerprint,
        content: completion.content,
        provider: String(completion.provider),
        model: completion.model,
        promptVersion: completion.promptVersion,
      });
    }
    return ChatMessageSchema.parse({
      id: id(),
      role: "assistant",
      text: parsed.text || "No answer produced.",
      citations,
      createdAt: now,
      modality: "text",
    });
  } catch {
    if (cfg.allowHeuristicFallback) {
      return groundedFallback(ctx, cleanUser, now, "EXPLICIT_HEURISTIC_FALLBACK: invalid chat JSON.");
    }
    return ChatMessageSchema.parse({
      id: id(),
      role: "assistant",
      text: "AI chat returned invalid JSON. Heuristic substitute was not applied.",
      citations: [],
      createdAt: now,
      modality: "text",
    });
  }
}
