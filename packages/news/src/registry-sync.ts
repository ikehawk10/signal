import type { SourceRegistryEntry } from "./registry.js";
import { SOURCE_REGISTRY } from "./registry.js";

/**
 * Additive registry → source_feeds synchronization.
 * Never truncates or resets user data. Safety disables are authoritative.
 */

export type SourceFeedConfigJson = {
  url?: string;
  path?: string;
  registryId?: string;
  /** User explicitly disabled this feed in prefs — preserved across sync. */
  userDisabled?: boolean;
  /** Registry-authoritative safety disable (broken/prohibited) — cannot be overridden by user enable. */
  safetyDisable?: boolean;
  safetyReason?: string;
  lastRegistrySyncAt?: string;
};

export interface SourceFeedRowLike {
  id: string;
  kind: string;
  name: string;
  configJson: unknown;
  enabled: boolean;
  licenseNotes: string;
  topicsJson: unknown;
  coverageMode: string;
  scheduleMinutes: number;
  sourceId: string;
  retrievalPermission: string;
  aiProcessingPermission: string;
  retentionPolicy: string;
}

export interface SourceFeedWrite {
  kind: string;
  name: string;
  configJson: SourceFeedConfigJson;
  enabled: boolean;
  licenseNotes: string;
  topicsJson: string[];
  coverageMode: string;
  scheduleMinutes: number;
  sourceId: string;
  retrievalPermission: string;
  aiProcessingPermission: string;
  retentionPolicy: string;
}

export interface RegistrySyncPlan {
  inserts: SourceFeedWrite[];
  updates: Array<{ id: string; patch: Partial<SourceFeedWrite> & { enabled: boolean; configJson: SourceFeedConfigJson } }>;
  safetyDisabledIds: string[];
  newlyEnabledRegistryIds: string[];
  skippedUserDisabled: string[];
}

/** Authoritative safety: broken feeds / prohibited retrieval must not stay active. */
export function isAuthoritativeSafetyDisable(
  entry: SourceRegistryEntry,
): boolean {
  if (entry.retrievalPermission === "prohibited") return true;
  if (entry.aiProcessingPermission === "prohibited") return true;
  if (entry.kind === "fixture") return false;
  if (!entry.enabledByDefault && entry.disabledReason) {
    return /\b(404|401|403|broken|gated|prohibited|do not fetch|unsafe)\b/i.test(
      entry.disabledReason,
    );
  }
  return false;
}

export function isDiscoveryOnlyArticle(article: {
  rawPayload?: Record<string, unknown> | null;
  provenance?: { feedId?: string; coverageLimitations?: string };
  coverageMode?: string;
}): boolean {
  if (article.rawPayload?.discoveryOnly === true) return true;
  if (article.rawPayload?.adapter === "gdelt") return true;
  if (article.provenance?.feedId === "gdelt-doc") return true;
  if (
    typeof article.provenance?.coverageLimitations === "string" &&
    /GDELT discovery/i.test(article.provenance.coverageLimitations)
  ) {
    return true;
  }
  return false;
}

function asConfig(raw: unknown): SourceFeedConfigJson {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return { ...(raw as SourceFeedConfigJson) };
}

function matchRow(
  rows: SourceFeedRowLike[],
  entry: SourceRegistryEntry,
): SourceFeedRowLike | undefined {
  return rows.find((r) => {
    const cfg = asConfig(r.configJson);
    return (
      r.sourceId === entry.id ||
      cfg.registryId === entry.id ||
      (entry.url && cfg.url === entry.url) ||
      r.name === entry.name
    );
  });
}

function baseWrite(
  entry: SourceRegistryEntry,
  config: SourceFeedConfigJson,
  enabled: boolean,
): SourceFeedWrite {
  return {
    kind: entry.kind === "gdelt" ? "api" : entry.kind,
    name: entry.name,
    configJson: {
      ...config,
      registryId: entry.id,
      url: entry.url,
      path: entry.kind === "fixture" ? "fixtures/articles.json" : config.path,
      lastRegistrySyncAt: new Date().toISOString(),
    },
    enabled,
    licenseNotes: entry.licenseNotes,
    topicsJson: entry.topics,
    coverageMode: entry.coverageMode,
    scheduleMinutes: entry.scheduleMinutes,
    sourceId: entry.id,
    retrievalPermission: entry.retrievalPermission ?? "unknown",
    aiProcessingPermission: entry.aiProcessingPermission ?? "unknown",
    retentionPolicy: entry.retentionPolicy ?? "unknown",
  };
}

/**
 * Plan an additive sync. Does not touch the database — caller applies.
 * - Inserts missing registry rows
 * - Forces safety disables even if DB still has enabled=true
 * - Preserves userDisabled preferences
 * - Enables newly verified registry defaults when not user-disabled / safety-disabled
 */
export function planRegistrySourceFeedSync(
  existing: SourceFeedRowLike[],
  registry: SourceRegistryEntry[] = SOURCE_REGISTRY,
): RegistrySyncPlan {
  const inserts: RegistrySyncPlan["inserts"] = [];
  const updates: RegistrySyncPlan["updates"] = [];
  const safetyDisabledIds: string[] = [];
  const newlyEnabledRegistryIds: string[] = [];
  const skippedUserDisabled: string[] = [];

  for (const entry of registry) {
    // GDELT is an adapter opt-in, not a persisted RSS feed row required for sync.
    if (entry.kind === "gdelt") continue;

    const row = matchRow(existing, entry);
    const safety = isAuthoritativeSafetyDisable(entry);

    if (!row) {
      const enabled = safety ? false : entry.enabledByDefault;
      const config: SourceFeedConfigJson = {
        registryId: entry.id,
        url: entry.url,
        safetyDisable: safety || undefined,
        safetyReason: safety ? entry.disabledReason : undefined,
      };
      inserts.push(baseWrite(entry, config, enabled));
      if (enabled) newlyEnabledRegistryIds.push(entry.id);
      if (safety) safetyDisabledIds.push(entry.id);
      continue;
    }

    const prevConfig = asConfig(row.configJson);
    const userDisabled = prevConfig.userDisabled === true;
    let enabled = row.enabled;
    const nextConfig: SourceFeedConfigJson = {
      ...prevConfig,
      registryId: entry.id,
      url: entry.url ?? prevConfig.url,
      lastRegistrySyncAt: new Date().toISOString(),
    };

    if (safety) {
      enabled = false;
      nextConfig.safetyDisable = true;
      nextConfig.safetyReason = entry.disabledReason ?? "Registry safety disable";
      // Clear stale user enable against safety — userDisabled may remain for UX.
      safetyDisabledIds.push(entry.id);
    } else {
      nextConfig.safetyDisable = false;
      delete nextConfig.safetyReason;
      if (userDisabled) {
        enabled = false;
        skippedUserDisabled.push(entry.id);
      } else if (entry.enabledByDefault && !row.enabled) {
        // Founder DB had stale disabled row for a now-verified publisher.
        enabled = true;
        newlyEnabledRegistryIds.push(entry.id);
      } else if (entry.enabledByDefault) {
        enabled = true;
      }
      // Candidates (enabledByDefault false, not safety): do not force-enable.
      if (!entry.enabledByDefault && !userDisabled) {
        enabled = false;
      }
    }

    const patch = baseWrite(entry, nextConfig, enabled);
    const changed =
      row.enabled !== patch.enabled ||
      row.sourceId !== patch.sourceId ||
      row.retrievalPermission !== patch.retrievalPermission ||
      row.aiProcessingPermission !== patch.aiProcessingPermission ||
      row.retentionPolicy !== patch.retentionPolicy ||
      row.licenseNotes !== patch.licenseNotes ||
      row.coverageMode !== patch.coverageMode ||
      JSON.stringify(prevConfig) !== JSON.stringify(patch.configJson);

    if (changed) {
      updates.push({
        id: row.id,
        patch: {
          ...patch,
          // Preserve user schedule/topics customizations when present and non-empty.
          topicsJson:
            Array.isArray(row.topicsJson) && (row.topicsJson as string[]).length
              ? (row.topicsJson as string[])
              : patch.topicsJson,
          scheduleMinutes: row.scheduleMinutes || patch.scheduleMinutes,
        },
      });
    }
  }

  return {
    inserts,
    updates,
    safetyDisabledIds,
    newlyEnabledRegistryIds,
    skippedUserDisabled,
  };
}

/** Filter feeds that are allowed to be fetched this run. */
export function filterFetchableRegistryFeeds(
  feeds: SourceRegistryEntry[],
): SourceRegistryEntry[] {
  return feeds.filter((f) => {
    if (f.kind !== "rss" || !f.url) return false;
    if (isAuthoritativeSafetyDisable(f)) return false;
    if (f.retrievalPermission === "prohibited") return false;
    if (!f.enabledByDefault && f.disabledReason) return false;
    return true;
  });
}

/**
 * AI processing gate: unknown / prohibited must not authorize elevated processing.
 * Sanitized RSS excerpt analysis remains allowed only when not prohibited.
 */
export function aiProcessingGate(
  permission: string | undefined,
): {
  allowSnippetAnalysis: boolean;
  allowFullTextRetention: boolean;
  reason: string;
} {
  if (permission === "prohibited") {
    return {
      allowSnippetAnalysis: false,
      allowFullTextRetention: false,
      reason: "aiProcessingPermission=prohibited",
    };
  }
  if (permission === "unknown" || !permission) {
    return {
      allowSnippetAnalysis: true,
      allowFullTextRetention: false,
      reason:
        "aiProcessingPermission=unknown — sanitized RSS/headline fields only; not a license for full-text retention or elevated processing",
    };
  }
  if (permission === "restricted") {
    return {
      allowSnippetAnalysis: true,
      allowFullTextRetention: false,
      reason: "aiProcessingPermission=restricted",
    };
  }
  return {
    allowSnippetAnalysis: true,
    allowFullTextRetention: true,
    reason: "aiProcessingPermission=permitted",
  };
}
