"use server";

import { revalidatePath } from "next/cache";
import { InterestCategorySchema, PreferencesSchema } from "@signal/domain";
import {
  getNarratives,
  getOwner,
  getPreferences,
  savePreferences,
} from "@/lib/data";

const ALL_CATEGORIES = InterestCategorySchema.options;

async function requireOwner() {
  const user = await getOwner();
  if (!user) throw new Error("Unauthorized: no local owner user");
  return user;
}

function splitList(raw: string): string[] {
  return raw
    .split(/[,;\n]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 24);
}

export async function updatePreferencesAction(formData: FormData) {
  await requireOwner();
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
    geographicRegions: splitList(String(formData.get("geographicRegions") ?? "")),
    professionalInterests: splitList(
      String(formData.get("professionalInterests") ?? ""),
    ),
    mutedTopics: splitList(String(formData.get("mutedTopics") ?? "")),
    globalPersonalBalance: Number(formData.get("globalPersonalBalance") ?? 0.45),
    discovery: {
      enabled: formData.get("discoveryEnabled") === "on",
      preferConstructive: formData.get("discoveryConstructive") === "on",
      maxItems: Number(formData.get("discoveryMaxItems") ?? 2),
    },
    notifications: {
      inAppMeaningfulUpdates: formData.get("inAppMeaningfulUpdates") === "on",
      preparePushLater: formData.get("preparePushLater") === "on",
      quietRepetitiveCoverage: formData.get("quietRepetitiveCoverage") === "on",
    },
    privacy: {
      sendProfileToExternalModels:
        formData.get("sendProfileToExternalModels") === "on",
    },
    timezone: String(formData.get("timezone") ?? current.timezone),
    // Preserve inferred interests unless cleared via dedicated action.
    inferredInterests: current.inferredInterests,
  });

  await savePreferences(prefs);
  revalidatePath("/", "layout");
}

export async function regenerateEditionAction() {
  const base = process.env.SIGNAL_WEB_ORIGIN ?? "http://127.0.0.1:3000";
  await fetch(`${base}/api/pipeline`, { method: "POST" }).catch(() => undefined);
  revalidatePath("/", "layout");
}
