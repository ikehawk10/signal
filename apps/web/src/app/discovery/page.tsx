import { EditionBanner } from "@/components/EditionBanner";
import { SiteHeader } from "@/components/SiteHeader";
import { StoryCard } from "@/components/StoryCard";
import { getEditionItems, getNotifications } from "@/lib/data";

export const dynamic = "force-dynamic";

export default async function DiscoveryPage() {
  const [{ edition, items }, notifications] = await Promise.all([
    getEditionItems("discovery"),
    getNotifications(),
  ]);
  const unread = notifications.filter((n) => !n.read).length;

  return (
    <main>
      <SiteHeader current="/discovery" unread={unread} />
      <div className="container" style={{ paddingBottom: "4rem" }}>
        <EditionBanner
          title="The Discovery"
          subtitle="One or two overlooked, interesting, or constructive stories outside your usual beat — curiosity without clickbait."
          date={edition?.editionDate}
          isFixture={edition?.isFixture}
        />
        {!items.length ? (
          <p style={{ padding: "1rem 0" }}>No discovery picks in the latest edition.</p>
        ) : (
          items.map((item) => (
            <div key={item.id}>
              <hr className="rule" />
              <StoryCard
                clusterId={item.clusterId}
                title={item.cluster.canonicalTitle}
                analysis={item.analysis}
                experienceNote="Outside usual interests"
                isFixture={item.articles.some((a) => a.isFixture) || edition?.isFixture}
              />
              {item.analysis.discoveryAngle ? (
                <div className="panel" style={{ padding: "1rem", marginBottom: "0.75rem" }}>
                  <p>
                    <strong>Why it may be overlooked.</strong>{" "}
                    {item.analysis.discoveryAngle.whyOverlooked}
                  </p>
                  <p>
                    <strong>Curiosity, not bait.</strong>{" "}
                    {item.analysis.discoveryAngle.curiosityHook}
                  </p>
                  {item.analysis.discoveryAngle.positiveOrConstructive ? (
                    <span className="badge accent">Constructive / positive angle</span>
                  ) : null}
                </div>
              ) : null}
            </div>
          ))
        )}
      </div>
    </main>
  );
}
