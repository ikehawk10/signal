import Link from "next/link";
import type { StoryAnalysis } from "@signal/domain";
import { MediaIndicators } from "./MediaIndicators";

export function StoryCard({
  clusterId,
  title,
  analysis,
  rank,
  experienceNote,
  isFixture,
}: {
  clusterId: string;
  title: string;
  analysis: StoryAnalysis;
  rank?: number;
  experienceNote?: string;
  isFixture?: boolean;
}) {
  return (
    <article className="animate-rise" style={{ padding: "1.35rem 0" }}>
      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "center" }}>
        {typeof rank === "number" ? <span className="kicker">No. {rank}</span> : null}
        {experienceNote ? <span className="badge">{experienceNote}</span> : null}
        {isFixture ? <span className="badge fixture">Fixture data</span> : null}
      </div>
      <h2 className="story-title" style={{ fontSize: "1.45rem" }}>
        <Link href={`/story/${clusterId}`}>{title}</Link>
      </h2>
      <p style={{ margin: "0.4rem 0 0.2rem" }}>{analysis.whatHappened}</p>
      <p className="muted" style={{ margin: "0.35rem 0 0" }}>
        <strong style={{ color: "var(--ink)", fontWeight: 600 }}>Why it matters.</strong>{" "}
        {analysis.whyItMatters}
      </p>
      <MediaIndicators analysis={analysis} />
      <details className="expandable" style={{ marginTop: "0.85rem" }}>
        <summary>Expand for depth, citations & framing evidence</summary>
        <div className="panel" style={{ padding: "1rem" }}>
          <p>
            <strong>Implications.</strong> {analysis.implications}
          </p>
          <hr className="rule" />
          <h3 className="kicker" style={{ marginBottom: "0.5rem" }}>
            Claims
          </h3>
          <ul style={{ paddingLeft: "1.1rem", margin: 0 }}>
            {analysis.claims.map((claim) => (
              <li key={claim.id} style={{ marginBottom: "0.65rem" }}>
                <span className="badge">{claim.label}</span> {claim.text}
                {claim.uncertaintyNote ? (
                  <div className="muted" style={{ fontSize: "0.9rem" }}>
                    {claim.uncertaintyNote}
                  </div>
                ) : null}
                <div style={{ fontSize: "0.9rem", marginTop: "0.25rem" }}>
                  {claim.citations.map((c) => (
                    <div key={`${claim.id}-${c.url}`}>
                      <a href={c.url} target="_blank" rel="noopener noreferrer">
                        {c.publisher}
                      </a>
                      {c.quoteSpan ? (
                        <span className="muted"> — “{c.quoteSpan}”</span>
                      ) : null}
                    </div>
                  ))}
                </div>
              </li>
            ))}
          </ul>
          <hr className="rule" />
          <h3 className="kicker" style={{ marginBottom: "0.5rem" }}>
            Framing evidence
          </h3>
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
          <p className="muted" style={{ fontSize: "0.88rem" }}>
            Political lean ≠ factual reliability. Unknown is preferred over invented certainty.
          </p>
        </div>
      </details>
    </article>
  );
}
