import Link from "next/link";
import { markNotificationReadAction } from "@/app/preferences/feedback-actions";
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
          subtitle="Durable narratives with memory — only meaningful developments surface as updates."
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
          <p className="muted" style={{ maxWidth: "42rem", margin: "0 0 0.75rem" }}>
            Each narrative keeps a durable identity across cluster rebuilds. Timelines
            distinguish material change from repetitive coverage; notifications stay quiet
            when nothing meaningful changed.
          </p>
          {narratives.length === 0 ? (
            <EmptyState title="No narratives yet">
              <p className="muted">
                Seed creates a starter narrative, or follow a development from a story.
              </p>
            </EmptyState>
          ) : (
            narratives.map((n) => {
              const materialEvents = n.events.filter((e) => e.kind === "material_update");
              const latestMaterial = materialEvents[0];
              return (
                <article key={n.id} className="narrative-card animate-rise">
                  <div className="story-meta-row">
                    <span className="badge">
                      {(n.identityKind || "developing_narrative").replace(/_/g, " ")}
                    </span>
                    {n.durableKey ? (
                      <span className="badge" title={n.durableKey}>
                        durable:{n.durableKey.slice(0, 18)}
                      </span>
                    ) : null}
                  </div>
                  <h2 className="story-title">{n.title}</h2>
                  <p className="muted" style={{ margin: "0.25rem 0 0", maxWidth: "40rem" }}>
                    {n.description}
                  </p>

                  {n.currentState ? (
                    <p style={{ margin: "0.75rem 0 0", maxWidth: "40rem" }}>
                      <strong style={{ color: "var(--ink-soft)", fontWeight: 560 }}>
                        Current state.
                      </strong>{" "}
                      {n.currentState}
                    </p>
                  ) : null}

                  {latestMaterial || n.lastChangeSummary ? (
                    <p className="muted" style={{ margin: "0.45rem 0 0", maxWidth: "40rem" }}>
                      <strong style={{ color: "var(--ink-soft)", fontWeight: 560 }}>
                        What changed.
                      </strong>{" "}
                      {n.lastChangeSummary ?? latestMaterial?.summary}
                      {n.whyItMattersNow ? ` — ${n.whyItMattersNow}` : null}
                    </p>
                  ) : (
                    <p className="muted" style={{ margin: "0.45rem 0 0" }}>
                      No material update since you started following — quiet is intentional.
                    </p>
                  )}

                  {Array.isArray(n.uncertaintiesJson) &&
                  (n.uncertaintiesJson as string[]).length ? (
                    <p className="muted" style={{ fontSize: "0.9rem", maxWidth: "40rem" }}>
                      <strong style={{ color: "var(--ink-soft)" }}>Uncertainties.</strong>{" "}
                      {(n.uncertaintiesJson as string[]).join(" · ")}
                    </p>
                  ) : null}

                  <div className="kicker" style={{ marginTop: "1rem" }}>
                    Meaningful timeline
                  </div>
                  <ul className="event-list">
                    {n.events.length === 0 ? (
                      <li>
                        <span className="badge">Note</span>
                        <div>No timeline events yet.</div>
                      </li>
                    ) : (
                      n.events.map((e) => (
                        <li key={e.id}>
                          <span
                            className={
                              e.kind === "material_update" ? "badge accent" : "badge"
                            }
                          >
                            {e.kind === "material_update"
                              ? (e.changeKind || "material").replace(/_/g, " ")
                              : e.kind === "note"
                                ? "Corroboration / note"
                                : "Already known"}
                          </span>
                          <div>
                            {e.summary}
                            {e.whyItMatters ? (
                              <div className="muted" style={{ fontSize: "0.88rem" }}>
                                Why it matters: {e.whyItMatters}
                              </div>
                            ) : null}
                            {e.clusterId ? (
                              <>
                                {" "}
                                <Link href={`/story/${e.clusterId}`}>Open story</Link>
                              </>
                            ) : null}
                          </div>
                        </li>
                      ))
                    )}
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
                Meaningful-update notifications only (deduped). Push delivery is prepared in
                preferences but not wired to external infra in this phase.
              </p>
              <ul style={{ paddingLeft: "1.1rem" }}>
                {notifications.slice(0, 12).map((n) => (
                  <li key={n.id} style={{ marginBottom: "0.55rem" }}>
                    <strong>{n.title}</strong> — {n.body}
                    {!n.read ? (
                      <form
                        action={markNotificationReadAction}
                        style={{ display: "inline", marginLeft: "0.5rem" }}
                      >
                        <input type="hidden" name="notificationId" value={n.id} />
                        <button
                          type="submit"
                          className="btn secondary"
                          style={{ fontSize: "0.75rem", padding: "0.15rem 0.45rem" }}
                        >
                          Mark read
                        </button>
                      </form>
                    ) : (
                      <span className="muted" style={{ fontSize: "0.85rem" }}>
                        {" "}
                        · read
                      </span>
                    )}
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
