import Link from "next/link";
import { DevPanel } from "@/components/DevPanel";
import { EditionBanner } from "@/components/EditionBanner";
import { SiteHeader } from "@/components/SiteHeader";
import { EmptyState } from "@/components/StatusBlock";
import { StoryCard } from "@/components/StoryCard";
import { getEditionItems, getNotifications, getPipelineMetrics } from "@/lib/data";

export const dynamic = "force-dynamic";

export default async function BriefingPage() {
  const [{ edition, items }, notifications, metrics] = await Promise.all([
    getEditionItems("briefing"),
    getNotifications(),
    getPipelineMetrics(),
  ]);
  const unread = notifications.filter((n) => !n.read).length;
  const [lead, ...rest] = items;
  const supporting = rest.slice(0, 2);
  const remaining = rest.slice(2);

  return (
    <main className="experience-shell" data-experience="briefing">
      <SiteHeader current="/briefing" unread={unread} experience="briefing" />
      <div className="container" style={{ paddingBottom: "3.5rem" }}>
        <EditionBanner
          title="The Briefing"
          subtitle="A finite morning edition: what happened, why it matters, and what may follow — then a deliberate end."
          date={edition?.editionDate}
          modelInfo={edition?.modelInfo}
          isFixture={edition?.isFixture}
          warnings={(edition?.warningsJson as string[]) ?? []}
          experience="briefing"
        />

        {!edition ? (
          <EmptyState />
        ) : items.length === 0 ? (
          <EmptyState title="Briefing is empty">
            <p>The latest edition has no briefing items yet. Regenerate from Preferences.</p>
          </EmptyState>
        ) : (
          <>
            {lead ? (
              <StoryCard
                clusterId={lead.clusterId ?? lead.cluster.id}
                title={lead.cluster.canonicalTitle}
                analysis={lead.analysis}
                rank={lead.rank}
                isFixture={lead.articles.some((a) => a.isFixture) || edition.isFixture}
                topics={lead.cluster.primaryTopics as string[]}
                publishers={lead.articles.map((a) => a.publisher)}
                variant="lead"
                experience="briefing"
              />
            ) : null}

            {supporting.length ? (
              <>
                <hr className="rule-strong" />
                <div className="kicker" style={{ padding: "1rem 0 0.25rem" }}>
                  Also in today’s briefing
                </div>
                <div className="story-grid">
                  {supporting.map((item) => (
                    <StoryCard
                      key={item.id}
                      clusterId={item.clusterId ?? item.cluster.id}
                      title={item.cluster.canonicalTitle}
                      analysis={item.analysis}
                      rank={item.rank}
                      isFixture={
                        item.articles.some((a) => a.isFixture) || edition.isFixture
                      }
                      topics={item.cluster.primaryTopics as string[]}
                      publishers={item.articles.map((a) => a.publisher)}
                      variant="compact"
                      experience="briefing"
                    />
                  ))}
                </div>
              </>
            ) : null}

            {remaining.length ? (
              <>
                <hr className="rule" style={{ marginTop: "0.5rem" }} />
                <div className="kicker" style={{ padding: "1rem 0 0.25rem" }}>
                  More from the edition
                </div>
                <div className="story-grid">
                  {remaining.map((item) => (
                    <StoryCard
                      key={item.id}
                      clusterId={item.clusterId ?? item.cluster.id}
                      title={item.cluster.canonicalTitle}
                      analysis={item.analysis}
                      rank={item.rank}
                      isFixture={
                        item.articles.some((a) => a.isFixture) || edition.isFixture
                      }
                      topics={item.cluster.primaryTopics as string[]}
                      publishers={item.articles.map((a) => a.publisher)}
                      variant="compact"
                      experience="briefing"
                    />
                  ))}
                </div>
              </>
            ) : null}

            <hr className="rule-strong" style={{ marginTop: "0.5rem" }} />
            <section className="end-block animate-rise">
              <div className="kicker">End of briefing</div>
              <h2>You’re caught up for today.</h2>
              <p className="muted" style={{ maxWidth: "36rem", margin: 0 }}>
                No infinite scroll. If something material changes in a followed narrative, it
                will appear under Following and in in-app notifications — not as a feed of
                noise.
              </p>
              <div
                style={{
                  display: "flex",
                  gap: "0.75rem",
                  flexWrap: "wrap",
                  marginTop: "1.15rem",
                }}
              >
                <Link className="btn secondary" href="/horizon">
                  Explore The Horizon
                </Link>
                <Link className="btn secondary" href="/discovery">
                  See The Discovery
                </Link>
              </div>
            </section>

            <DevPanel
              modelInfo={edition.modelInfo}
              isFixture={edition.isFixture}
              warnings={(edition.warningsJson as string[]) ?? []}
              analysisModes={items.map((i) => i.analysis.analysisMode)}
              metrics={metrics}
              editionVersion={edition.version}
            />
          </>
        )}
      </div>
    </main>
  );
}
