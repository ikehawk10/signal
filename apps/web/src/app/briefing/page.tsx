import Link from "next/link";
import { EditionBanner } from "@/components/EditionBanner";
import { SiteHeader } from "@/components/SiteHeader";
import { StoryCard } from "@/components/StoryCard";
import { getEditionItems, getNotifications } from "@/lib/data";

export const dynamic = "force-dynamic";

export default async function BriefingPage() {
  const [{ edition, items }, notifications] = await Promise.all([
    getEditionItems("briefing"),
    getNotifications(),
  ]);
  const unread = notifications.filter((n) => !n.read).length;

  return (
    <main>
      <SiteHeader current="/briefing" unread={unread} />
      <div className="container" style={{ paddingBottom: "4rem" }}>
        <EditionBanner
          title="The Briefing"
          subtitle="A finite morning edition: what happened, why it matters, and what may follow — then a deliberate end."
          date={edition?.editionDate}
          modelInfo={edition?.modelInfo}
          isFixture={edition?.isFixture}
          warnings={(edition?.warningsJson as string[]) ?? []}
        />

        {!edition ? (
          <EmptyState />
        ) : (
          <>
            {items.map((item) => (
              <div key={item.id}>
                <hr className="rule" />
                <StoryCard
                  clusterId={item.clusterId}
                  title={item.cluster.canonicalTitle}
                  analysis={item.analysis}
                  rank={item.rank}
                  isFixture={item.articles.some((a) => a.isFixture) || edition.isFixture}
                />
              </div>
            ))}
            <hr className="rule" />
            <section className="animate-rise" style={{ padding: "1.5rem 0 2rem" }}>
              <div className="kicker">End of briefing</div>
              <h2 className="story-title" style={{ fontSize: "1.5rem" }}>
                You’re caught up for today.
              </h2>
              <p className="muted" style={{ maxWidth: "36rem" }}>
                No infinite scroll. If something material changes in a followed narrative, it
                will appear under Following and in in-app notifications — not as a feed of
                noise.
              </p>
              <div style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap", marginTop: "1rem" }}>
                <Link className="btn secondary" href="/horizon">
                  Explore The Horizon
                </Link>
                <Link className="btn secondary" href="/discovery">
                  See The Discovery
                </Link>
              </div>
            </section>
          </>
        )}
      </div>
    </main>
  );
}

function EmptyState() {
  return (
    <section style={{ padding: "2rem 0" }}>
      <p>
        No edition yet. From the repo root run{" "}
        <code style={{ fontFamily: "var(--mono)" }}>pnpm setup</code> (or{" "}
        <code style={{ fontFamily: "var(--mono)" }}>pnpm pipeline:fixture</code> after migrate/seed).
      </p>
    </section>
  );
}
