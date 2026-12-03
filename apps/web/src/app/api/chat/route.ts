import { NextResponse } from "next/server";
import { getDb, schema } from "@signal/db";
import {
  CHAT_MEMORY_MAX_PERSISTED,
  EvidencePacketSchema,
  windowChatHistory,
  type ChatMessage,
  type EvidencePacket,
} from "@signal/domain";
import { chatAboutStory } from "@signal/llm";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import {
  getChatMessages,
  getOrCreateStoryChat,
  getOwner,
  getStory,
} from "@/lib/data";

async function loadEvidencePacketForCluster(
  clusterId: string,
  durableEventKey?: string | null,
): Promise<EvidencePacket | null> {
  try {
    const db = await getDb();
    const byCluster = await db
      .select()
      .from(schema.evidencePackets)
      .where(eq(schema.evidencePackets.clusterId, clusterId))
      .orderBy(desc(schema.evidencePackets.createdAt))
      .limit(1);
    if (byCluster[0]?.packetJson) {
      const parsed = EvidencePacketSchema.safeParse(byCluster[0].packetJson);
      if (parsed.success) return parsed.data;
    }
    // Research cache keys on durable event identity (not ephemeral cluster UUID).
    const eventKeys = [durableEventKey, clusterId].filter(
      (k): k is string => Boolean(k),
    );
    for (const eventId of eventKeys) {
      const byEvent = await db
        .select()
        .from(schema.evidencePackets)
        .where(eq(schema.evidencePackets.eventId, eventId))
        .orderBy(desc(schema.evidencePackets.createdAt))
        .limit(1);
      if (!byEvent[0]?.packetJson) continue;
      const parsed = EvidencePacketSchema.safeParse(byEvent[0].packetJson);
      if (parsed.success) return parsed.data;
    }
    return null;
  } catch {
    return null;
  }
}

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const clusterId = url.searchParams.get("clusterId");
  if (!clusterId) {
    return NextResponse.json({ error: "clusterId required" }, { status: 400 });
  }
  const story = await getStory(clusterId);
  const chat = await getOrCreateStoryChat(clusterId, {
    narrativeId: story?.cluster.narrativeId,
    stableStoryKey: story?.cluster.stableKey,
  });
  const messages = await getChatMessages(chat.id);
  return NextResponse.json({
    chatId: chat.id,
    messages: messages.map((m) => ({
      id: m.id,
      role: m.role,
      text: m.text,
      citations: m.citationsJson,
      createdAt: m.createdAt.toISOString(),
      modality: m.modality,
      audioUrl: m.audioUrl ?? undefined,
    })),
    memory: {
      maxPersisted: CHAT_MEMORY_MAX_PERSISTED,
      count: messages.length,
    },
  });
}

export async function POST(req: Request) {
  const body = (await req.json()) as { clusterId?: string; text?: string };
  if (!body.clusterId || !body.text?.trim()) {
    return NextResponse.json(
      { error: "clusterId and text required" },
      { status: 400 },
    );
  }
  const user = await getOwner();
  if (!user) {
    return NextResponse.json({ error: "No user" }, { status: 401 });
  }
  const story = await getStory(body.clusterId);
  if (!story?.analysis) {
    return NextResponse.json({ error: "Story not found" }, { status: 404 });
  }

  const chat = await getOrCreateStoryChat(body.clusterId, {
    narrativeId: story.cluster.narrativeId,
    stableStoryKey: story.cluster.stableKey,
  });
  const historyRows = await getChatMessages(chat.id);
  const history: ChatMessage[] = historyRows.map((m) => ({
    id: m.id,
    role: m.role as ChatMessage["role"],
    text: m.text,
    citations: (m.citationsJson as ChatMessage["citations"]) ?? [],
    createdAt: m.createdAt.toISOString(),
    modality: (m.modality as ChatMessage["modality"]) ?? "text",
    audioUrl: m.audioUrl ?? undefined,
  }));

  const db = await getDb();
  const userMsg = {
    id: `u_${Date.now()}`,
    role: "user" as const,
    text: body.text.trim(),
    citations: [],
    createdAt: new Date().toISOString(),
    modality: "text" as const,
  };
  await db.insert(schema.chatMessages).values({
    chatId: chat.id,
    role: "user",
    text: userMsg.text,
    citationsJson: [],
    modality: "text",
  });

  // Bound prompt context — persistence prune runs after the turn.
  const windowed = windowChatHistory([...history, userMsg]);

  const sig = (story.cluster.significanceJson ?? {}) as {
    durableEventKey?: string;
  };
  const evidencePacket = await loadEvidencePacketForCluster(
    body.clusterId,
    sig.durableEventKey || story.cluster.stableKey,
  );
  const assistant = await chatAboutStory(
    {
      clusterTitle: story.cluster.canonicalTitle,
      analysis: story.analysis,
      sources: story.articles.map((a) => ({
        articleId: a.id,
        url: a.url,
        title: a.title,
        snippet: a.snippet,
        publisher: a.publisher,
      })),
      history: windowed.forPrompt,
      evidencePacket,
      narrativeContinuity: story.analysis.narrativeContinuity,
      // Paid chat research stays off unless founder raises chatLimitUsd.
      researchAuth: {
        allowBoundedResearch: process.env.SIGNAL_CHAT_RESEARCH === "1",
        estimatedResearchUsd: 0,
      },
    },
    body.text.trim(),
  );

  await db.insert(schema.chatMessages).values({
    chatId: chat.id,
    role: assistant.role,
    text: assistant.text,
    citationsJson: assistant.citations,
    modality: assistant.modality,
    audioUrl: assistant.audioUrl,
  });

  // Prune oldest rows beyond CHAT_MEMORY_MAX_PERSISTED (keep newest).
  const allRows = await db
    .select({ id: schema.chatMessages.id })
    .from(schema.chatMessages)
    .where(eq(schema.chatMessages.chatId, chat.id))
    .orderBy(asc(schema.chatMessages.createdAt));
  if (allRows.length > CHAT_MEMORY_MAX_PERSISTED) {
    const overflowIds = allRows
      .slice(0, allRows.length - CHAT_MEMORY_MAX_PERSISTED)
      .map((r) => r.id);
    await db
      .delete(schema.chatMessages)
      .where(
        and(
          eq(schema.chatMessages.chatId, chat.id),
          inArray(schema.chatMessages.id, overflowIds),
        ),
      );
  }

  await db
    .update(schema.storyChats)
    .set({ updatedAt: new Date() })
    .where(eq(schema.storyChats.id, chat.id));

  return NextResponse.json({
    user: userMsg,
    assistant,
    memory: {
      promptMessages: windowed.forPrompt.length,
      truncatedFromPrompt: windowed.truncatedFromPrompt,
      maxPersisted: CHAT_MEMORY_MAX_PERSISTED,
    },
  });
}
