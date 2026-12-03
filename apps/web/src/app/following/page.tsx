import Link from "next/link";
import { DevPanel } from "@/components/DevPanel";
import { EditionBanner } from "@/components/EditionBanner";
import { SiteHeader } from "@/components/SiteHeader";
import { EmptyState } from "@/components/StatusBlock";
import { StoryCard } from "@/components/StoryCard";
import {
  getEditionItems,
  getNarratives,
  getNotifications,
} from "@/lib/data";

export const dynamic = "force-dynamic";

export default async function FollowingPage() {
  const [{ edition, items }, narratives, notifications] = await Promise.all([
    getEditionItems("following"),
    getNarratives(),
    getNotifications(),
  ]);
  const unread = notifications.filter((n) => !n.read).length;

  return (
    <main className="experience-shell" data-experience="following">
      <SiteHeader current="/following" unread={unread} experience="following" />
      <div className="container" style={{ paddingBottom: "3.5rem" }}>
        <EditionBanner
          title="Following"
          subtitle="Signal remembers what you already know on each narrative — only material changes surface as updates."
          date={edition?.editionDate}
          modelInfo={edition?.modelInfo}
          isFixture={edition?.isFixture}
          warnings={(edition?.warningsJson as string[]) ?? []}
          experience="following"
        />

        <section style={{ padding: "0.25rem 0 0.5rem" }}>
          <div className="kicker" style={{ padding: "1rem 0 0.15rem" }}>
            Narratives you follow
          </div>
          <p className="muted" style={{ maxWidth: "40rem", margin: "0 0 0.75rem" }}>
            Timeline events are classified against prior knowledge for this narrative.
            Restatements stay “previously reported”; only novel developments notify.
          </p>
          {narratives.length === 0 ? (
            <EmptyState title="No narratives yet">
              <p className="muted">Seed creates a starter narrative you can follow.</p>
            </EmptyState>
          ) : (
            narratives.map((n) => {
              const materialCount = n.events.filter(
                (e) => e.kind === "material_update",
              ).length;
              return (
              <article key={n.id} className="narrative-card animate-rise">
                <h2 className="story-title">{n.title}</h2>
                <p className="muted" style={{ margin: "0.25rem 0 0", maxWidth: "40rem" }}>
                  {n.description}
                </p>
                <p className="muted" style={{ fontSize: "0.88rem", margin: "0.35rem 0 0" }}>
                  Memory: {n.events.length} event
                  {n.events.length === 1 ? "" : "s"} on record
                  {materialCount
                    ? ` · ${materialCount} material update${materialCount === 1 ? "" : "s"}`
                    : " · no material updates yet"}
                </p>
                <ul className="event-list">
                  {n.events.map((e) => (
                    <li key={e.id}>
                      <span
                        className={
                          e.kind === "material_update" ? "badge accent" : "badge"
                        }
                      >
                        {e.kind === "material_update"
                          ? "Material new"
                          : e.kind === "note"
                            ? "Note"
                            : "Already known"}
                      </span>
                      <div>
                        {e.summary}
                        {e.clusterId ? (
                          <>
                            {" "}
                            <Link href={`/story/${e.clusterId}`}>Open story</Link>
                          </>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
              </article>
            );
            })
          )}
        </section>

        {items.length ? (
          <>
            <hr className="rule-strong" />
            <div className="kicker" style={{ padding: "1rem 0 0.25rem" }}>
              Linked stories in today’s edition
            </div>
            <div className="story-list">
              {items.map((item, index) => (
                <StoryCard
                  key={item.id}
                  clusterId={item.clusterId ?? item.cluster.id}
                  title={item.cluster.canonicalTitle}
                  analysis={item.analysis}
                  experienceNote="Followed narrative"
                  isFixture={
                    item.articles.some((a) => a.isFixture) || edition?.isFixture
                  }
                  topics={item.cluster.primaryTopics as string[]}
                  publishers={item.articles.map((a) => a.publisher)}
                  variant={index === 0 ? "lead" : "standard"}
                  experience="following"
                />
              ))}
            </div>
          </>
        ) : null}

        {notifications.length ? (
          <>
            <hr className="rule" />
            <section style={{ padding: "1.25rem 0 1rem" }}>
              <div className="kicker">In-app notifications</div>
              <p className="muted" style={{ fontSize: "0.92rem", maxWidth: "38rem" }}>
                Meaningful-update notifications only. Push delivery is prepared in
                preferences but not wired to external infra in Phase 1.
              </p>
              <ul style={{ paddingLeft: "1.1rem" }}>
                {notifications.slice(0, 8).map((n) => (
                  <li key={n.id} style={{ marginBottom: "0.4rem" }}>
                    <strong>{n.title}</strong> — {n.body}
                  </li>
                ))}
              </ul>
            </section>
          </>
        ) : null}

        <DevPanel
          modelInfo={edition?.modelInfo}
          isFixture={edition?.isFixture}
          warnings={(edition?.warningsJson as string[]) ?? []}
          analysisModes={items.map((i) => i.analysis.analysisMode)}
        />
      </div>
    </main>
  );
}
