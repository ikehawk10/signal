import Link from "next/link";
import { notFound } from "next/navigation";
import { DevPanel } from "@/components/DevPanel";
import { MediaIndicators } from "@/components/MediaIndicators";
import { SiteHeader } from "@/components/SiteHeader";
import { TopicVisual } from "@/components/TopicVisual";
import { getNotifications, getStory } from "@/lib/data";

export const dynamic = "force-dynamic";

export default async function StoryPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const [story, notifications] = await Promise.all([getStory(id), getNotifications()]);
  if (!story) notFound();
  const unread = notifications.filter((n) => !n.read).length;
  const { cluster, articles, analysis, modelInfo } = story;
  const topics = cluster.primaryTopics as string[];
  const isFixture = articles.some((a) => a.isFixture);

  return (
    <main className="experience-shell" data-experience="story">
      <SiteHeader current="" unread={unread} experience="story" />
      <div className="container" style={{ paddingBottom: "3.5rem" }}>
        <p style={{ marginTop: "1.25rem", marginBottom: 0 }}>
          <Link href="/briefing" style={{ color: "var(--accent)", textDecoration: "none" }}>
            ← Back to The Briefing
          </Link>
        </p>

        <header className="story-detail-header animate-rise">
          <div className="kicker">Story cluster</div>
          <h1 className="brand">{cluster.canonicalTitle}</h1>

          <div className="story-detail-hero">
            <div>
              <div className="story-meta-row">
                {topics.map((t) => (
                  <span className="badge" key={t}>
                    {t}
                  </span>
                ))}
                {isFixture ? <span className="badge fixture">Fixture data</span> : null}
              </div>
              {analysis ? <MediaIndicators analysis={analysis} /> : null}
            </div>
            <TopicVisual
              topics={topics}
              publishers={articles.map((a) => a.publisher)}
              compact
              experience="briefing"
            />
          </div>
        </header>

        {analysis ? (
          <>
            <section className="story-section animate-rise">
              <h2 className="kicker">What happened</h2>
              <p style={{ margin: 0, maxWidth: "42rem", fontSize: "1.05rem" }}>
                {analysis.whatHappened}
              </p>
            </section>
            <section className="story-section">
              <h2 className="kicker">Why it matters</h2>
              <p style={{ margin: 0, maxWidth: "42rem" }}>{analysis.whyItMatters}</p>
            </section>
            <section className="story-section">
              <h2 className="kicker">Implications</h2>
              <p style={{ margin: 0, maxWidth: "42rem" }}>{analysis.implications}</p>
            </section>

            <details className="expandable story-section" open={false}>
              <summary style={{ fontFamily: "var(--sans)" }}>
                Verifiable citations & claims
              </summary>
              <div className="claim-list">
                {analysis.claims.map((claim) => (
                  <div key={claim.id} className="claim-item">
                    <span className="badge">{claim.label}</span> {claim.text}
                    {claim.uncertaintyNote ? (
                      <div className="muted" style={{ fontSize: "0.9rem", marginTop: "0.25rem" }}>
                        {claim.uncertaintyNote}
                      </div>
                    ) : null}
                    <ul style={{ margin: "0.45rem 0 0", paddingLeft: "1.1rem" }}>
                      {claim.citations.map((c) => (
                        <li key={c.url}>
                          <a href={c.url} target="_blank" rel="noopener noreferrer">
                            {c.publisher}
                            {c.title ? ` — ${c.title}` : ""}
                          </a>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </details>

            <details className="expandable story-section">
              <summary style={{ fontFamily: "var(--sans)" }}>Framing evidence</summary>
              <p>{analysis.framing.summary}</p>
              {analysis.framing.emotionalLanguage.length ? (
                <p className="muted" style={{ fontSize: "0.92rem" }}>
                  Emotional language noted: {analysis.framing.emotionalLanguage.join(", ")}
                </p>
              ) : (
                <p className="muted" style={{ fontSize: "0.92rem" }}>
                  No strong emotional lexicon detected in titles/snippets.
                </p>
              )}
              <ul style={{ paddingLeft: "1.1rem" }}>
                {analysis.framing.coverageDifferences.map((d) => (
                  <li key={`${d.publisher}-${d.emphasis}`}>
                    <strong>{d.publisher}:</strong> {d.emphasis}
                  </li>
                ))}
              </ul>
            </details>
          </>
        ) : (
          <section className="story-section">
            <p>No analysis stored for this cluster.</p>
          </section>
        )}

        <section className="story-section">
          <h2 className="kicker">Sources in cluster</h2>
          <ul className="source-list">
            {articles.map((a) => (
              <li key={a.id}>
                <a href={a.url} target="_blank" rel="noopener noreferrer">
                  {a.publisher}: {a.title}
                </a>
                <div className="muted" style={{ fontSize: "0.9rem", marginTop: "0.25rem" }}>
                  {a.snippet}
                  {a.isFixture ? " · Fixture" : ""}
                </div>
              </li>
            ))}
          </ul>
        </section>

        <DevPanel
          modelInfo={modelInfo}
          isFixture={isFixture}
          analysisModes={analysis ? [analysis.analysisMode] : []}
          warnings={analysis?.warnings ?? []}
        />
      </div>
    </main>
  );
}
