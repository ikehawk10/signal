import {
  ChatMessageSchema,
  type ChatMessage,
  type Citation,
  type StoryAnalysis,
  filterGroundedCitations,
  sanitizeUntrustedText,
  wrapUntrustedContext,
} from "@signal/domain";
import { completeJson } from "./provider.js";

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

/**
 * Grounded story Q&A. Voice-ready message schema (modality/audioUrl reserved).
 * No realtime voice pipeline.
 */
export async function chatAboutStory(
  ctx: StoryChatContext,
  userText: string,
): Promise<ChatMessage> {
  const allowedUrls = ctx.sources.map((s) => s.url);
  const cleanUser = sanitizeUntrustedText(userText, 2000, []);
  const now = new Date().toISOString();

  const groundedFallback = (): ChatMessage => {
    const primary = ctx.sources[0];
    const citations: Citation[] = primary
      ? filterGroundedCitations(
          [
            {
              articleId: primary.articleId,
              url: primary.url,
              publisher: primary.publisher,
              title: primary.title,
              quoteSpan: primary.snippet.slice(0, 160),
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
    let text: string;
    if (/verif|fact|interpret|claim|ground|support|evidence/.test(q)) {
      text = [
        `Verified vs interpretation for “${ctx.clusterTitle}” (from stored analysis only):`,
        "",
        "Closer to verified / sourced claims:",
        ...(facts.length
          ? facts.map(
              (c) =>
                `• [${c.label}] ${c.text}${c.supported === false ? " (citation weak/missing)" : ""}`,
            )
          : ["• No fact-labeled claims stored."]),
        "",
        "Interpretation / forecast (not established fact):",
        ...(interpretations.length
          ? interpretations.map((c) => `• [${c.label}] ${c.text}`)
          : ["• None explicitly labeled."]),
        "",
        ctx.analysis.evidenceIntegrity
          ? `Evidence integrity: ${ctx.analysis.evidenceIntegrity.groundedClaimCount} grounded, ${ctx.analysis.evidenceIntegrity.unsupportedClaimCount} unsupported; coverage=${ctx.analysis.evidenceIntegrity.coverageMode}.`
          : "",
        ctx.analysis.analysisMode === "heuristic"
          ? "(DEGRADED: heuristic grounding — no live LLM key.)"
          : "",
      ]
        .filter(Boolean)
        .join("\n");
    } else if (/fram|bias|lean|outlet|differ/.test(q)) {
      text = [
        `Framing for “${ctx.clusterTitle}”:`,
        ctx.analysis.framing.summary,
        ...ctx.analysis.framing.coverageDifferences.map(
          (d) => `• ${d.publisher}: ${d.emphasis}`,
        ),
        "Political lean ≠ reliability.",
        ctx.analysis.analysisMode === "heuristic"
          ? "(DEGRADED: heuristic grounding — no live LLM key.)"
          : "",
      ]
        .filter(Boolean)
        .join("\n");
    } else {
      text = [
        `Based only on the stored analysis for “${ctx.clusterTitle}”:`,
        ctx.analysis.whatHappened,
        "",
        `Why it matters: ${ctx.analysis.whyItMatters}`,
        "",
        "Ask about verified vs interpretation, framing differences, or implications for a sharper cut.",
        ctx.analysis.analysisMode === "heuristic"
          ? "(DEGRADED: heuristic grounding — no live LLM key.)"
          : "",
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
  };

  if (!process.env.OPENAI_API_KEY) {
    return groundedFallback();
  }

  const sourceBlock = ctx.sources
    .map((s, i) =>
      wrapUntrustedContext(
        `s${i}`,
        JSON.stringify({
          url: s.url,
          publisher: s.publisher,
          title: s.title,
          snippet: s.snippet,
        }),
        allowedUrls,
      ),
    )
    .join("\n");

  const historyBlock = ctx.history
    .slice(-8)
    .map((m) => `${m.role}: ${m.text}`)
    .join("\n");

  const completion = await completeJson({
    system: `You answer questions about one Signal story cluster. Use only provided analysis and sources. Cite allowlisted URLs. Never invent. Return JSON { "text": string, "citationUrls": string[] }.`,
    user: `Title: ${ctx.clusterTitle}
Analysis: ${JSON.stringify({
      whatHappened: ctx.analysis.whatHappened,
      whyItMatters: ctx.analysis.whyItMatters,
      implications: ctx.analysis.implications,
      claims: ctx.analysis.claims,
    })}
Sources:
${sourceBlock}
History:
${historyBlock}
User: ${cleanUser}`,
    operation: "story_chat",
  });

  if (!completion.content) return groundedFallback();
  try {
    const parsed = JSON.parse(completion.content) as {
      text?: string;
      citationUrls?: string[];
    };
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
    return ChatMessageSchema.parse({
      id: id(),
      role: "assistant",
      text: parsed.text || groundedFallback().text,
      citations,
      createdAt: now,
      modality: "text",
    });
  } catch {
    return groundedFallback();
  }
}
