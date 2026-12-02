import { DevPanel } from "@/components/DevPanel";
import { EditionBanner } from "@/components/EditionBanner";
import { SiteHeader } from "@/components/SiteHeader";
import { EmptyState } from "@/components/StatusBlock";
import { StoryCard } from "@/components/StoryCard";
import { getEditionItems, getForecasts, getNotifications, getPipelineMetrics } from "@/lib/data";

export const dynamic = "force-dynamic";

export default async function HorizonPage() {
  const [{ edition, items }, notifications, forecasts, metrics] = await Promise.all([
    getEditionItems("horizon"),
    getNotifications(),
    getForecasts(12),
    getPipelineMetrics(),
  ]);
  const unread = notifications.filter((n) => !n.read).length;
  const [lead, ...rest] = items;

  return (
    <main className="experience-shell" data-experience="horizon">
      <SiteHeader current="/horizon" unread={unread} experience="horizon" />
      <div className="container" style={{ paddingBottom: "3.5rem" }}>
        <EditionBanner
          title="The Horizon"
          subtitle="Longer-term trends and forecasts — with facts, expert predictions, and AI analysis kept visibly apart."
          date={edition?.editionDate}
          modelInfo={edition?.modelInfo}
          isFixture={edition?.isFixture}
          warnings={(edition?.warningsJson as string[]) ?? []}
          experience="horizon"
        />

        {!items.length ? (
          <EmptyState title="No horizon items">
            <p>No longer-view stories in the latest edition.</p>
          </EmptyState>
        ) : (
          <>
            {lead ? (
              <>
                <StoryCard
                  clusterId={lead.clusterId ?? lead.cluster.id}
                  title={lead.cluster.canonicalTitle}
                  analysis={lead.analysis}
                  experienceNote="Longer view"
                  isFixture={
                    lead.articles.some((a) => a.isFixture) || edition?.isFixture
                  }
                  topics={lead.cluster.primaryTopics as string[]}
                  publishers={lead.articles.map((a) => a.publisher)}
                  variant="lead"
                  experience="horizon"
                />
                {lead.analysis.horizonNotes ? (
                  <HorizonLayers notes={lead.analysis.horizonNotes} />
                ) : null}
              </>
            ) : null}

            {rest.length ? (
              <>
                <hr className="rule-strong" />
                <div className="kicker" style={{ padding: "1rem 0 0.25rem" }}>
                  Further on the horizon
                </div>
                <div className="story-list">
                  {rest.map((item) => (
                    <div key={item.id}>
                      <StoryCard
                        clusterId={item.clusterId ?? item.cluster.id}
                        title={item.cluster.canonicalTitle}
                        analysis={item.analysis}
                        experienceNote="Longer view"
                        isFixture={
                          item.articles.some((a) => a.isFixture) || edition?.isFixture
                        }
                        topics={item.cluster.primaryTopics as string[]}
                        publishers={item.articles.map((a) => a.publisher)}
                        experience="horizon"
                      />
                      {item.analysis.horizonNotes ? (
                        <HorizonLayers notes={item.analysis.horizonNotes} />
                      ) : null}
                    </div>
                  ))}
                </div>
              </>
            ) : null}

            {forecasts.length ? (
              <section className="story-section">
                <h2 className="kicker">Forecast register</h2>
                <p className="muted" style={{ marginTop: 0, maxWidth: "40rem" }}>
                  Open forecasts from analysis — facts vs predictions vs Signal analysis stay
                  separated. Revisit status updates when you regenerate with new evidence.
                </p>
                <ul className="forecast-list">
                  {forecasts.map((f) => (
                    <li key={f.id}>
                      <span className="badge">{f.status}</span>{" "}
                      <span className="badge">{f.horizon}</span> {f.text}
                      {f.revisitNote ? (
                        <div className="muted" style={{ fontSize: "0.9rem" }}>
                          Revisit: {f.revisitNote}
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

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

function HorizonLayers({
  notes,
}: {
  notes: NonNullable<
    import("@signal/domain").StoryAnalysis["horizonNotes"]
  >;
}) {
  return (
    <details className="expandable horizon-layers" style={{ marginBottom: "1rem" }}>
      <summary>Distinguished layers — facts, forecasts, uncertainty</summary>
      <div className="panel">
        <Layer title="Facts" items={notes.facts} />
        <Layer title="Expert predictions" items={notes.expertPredictions} />
        <Layer title="AI analysis" items={notes.aiAnalysis} />
        <Layer title="Competing perspectives" items={notes.competingPerspectives} />
        <Layer title="Uncertainty" items={notes.uncertainty} />
        {notes.forecasts?.length ? (
          <div className="layer">
            <strong>Tracked forecasts</strong>
            <ul style={{ margin: "0.25rem 0 0", paddingLeft: "1.1rem" }}>
              {notes.forecasts.map((f) => (
                <li key={f.id}>
                  [{f.status}] {f.text}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </details>
  );
}

function Layer({ title, items }: { title: string; items: string[] }) {
  if (!items?.length) return null;
  return (
    <div className="layer">
      <strong>{title}</strong>
      <ul style={{ margin: "0.25rem 0 0", paddingLeft: "1.1rem" }}>
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  );
}
