import Link from "next/link";
import { EditionBanner } from "@/components/EditionBanner";
import { SiteHeader } from "@/components/SiteHeader";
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
    <main>
      <SiteHeader current="/following" unread={unread} />
      <div className="container" style={{ paddingBottom: "4rem" }}>
        <EditionBanner
          title="Following"
          subtitle="Persistent narratives with history — material updates distinguished from what was already reported."
          date={edition?.editionDate}
          isFixture={edition?.isFixture}
        />

        <section style={{ padding: "0.5rem 0 1rem" }}>
          <div className="kicker">Narratives you follow</div>
          {narratives.length === 0 ? (
            <p className="muted">No narratives yet. Seed creates a starter narrative.</p>
          ) : (
            narratives.map((n) => (
              <article key={n.id} className="animate-rise" style={{ padding: "1rem 0" }}>
                <h2 className="story-title" style={{ fontSize: "1.35rem" }}>
                  {n.title}
                </h2>
                <p className="muted">{n.description}</p>
                <ul style={{ paddingLeft: "1.1rem" }}>
                  {n.events.map((e) => (
                    <li key={e.id} style={{ marginBottom: "0.45rem" }}>
                      <span className={e.kind === "material_update" ? "badge accent" : "badge"}>
                        {e.kind === "material_update" ? "Material new" : "Previously reported"}
                      </span>{" "}
                      {e.summary}
                      {e.clusterId ? (
                        <>
                          {" "}
                          <Link href={`/story/${e.clusterId}`}>Open story</Link>
                        </>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </article>
            ))
          )}
        </section>

        <hr className="rule" />
        <div className="kicker">Linked stories in today’s edition</div>
        {items.map((item) => (
          <div key={item.id}>
            <hr className="rule" />
            <StoryCard
              clusterId={item.clusterId}
              title={item.cluster.canonicalTitle}
              analysis={item.analysis}
              experienceNote="Followed narrative"
              isFixture={item.articles.some((a) => a.isFixture) || edition?.isFixture}
            />
          </div>
        ))}

        {notifications.length ? (
          <>
            <hr className="rule" />
            <section style={{ padding: "1rem 0 2rem" }}>
              <div className="kicker">In-app notifications</div>
              <p className="muted" style={{ fontSize: "0.92rem" }}>
                Meaningful-update notifications only. Push delivery is prepared in preferences
                but not wired to external infra in Phase 1.
              </p>
              <ul style={{ paddingLeft: "1.1rem" }}>
                {notifications.slice(0, 8).map((n) => (
                  <li key={n.id}>
                    <strong>{n.title}</strong> — {n.body}
                  </li>
                ))}
              </ul>
            </section>
          </>
        ) : null}
      </div>
    </main>
  );
}
