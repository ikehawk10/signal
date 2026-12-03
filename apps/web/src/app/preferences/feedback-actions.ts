"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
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

/** Single-user owner gate — refuse when no local user row exists. */
async function requireOwner() {
  const user = await getOwner();
  if (!user) {
    throw new Error("Unauthorized: no local owner user");
  }
  return user;
}

export async function submitStoryFeedbackAction(formData: FormData) {
  const user = await requireOwner();
  const kind = FeedbackKindSchema.parse(String(formData.get("kind") ?? ""));
  const clusterId = String(formData.get("clusterId") ?? "");
  const narrativeId = String(formData.get("narrativeId") ?? "") || undefined;
  const title = String(formData.get("title") ?? "Story").slice(0, 500);
  const topicsRaw = String(formData.get("topics") ?? "");
  const topics = topicsRaw
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 12);
  const categoryRaw = String(formData.get("category") ?? "");
  const category = InterestCategorySchema.options.includes(
    categoryRaw as (typeof InterestCategorySchema.options)[number],
  )
    ? (categoryRaw as (typeof InterestCategorySchema.options)[number])
    : undefined;

  // Follow/unfollow only against narratives owned by this user.
  if (narrativeId) {
    const db = await getDb();
    const owned = await db
      .select({ id: schema.narratives.id })
      .from(schema.narratives)
      .where(
        and(
          eq(schema.narratives.id, narrativeId),
          eq(schema.narratives.userId, user.id),
        ),
      )
      .limit(1);
    if (!owned[0] && (kind === "follow_development" || kind === "unfollow")) {
      throw new Error("Unauthorized: narrative not owned by local user");
    }
  }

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

  revalidatePath("/", "layout");
}

export async function removeInferredInterestAction(formData: FormData) {
  await requireOwner();
  const id = String(formData.get("inferredId") ?? "");
  if (!id) return;
  const prefs = await getPreferences();
  await savePreferences(removeInferredInterest(prefs, id));
  revalidatePath("/preferences");
}

export async function clearInferredInterestsAction() {
  await requireOwner();
  const prefs = await getPreferences();
  await savePreferences(clearInferredInterests(prefs));
  revalidatePath("/preferences");
}

export async function clearChatHistoryAction(formData: FormData) {
  const user = await requireOwner();
  const clusterId = String(formData.get("clusterId") ?? "");
  if (!clusterId) return;
  const chat = await getOrCreateStoryChat(clusterId);
  if (chat.userId !== user.id) {
    throw new Error("Unauthorized: chat not owned by local user");
  }
  await clearStoryChatHistory(chat.id);
  revalidatePath(`/story/${clusterId}`);
}

export async function markNotificationReadAction(formData: FormData) {
  const user = await requireOwner();
  const id = String(formData.get("notificationId") ?? "");
  if (!id) return;
  const db = await getDb();
  await db
    .update(schema.notifications)
    .set({ read: true })
    .where(
      and(
        eq(schema.notifications.id, id),
        eq(schema.notifications.userId, user.id),
      ),
    );
  revalidatePath("/following");
}
