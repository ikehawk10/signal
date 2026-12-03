import Link from "next/link";
import { notFound } from "next/navigation";
import {
  projectStoryLayers,
  STORY_EXPLORATION_PROMPTS,
} from "@signal/domain";
import { clearChatHistoryAction } from "@/app/preferences/feedback-actions";
import { DevPanel } from "@/components/DevPanel";
import { MediaIndicators } from "@/components/MediaIndicators";
import { SiteHeader } from "@/components/SiteHeader";
import { StoryChat } from "@/components/StoryChat";
import { StoryFeedback } from "@/components/StoryFeedback";
import { TopicVisual } from "@/components/TopicVisual";
import { getNotifications, getPipelineMetrics, getStory } from "@/lib/data";

export const dynamic = "force-dynamic";

export default async function StoryPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const [story, notifications, metrics] = await Promise.all([
    getStory(id),
    getNotifications(),
    getPipelineMetrics(),
  ]);
  if (!story) notFound();
  const unread = notifications.filter((n) => !n.read).length;
  const { cluster, articles, analysis, modelInfo, links, stages } = story;
  const topics = cluster.primaryTopics as string[];
  const isFixture = articles.some((a) => a.isFixture);
  const layers = analysis
    ? analysis.layers ?? projectStoryLayers(analysis)
    : null;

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
            <div className="story-meta-row">
              {topics.map((t) => (
                <span className="badge" key={t}>
                  {t}
                </span>
              ))}
              {isFixture ? <span className="badge fixture">Fixture data</span> : null}
              {cluster.stableKey ? (
                <span className="badge" title="Stable cluster key">
                  id:{cluster.stableKey.slice(0, 8)}
                </span>
              ) : null}
            </div>
            <TopicVisual
              topics={topics}
              publishers={articles.map((a) => a.publisher)}
              experience="briefing"
            />
            {analysis ? <MediaIndicators analysis={analysis} /> : null}
          </div>
        </header>

        {analysis?.ranking ? (
          <section className="story-section animate-rise">
            <h2 className="kicker">Why included</h2>
            <p style={{ margin: 0, maxWidth: "42rem" }}>{analysis.ranking.whyIncluded}</p>
            <p className="muted" style={{ fontSize: "0.9rem", maxWidth: "42rem" }}>
              {analysis.ranking.precisionNote}
              {analysis.ranking.filterBubbleGuard
                ? ` ${analysis.ranking.filterBubbleGuard}`
                : ""}
            </p>
          </section>
        ) : null}

        {analysis ? (
          <>
            <section className="story-section animate-rise">
              <h2 className="kicker">The development</h2>
              <p style={{ margin: 0, maxWidth: "42rem", fontSize: "1.05rem" }}>
                {layers?.development ?? analysis.whatHappened}
              </p>
            </section>
            <section className="story-section">
              <h2 className="kicker">The significance</h2>
              <p style={{ margin: 0, maxWidth: "42rem" }}>
                {layers?.significance ?? analysis.whyItMatters}
              </p>
            </section>
            <section className="story-section">
              <h2 className="kicker">The implications</h2>
              <p style={{ margin: 0, maxWidth: "42rem" }}>
                {layers?.implications ?? analysis.implications}
              </p>
            </section>

            <details className="expandable story-section">
              <summary style={{ fontFamily: "var(--sans)" }}>
                Deeper intelligence (context · evidence · disagreement · watch)
              </summary>
              <div style={{ maxWidth: "42rem" }}>
                <h3 className="kicker" style={{ marginTop: "1rem" }}>
                  The context
                </h3>
                {(layers?.context?.length ?? 0) > 0 ? (
                  <ul style={{ paddingLeft: "1.1rem" }}>
                    {layers!.context.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="muted">
                    No additional historical context in the evidence packet yet.
                  </p>
                )}

                <h3 className="kicker">The evidence</h3>
                {(layers?.evidence?.length ?? 0) > 0 ? (
                  <ul style={{ paddingLeft: "1.1rem" }}>
                    {layers!.evidence.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="muted">
                    Evidence limited to sourced claims below — packet may be discovery-only.
                  </p>
                )}
                {layers?.evidenceSufficiency ? (
                  <p className="muted" style={{ fontSize: "0.9rem" }}>
                    Sufficiency: {layers.evidenceSufficiency}
                    {layers.packetId ? ` · packet ${layers.packetId}` : ""}
                  </p>
                ) : null}

                <h3 className="kicker">The disagreement</h3>
                {(layers?.disagreement?.length ?? 0) > 0 ? (
                  <ul style={{ paddingLeft: "1.1rem" }}>
                    {layers!.disagreement.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="muted">No meaningful dispute lines recorded.</p>
                )}

                <h3 className="kicker">What to watch</h3>
                {(layers?.watch?.length ?? 0) > 0 ? (
                  <ul style={{ paddingLeft: "1.1rem" }}>
                    {layers!.watch.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="muted">No concrete watchpoints beyond implications.</p>
                )}

                {layers?.personalRelevance ? (
                  <>
                    <h3 className="kicker">Personal relevance</h3>
                    <p>{layers.personalRelevance}</p>
                  </>
                ) : null}

                <p className="muted" style={{ fontSize: "0.88rem", marginTop: "1rem" }}>
                  Ask in chat: {STORY_EXPLORATION_PROMPTS.slice(0, 3).join(" · ")}
                </p>
              </div>
            </details>

            {analysis.evidenceIntegrity ? (
              <details className="expandable story-section">
                <summary style={{ fontFamily: "var(--sans)" }}>
                  Evidence integrity
                </summary>
                <ul style={{ paddingLeft: "1.1rem" }}>
                  <li>
                    Grounded claims: {analysis.evidenceIntegrity.groundedClaimCount} ·
                    unsupported: {analysis.evidenceIntegrity.unsupportedClaimCount}
                  </li>
                  <li>Coverage mode: {analysis.evidenceIntegrity.coverageMode}</li>
                  {(analysis.evidenceIntegrity.trustNotes?.length
                    ? analysis.evidenceIntegrity.trustNotes
                    : [
                        "A citation URL proves grounding to provided sources — not that the claim is correct.",
                      ]
                  ).map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                  {analysis.evidenceIntegrity.independenceNotes.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                  {analysis.evidenceIntegrity.contradictionNotes.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                </ul>
              </details>
            ) : null}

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

            {stages?.length ? (
              <details className="expandable story-section">
                <summary style={{ fontFamily: "var(--sans)" }}>
                  Analysis checklist (single pass)
                </summary>
                <p className="muted" style={{ fontSize: "0.92rem" }}>
                  {analysis.analysisPass === "single_pass_llm"
                    ? "One LLM JSON completion mapped onto this checklist — not separately executed stage calls."
                    : "One heuristic pass mapped onto this checklist — not a multi-stage model pipeline."}
                </p>
                <ol style={{ paddingLeft: "1.1rem" }}>
                  {(
                    stages as Array<{
                      stage: string;
                      summary: string;
                      status: string;
                      execution?: string;
                    }>
                  ).map((s) => (
                    <li key={s.stage}>
                      <strong>{s.stage}</strong> [{s.status}
                      {s.execution ? ` · ${s.execution}` : ""}] — {s.summary}
                    </li>
                  ))}
                </ol>
              </details>
            ) : null}
          </>
        ) : (
          <section className="story-section">
            <p>No analysis stored for this cluster.</p>
          </section>
        )}

        <section className="story-section">
          <h2 className="kicker">Sources in cluster</h2>
          <ul className="source-list">
            {articles.map((a) => {
              const rel = links.find((l) => l.articleId === a.id)?.relationKind;
              return (
                <li key={a.id}>
                  <a href={a.url} target="_blank" rel="noopener noreferrer">
                    {a.publisher}: {a.title}
                  </a>
                  <div className="muted" style={{ fontSize: "0.9rem", marginTop: "0.25rem" }}>
                    {a.snippet}
                    {a.isFixture ? " · Fixture" : ""}
                    {rel ? ` · ${rel}` : ""}
                    {a.coverageMode ? ` · coverage:${a.coverageMode}` : ""}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>

        <StoryFeedback
          clusterId={id}
          narrativeId={cluster.narrativeId}
          title={cluster.canonicalTitle}
          topics={topics}
        />

        <StoryChat clusterId={id} />

        <form action={clearChatHistoryAction} style={{ marginTop: "0.75rem" }}>
          <input type="hidden" name="clusterId" value={id} />
          <button type="submit" className="btn secondary" style={{ fontSize: "0.85rem" }}>
            Clear conversation history for this story
          </button>
        </form>

        <DevPanel
          modelInfo={modelInfo}
          isFixture={isFixture}
          analysisModes={analysis ? [analysis.analysisMode] : []}
          warnings={analysis?.warnings ?? []}
          metrics={metrics}
        />
      </div>
    </main>
  );
}
