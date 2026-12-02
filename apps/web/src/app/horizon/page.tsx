import { EditionBanner } from "@/components/EditionBanner";
import { SiteHeader } from "@/components/SiteHeader";
import { StoryCard } from "@/components/StoryCard";
import { getEditionItems, getNotifications } from "@/lib/data";

export const dynamic = "force-dynamic";

export default async function HorizonPage() {
  const [{ edition, items }, notifications] = await Promise.all([
    getEditionItems("horizon"),
    getNotifications(),
  ]);
  const unread = notifications.filter((n) => !n.read).length;

  return (
    <main>
      <SiteHeader current="/horizon" unread={unread} />
      <div className="container" style={{ paddingBottom: "4rem" }}>
        <EditionBanner
          title="The Horizon"
          subtitle="Longer-term trends and forecasts — with facts, expert predictions, and AI analysis kept visibly apart."
          date={edition?.editionDate}
          modelInfo={edition?.modelInfo}
          isFixture={edition?.isFixture}
        />
        {!items.length ? (
          <p style={{ padding: "1rem 0" }}>No horizon items in the latest edition.</p>
        ) : (
          items.map((item) => (
            <div key={item.id}>
              <hr className="rule" />
              <StoryCard
                clusterId={item.clusterId}
                title={item.cluster.canonicalTitle}
                analysis={item.analysis}
                experienceNote="Longer view"
                isFixture={item.articles.some((a) => a.isFixture) || edition?.isFixture}
              />
              {item.analysis.horizonNotes ? (
                <div className="panel" style={{ padding: "1rem", marginBottom: "0.5rem" }}>
                  <div className="kicker">Distinguished layers</div>
                  <Layer title="Facts" items={item.analysis.horizonNotes.facts} />
                  <Layer
                    title="Expert predictions"
                    items={item.analysis.horizonNotes.expertPredictions}
                  />
                  <Layer title="AI analysis" items={item.analysis.horizonNotes.aiAnalysis} />
                  <Layer
                    title="Competing perspectives"
                    items={item.analysis.horizonNotes.competingPerspectives}
                  />
                  <Layer title="Uncertainty" items={item.analysis.horizonNotes.uncertainty} />
                </div>
              ) : null}
            </div>
          ))
        )}
      </div>
    </main>
  );
}

function Layer({ title, items }: { title: string; items: string[] }) {
  if (!items?.length) return null;
  return (
    <div style={{ marginTop: "0.75rem" }}>
      <strong>{title}</strong>
      <ul style={{ margin: "0.25rem 0 0", paddingLeft: "1.1rem" }}>
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  );
}
