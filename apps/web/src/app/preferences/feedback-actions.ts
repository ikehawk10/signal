"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@signal/db";
import {
  FeedbackKindSchema,
  InterestCategorySchema,
  applyFeedback,
  clearInferredInterests,
  removeInferredInterest,
  type FeedbackKind,
} from "@signal/domain";
import {
  clearStoryChatHistory,
  getOrCreateStoryChat,
  getOwner,
  getPreferences,
  savePreferences,
} from "@/lib/data";

export async function submitStoryFeedbackAction(formData: FormData) {
  const kind = FeedbackKindSchema.parse(String(formData.get("kind") ?? ""));
  const clusterId = String(formData.get("clusterId") ?? "");
  const narrativeId = String(formData.get("narrativeId") ?? "") || undefined;
  const title = String(formData.get("title") ?? "Story");
  const topicsRaw = String(formData.get("topics") ?? "");
  const topics = topicsRaw
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
  const categoryRaw = String(formData.get("category") ?? "");
  const category = InterestCategorySchema.options.includes(
    categoryRaw as (typeof InterestCategorySchema.options)[number],
  )
    ? (categoryRaw as (typeof InterestCategorySchema.options)[number])
    : undefined;

  const prefs = await getPreferences();
  const applied = applyFeedback(prefs, {
    kind: kind as FeedbackKind,
    clusterId,
    narrativeId,
    title,
    topics,
    category,
  });
  await savePreferences(applied.prefs);

  const user = await getOwner();
  if (user) {
    const db = await getDb();
    await db.insert(schema.preferenceFeedback).values({
      userId: user.id,
      clusterId: clusterId || null,
      narrativeId: narrativeId || null,
      kind,
      note: title.slice(0, 200),
      explanation: applied.explanation,
      appliedJson: {
        touchedInferredIds: applied.touchedInferredIds,
        mutedTopicAdded: applied.mutedTopicAdded ?? null,
        followNarrativeId: applied.followNarrativeId ?? null,
        unfollowNarrativeId: applied.unfollowNarrativeId ?? null,
      },
    });
  }

  revalidatePath("/", "layout");
}

export async function removeInferredInterestAction(formData: FormData) {
  const id = String(formData.get("inferredId") ?? "");
  if (!id) return;
  const prefs = await getPreferences();
  await savePreferences(removeInferredInterest(prefs, id));
  revalidatePath("/preferences");
}

export async function clearInferredInterestsAction() {
  const prefs = await getPreferences();
  await savePreferences(clearInferredInterests(prefs));
  revalidatePath("/preferences");
}

export async function clearChatHistoryAction(formData: FormData) {
  const clusterId = String(formData.get("clusterId") ?? "");
  if (!clusterId) return;
  const chat = await getOrCreateStoryChat(clusterId);
  await clearStoryChatHistory(chat.id);
  revalidatePath(`/story/${clusterId}`);
}

export async function markNotificationReadAction(formData: FormData) {
  const id = String(formData.get("notificationId") ?? "");
  if (!id) return;
  const db = await getDb();
  await db
    .update(schema.notifications)
    .set({ read: true })
    .where(eq(schema.notifications.id, id));
  revalidatePath("/following");
}
