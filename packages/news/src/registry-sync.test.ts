import { describe, expect, it } from "vitest";
import {
  aiProcessingGate,
  filterFetchableRegistryFeeds,
  isAuthoritativeSafetyDisable,
  isDiscoveryOnlyArticle,
  planRegistrySourceFeedSync,
  type SourceFeedRowLike,
} from "./registry-sync.js";
import { SOURCE_REGISTRY, type SourceRegistryEntry } from "./registry.js";

function row(
  partial: Partial<SourceFeedRowLike> & { id: string; name: string },
): SourceFeedRowLike {
  return {
    kind: "rss",
    configJson: {},
    enabled: true,
    licenseNotes: "test",
    topicsJson: ["world"],
    coverageMode: "excerpt",
    scheduleMinutes: 60,
    sourceId: partial.id,
    retrievalPermission: "unknown",
    aiProcessingPermission: "unknown",
    retentionPolicy: "unknown",
    ...partial,
  };
}

describe("registry-sync plan", () => {
  it("inserts missing verified publishers without truncating existing rows", () => {
    const existing = [
      row({
        id: "db-bbc",
        name: "BBC World",
        sourceId: "bbc-world",
        configJson: { registryId: "bbc-world", url: "https://feeds.bbci.co.uk/news/world/rss.xml" },
        enabled: true,
      }),
    ];
    const plan = planRegistrySourceFeedSync(existing);
    expect(plan.inserts.length).toBeGreaterThan(5);
    expect(plan.inserts.every((i) => i.sourceId !== "bbc-world")).toBe(true);
    // Existing row remains untouched unless an update is needed.
    expect(plan.updates.every((u) => u.id !== "db-bbc" || u.patch.enabled === true)).toBe(
      true,
    );
  });

  it("force-disables Reuters even when DB still has enabled=true (safety vs user pref)", () => {
    const existing = [
      row({
        id: "db-reuters",
        name: "Reuters World RSS",
        sourceId: "reuters-world",
        enabled: true,
        retrievalPermission: "rss_excerpt",
        configJson: {
          registryId: "reuters-world",
          url: "https://www.reutersagency.com/feed/?taxonomy=best-topics&post_type=best",
        },
      }),
      row({
        id: "db-user-off",
        name: "NPR News",
        sourceId: "npr-news",
        enabled: false,
        configJson: {
          registryId: "npr-news",
          userDisabled: true,
          url: "https://feeds.npr.org/1001/rss.xml",
        },
      }),
    ];
    const plan = planRegistrySourceFeedSync(existing);
    expect(plan.safetyDisabledIds).toContain("reuters-world");
    const reutersUpdate = plan.updates.find((u) => u.id === "db-reuters");
    expect(reutersUpdate?.patch.enabled).toBe(false);
    expect(reutersUpdate?.patch.configJson.safetyDisable).toBe(true);
    expect(plan.skippedUserDisabled).toContain("npr-news");
    const npr = plan.updates.find((u) => u.id === "db-user-off");
    if (npr) {
      expect(npr.patch.enabled).toBe(false);
      expect(npr.patch.configJson.userDisabled).toBe(true);
    }
  });

  it("enables newly verified defaults on a migrated founder DB when not user-disabled", () => {
    const reuters = SOURCE_REGISTRY.find((e) => e.id === "reuters-world")!;
    expect(isAuthoritativeSafetyDisable(reuters)).toBe(true);

    const staleDisabledButVerified = SOURCE_REGISTRY.filter(
      (e) => e.kind === "rss" && e.enabledByDefault && e.id !== "bbc-world",
    ).slice(0, 3);

    const existing: SourceFeedRowLike[] = [
      row({
        id: "legacy-bbc",
        name: "BBC World",
        sourceId: "bbc-world",
        enabled: true,
        configJson: { registryId: "bbc-world" },
      }),
      ...staleDisabledButVerified.map((e, i) =>
        row({
          id: `legacy-${i}`,
          name: e.name,
          sourceId: e.id,
          enabled: false,
          configJson: { registryId: e.id, url: e.url },
        }),
      ),
      row({
        id: "legacy-reuters",
        name: reuters.name,
        sourceId: reuters.id,
        enabled: true,
        configJson: { registryId: reuters.id, url: reuters.url },
      }),
    ];

    const plan = planRegistrySourceFeedSync(existing);
    expect(plan.newlyEnabledRegistryIds.length).toBeGreaterThan(0);
    for (const id of staleDisabledButVerified.map((e) => e.id)) {
      expect(plan.newlyEnabledRegistryIds).toContain(id);
    }
    expect(plan.safetyDisabledIds).toContain("reuters-world");
  });

  it("is idempotent — second plan on applied state yields no inserts", () => {
    const first = planRegistrySourceFeedSync([]);
    const applied: SourceFeedRowLike[] = first.inserts.map((ins, i) =>
      row({
        id: `id-${i}`,
        name: ins.name,
        sourceId: ins.sourceId,
        enabled: ins.enabled,
        configJson: ins.configJson,
        retrievalPermission: ins.retrievalPermission,
        aiProcessingPermission: ins.aiProcessingPermission,
        retentionPolicy: ins.retentionPolicy,
        licenseNotes: ins.licenseNotes,
        topicsJson: ins.topicsJson,
        coverageMode: ins.coverageMode,
        scheduleMinutes: ins.scheduleMinutes,
        kind: ins.kind,
      }),
    );
    const second = planRegistrySourceFeedSync(applied);
    expect(second.inserts).toEqual([]);
  });
});

describe("permission gates", () => {
  it("unknown AI permission does not authorize full-text retention", () => {
    const g = aiProcessingGate("unknown");
    expect(g.allowSnippetAnalysis).toBe(true);
    expect(g.allowFullTextRetention).toBe(false);
  });

  it("prohibited AI permission blocks snippet analysis", () => {
    const g = aiProcessingGate("prohibited");
    expect(g.allowSnippetAnalysis).toBe(false);
    expect(g.allowFullTextRetention).toBe(false);
  });

  it("filterFetchableRegistryFeeds drops Reuters / prohibited", () => {
    const feeds: SourceRegistryEntry[] = [
      SOURCE_REGISTRY.find((e) => e.id === "reuters-world")!,
      SOURCE_REGISTRY.find((e) => e.enabledByDefault && e.kind === "rss")!,
    ];
    const ok = filterFetchableRegistryFeeds(feeds);
    expect(ok.every((f) => f.id !== "reuters-world")).toBe(true);
  });

  it("detects GDELT discovery-only articles", () => {
    expect(
      isDiscoveryOnlyArticle({
        rawPayload: { discoveryOnly: true, adapter: "gdelt" },
        provenance: {
          feedId: "gdelt-doc",
          coverageLimitations: "GDELT discovery metadata",
        },
      }),
    ).toBe(true);
    expect(
      isDiscoveryOnlyArticle({
        rawPayload: { discoveryOnly: false },
        provenance: { feedId: "bbc-world" },
      }),
    ).toBe(false);
  });
});
