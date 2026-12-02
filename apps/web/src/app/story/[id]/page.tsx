import Link from "next/link";
import { notFound } from "next/navigation";
import { MediaIndicators } from "@/components/MediaIndicators";
import { SiteHeader } from "@/components/SiteHeader";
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

  return (
    <main>
      <SiteHeader current="" unread={unread} />
      <div className="container" style={{ paddingBottom: "4rem" }}>
        <p style={{ marginTop: "1.25rem" }}>
          <Link href="/briefing">← Back to The Briefing</Link>
        </p>
        <div className="kicker">Story cluster</div>
        <h1 className="brand" style={{ fontSize: "clamp(1.7rem, 4vw, 2.4rem)" }}>
          {cluster.canonicalTitle}
        </h1>
        <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap", margin: "0.75rem 0" }}>
          {(cluster.primaryTopics as string[]).map((t) => (
            <span className="badge" key={t}>
              {t}
            </span>
          ))}
          <span className="badge">model · {modelInfo}</span>
          {articles.some((a) => a.isFixture) ? (
            <span className="badge fixture">Fixture data</span>
          ) : null}
        </div>

        {analysis ? (
          <>
            <MediaIndicators analysis={analysis} />
            <section style={{ marginTop: "1.25rem" }}>
              <h2 className="kicker">What happened</h2>
              <p>{analysis.whatHappened}</p>
              <h2 className="kicker">Why it matters</h2>
              <p>{analysis.whyItMatters}</p>
              <h2 className="kicker">Implications</h2>
              <p>{analysis.implications}</p>
            </section>
            <hr className="rule" />
            <section>
              <h2 className="kicker">Verifiable citations</h2>
              {analysis.claims.map((claim) => (
                <div key={claim.id} style={{ marginBottom: "1rem" }}>
                  <span className="badge">{claim.label}</span> {claim.text}
                  <ul>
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
            </section>
          </>
        ) : (
          <p>No analysis stored for this cluster.</p>
        )}

        <hr className="rule" />
        <section>
          <h2 className="kicker">Sources in cluster</h2>
          <ul>
            {articles.map((a) => (
              <li key={a.id} style={{ marginBottom: "0.65rem" }}>
                <a href={a.url} target="_blank" rel="noopener noreferrer">
                  {a.publisher}: {a.title}
                </a>
                <div className="muted" style={{ fontSize: "0.9rem" }}>
                  {a.snippet}
                  {a.isFixture ? " · Fixture" : ""}
                </div>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </main>
  );
}
