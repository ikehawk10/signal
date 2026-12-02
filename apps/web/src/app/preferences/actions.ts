"use server";

import { revalidatePath } from "next/cache";
import { InterestCategorySchema, PreferencesSchema } from "@signal/domain";
import { getNarratives, getPreferences, savePreferences } from "@/lib/data";

const ALL_CATEGORIES = InterestCategorySchema.options;

export async function updatePreferencesAction(formData: FormData) {
  const current = await getPreferences();
  const categories = ALL_CATEGORIES.map((category) => {
    const enabled = formData.get(`cat_${category}`) === "on";
    const weightRaw = Number(formData.get(`weight_${category}`) ?? 0.5);
    return {
      category,
      weight: enabled ? Math.min(1, Math.max(0, weightRaw)) : 0,
    };
  }).filter((c) => c.weight > 0);

  const narratives = await getNarratives();
  const followedNarrativeIds = narratives
    .filter((n) => formData.get(`follow_${n.id}`) === "on")
    .map((n) => n.id);

  const prefs = PreferencesSchema.parse({
    ...current,
    categories,
    briefingLength: Number(formData.get("briefingLength") ?? 8),
    depth: String(formData.get("depth") ?? "standard"),
    followedNarrativeIds,
    notifications: {
      inAppMeaningfulUpdates: formData.get("inAppMeaningfulUpdates") === "on",
      preparePushLater: formData.get("preparePushLater") === "on",
    },
    timezone: String(formData.get("timezone") ?? current.timezone),
  });

  await savePreferences(prefs);
  revalidatePath("/", "layout");
}

export async function regenerateEditionAction() {
  // Spawn pipeline in-process via dynamic import of worker entry is heavy;
  // call the shared pipeline by shelling is not ideal in serverless.
  // For local Phase 1, hit the regenerate API route which runs pipeline.
  const base = process.env.SIGNAL_WEB_ORIGIN ?? "http://127.0.0.1:3000";
  await fetch(`${base}/api/pipeline`, { method: "POST" }).catch(() => undefined);
  revalidatePath("/", "layout");
}
