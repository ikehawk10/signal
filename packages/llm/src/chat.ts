import {
  ChatMessageSchema,
  formatChatHistoryForPrompt,
  planChatEvidenceAnswer,
  windowChatHistory,
  type ChatMessage,
  type ChatResearchAuthorization,
  type Citation,
  type EvidencePacket,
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
import { buildCompactChatSystem, buildPacketAwareChatSystem } from "./prompts.js";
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
  /** Phase 4 persistent evidence packet when available. */
  evidencePacket?: EvidencePacket | null;
  /** Bounded research authorization for chat stage. */
  researchAuth?: ChatResearchAuthorization;
  narrativeContinuity?: string;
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
  const plan = planChatEvidenceAnswer({
    analysis: ctx.analysis,
    packet: ctx.evidencePacket,
    userText: cleanUser,
    history: ctx.history,
    narrativeContinuity: ctx.narrativeContinuity,
    auth: ctx.researchAuth,
  });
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
  const packetSupport = ctx.evidencePacket?.supportingEvidence?.slice(0, 3) ?? [];
  const packetConflict = ctx.evidencePacket?.conflictingEvidence?.slice(0, 2) ?? [];
  let text: string;
  if (plan.mode === "insufficient") {
    text = [
      `More evidence is required to answer fully for “${ctx.clusterTitle}”.`,
      plan.refusalReason ??
        "No usable evidence packet and bounded research is not authorized for this turn.",
      `What we can say from stored analysis: ${ctx.analysis.whatHappened}`,
      note ?? "",
    ]
      .filter(Boolean)
      .join("\n");
  } else if (/verif|fact|interpret|claim|ground|support|evidence|uncertain|monitor|critics|strongest/.test(q)) {
    text = [
      `Known vs interpretation for “${ctx.clusterTitle}” (mode=${plan.mode}):`,
      "",
      "Closer to verified / sourced claims:",
      ...(facts.length
        ? facts.map((c) => `• [${c.label}] ${c.text}`)
        : ["• No fact-labeled claims stored."]),
      ...(packetSupport.length
        ? ["", "Evidence packet support:", ...packetSupport.map((l) => `• ${l}`)]
        : []),
      ...(packetConflict.length
        ? ["", "Conflicting evidence:", ...packetConflict.map((l) => `• ${l}`)]
        : []),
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
      `Based on stored analysis${plan.mode === "packet" ? " + evidence packet" : ""} for “${ctx.clusterTitle}”:`,
      ctx.analysis.whatHappened,
      "",
      `Why it matters: ${ctx.analysis.whyItMatters}`,
      `Implications: ${ctx.analysis.implications}`,
      ...(packetSupport.length ? [`Packet evidence: ${packetSupport[0]}`] : []),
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

  const plan = planChatEvidenceAnswer({
    analysis: ctx.analysis,
    packet: ctx.evidencePacket,
    userText: cleanUser,
    history: ctx.history,
    narrativeContinuity: ctx.narrativeContinuity,
    auth: ctx.researchAuth,
  });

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

  const packetUrls = (ctx.evidencePacket?.documents ?? [])
    .map((d) => d.url)
    .filter((u) => /^https?:\/\//i.test(u));
  const allowlist = [...new Set([...allowedUrls, ...packetUrls])];

  const completion = await completeJson({
    system: buildPacketAwareChatSystem(plan.systemGuidance),
    user: `Title: ${ctx.clusterTitle.slice(0, 160)}
AnswerMode: ${plan.mode}
Layers: ${plan.layersBlock}
EvidencePacket: ${plan.evidenceBlock}
Provenance: ${plan.provenanceNotes.join(" | ") || "n/a"}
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
    const urls = (parsed.citationUrls ?? []).filter((u) => allowlist.includes(u));
    const fromSources = ctx.sources
      .filter((s) => urls.includes(s.url))
      .map((s) => ({
        articleId: s.articleId,
        url: s.url,
        publisher: s.publisher,
        title: s.title,
      }));
    const fromPacket = (ctx.evidencePacket?.documents ?? [])
      .filter((d) => urls.includes(d.url))
      .map((d) => ({
        articleId: d.id,
        url: d.url,
        publisher: d.publisher,
        title: d.title,
      }));
    const citations = filterGroundedCitations(
      [...fromSources, ...fromPacket],
      allowlist,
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
