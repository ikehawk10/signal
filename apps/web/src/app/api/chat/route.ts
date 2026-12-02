import { NextResponse } from "next/server";
import { getDb, schema } from "@signal/db";
import type { ChatMessage } from "@signal/domain";
import { chatAboutStory } from "@signal/llm";
import { eq } from "drizzle-orm";
import {
  getChatMessages,
  getOrCreateStoryChat,
  getOwner,
  getStory,
} from "@/lib/data";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const clusterId = url.searchParams.get("clusterId");
  if (!clusterId) {
    return NextResponse.json({ error: "clusterId required" }, { status: 400 });
  }
  const chat = await getOrCreateStoryChat(clusterId);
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

  const chat = await getOrCreateStoryChat(body.clusterId);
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
      history: [...history, userMsg],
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
  await db
    .update(schema.storyChats)
    .set({ updatedAt: new Date() })
    .where(eq(schema.storyChats.id, chat.id));

  return NextResponse.json({ user: userMsg, assistant });
}
