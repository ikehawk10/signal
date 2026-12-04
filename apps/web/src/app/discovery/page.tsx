import { DevPanel } from "@/components/DevPanel";
import { EditionBanner } from "@/components/EditionBanner";
import { SiteHeader } from "@/components/SiteHeader";
import { EmptyState } from "@/components/StatusBlock";
import { StoryCard } from "@/components/StoryCard";
import { getEditionItems, getNotifications, getPipelineMetrics } from "@/lib/data";

export const dynamic = "force-dynamic";

export default async function DiscoveryPage() {
  const [{ edition, items }, notifications, metrics] = await Promise.all([
    getEditionItems("discovery"),
    getNotifications(),
    getPipelineMetrics(),
  ]);
  const unread = notifications.filter((n) => !n.read).length;

  return (
    <main className="experience-shell" data-experience="discovery">
      <SiteHeader current="/discovery" unread={unread} experience="discovery" />
      <div className="container" style={{ paddingBottom: "3.5rem" }}>
        <EditionBanner
          title="The Discovery"
          subtitle="One or two overlooked, interesting, or constructive stories outside your usual beat — curiosity without clickbait."
          date={edition?.editionDate}
          modelInfo={edition?.modelInfo}
          isFixture={edition?.isFixture}
          warnings={(edition?.warningsJson as string[]) ?? []}
          experience="discovery"
        />

        {!items.length ? (
          <EmptyState title="No discovery picks">
            <p>No overlooked stories in the latest edition.</p>
          </EmptyState>
        ) : (
          <>
            <div className="story-list">
              {items.map((item, index) => (
                <div key={item.id}>
                  <StoryCard
                    clusterId={item.clusterId ?? item.cluster.id}
                    title={item.cluster.canonicalTitle}
                    analysis={item.analysis}
                    experienceNote="Outside usual interests"
                    isFixture={
                      item.articles.some((a) => a.isFixture) || edition?.isFixture
                    }
                    topics={item.cluster.primaryTopics as string[]}
                    publishers={item.articles.map((a) => a.publisher)}
                    variant={index === 0 ? "lead" : "standard"}
                    experience="discovery"
                  />
                  {(() => {
                    const angle = item.analysis.discoveryAngle;
                    if (!angle) return null;
                    const why = angle.whyOverlooked?.trim() ?? "";
                    const curiosity = angle.curiosityHook?.trim() ?? "";
                    const worldview = angle.worldviewExpansion?.trim() ?? "";
                    if (
                      why.length < 12 &&
                      curiosity.length < 24 &&
                      worldview.length < 12
                    ) {
                      return null;
                    }
                    return (
                      <aside className="discovery-aside animate-rise">
                        {why.length >= 12 ? (
                          <p style={{ marginTop: 0 }}>
                            <strong>Why it may be overlooked.</strong> {why}
                          </p>
                        ) : null}
                        {curiosity.length >= 24 ? (
                          <p>
                            <strong>From the reporting.</strong> {curiosity}
                          </p>
                        ) : null}
                        {worldview.length >= 12 ? (
                          <p>
                            <strong>Worldview expansion.</strong> {worldview}
                          </p>
                        ) : null}
                        {angle.positiveOrConstructive ? (
                          <span className="badge accent">
                            Constructive / positive angle
                          </span>
                        ) : null}
                      </aside>
                    );
                  })()}
                </div>
              ))}
            </div>

            <DevPanel
              modelInfo={edition?.modelInfo}
              isFixture={edition?.isFixture}
              warnings={(edition?.warningsJson as string[]) ?? []}
              analysisModes={items.map((i) => i.analysis.analysisMode)}
              metrics={metrics}
              editionVersion={edition?.version}
            />
          </>
        )}
      </div>
    </main>
  );
}
