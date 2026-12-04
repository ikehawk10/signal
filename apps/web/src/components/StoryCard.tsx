import Link from "next/link";
import type { StoryAnalysis } from "@signal/domain";
import { MediaIndicators } from "./MediaIndicators";
import { TopicVisual } from "./TopicVisual";

export function StoryCard({
  clusterId,
  title,
  analysis,
  rank,
  experienceNote,
  isFixture,
  topics = [],
  publishers = [],
  variant = "standard",
  experience,
  mediaSrc,
  mediaAlt,
}: {
  clusterId: string;
  title: string;
  analysis: StoryAnalysis;
  rank?: number;
  experienceNote?: string;
  isFixture?: boolean;
  topics?: string[];
  publishers?: string[];
  variant?: "lead" | "standard" | "compact";
  experience?: string;
  /** Optional real media for the reserved slot (photography / chart). */
  mediaSrc?: string;
  mediaAlt?: string;
}) {
  const isLead = variant === "lead";
  const isCompact = variant === "compact";
  const hasMedia = Boolean(mediaSrc);
  const personalDim = analysis.ranking?.dimensions?.find(
    (d) => d.key === "personal_relevance",
  );
  const placement = analysis.ranking?.relevancePlacement;
  const placementNote = analysis.ranking?.relevancePlacementNote;
  const whyForYou = placementNote ?? personalDim?.note;
  const showWhyForYou =
    Boolean(whyForYou) &&
    (experience === "briefing" || experience === "following" || !experience);
  /** Not every story gets “Relevant to you” — only personal or both placements. */
  const showRelevantToYou =
    placement === "personally_relevant" || placement === "both";
  const globalBadge =
    placement === "globally_important"
      ? "Globally important"
      : placement === "worth_discovering"
        ? "Worth discovering"
        : null;
  const researchContextLine =
    analysis.layers?.context?.[0] ??
    analysis.layers?.evidence?.[0] ??
    null;
  const displayTitle = analysis.headline?.trim() || title;

  const meta = (
    <div className="story-meta-row">
      {typeof rank === "number" ? (
        <span className="kicker">{isLead ? "Lead story" : `No. ${rank}`}</span>
      ) : null}
      {experienceNote ? <span className="badge">{experienceNote}</span> : null}
      {showWhyForYou && showRelevantToYou ? (
        <span className="badge accent">Relevant to you</span>
      ) : null}
      {showWhyForYou && globalBadge ? (
        <span className="badge">{globalBadge}</span>
      ) : null}
      {isFixture ? <span className="badge fixture">Fixture data</span> : null}
      {analysis.analysisMode === "heuristic" ||
      analysis.warnings.some((w) => /DEGRADED/i.test(w)) ? (
        <span className="badge degraded">DEGRADED</span>
      ) : null}
    </div>
  );

  const body = (
    <>
      <h2 className="story-title">
        <Link href={`/story/${clusterId}`}>{displayTitle}</Link>
      </h2>
      <p style={{ margin: isLead ? "0 0 0.55rem" : "0.15rem 0 0.35rem", maxWidth: "40rem" }}>
        {analysis.whatHappened}
      </p>
      {!isCompact ? (
        <p className="muted" style={{ margin: "0.25rem 0 0", maxWidth: "40rem" }}>
          <strong style={{ color: "var(--ink-soft)", fontWeight: 560 }}>Why it matters.</strong>{" "}
          {analysis.whyItMatters}
        </p>
      ) : null}
      {!isCompact && researchContextLine ? (
        <p className="muted" style={{ margin: "0.35rem 0 0", maxWidth: "40rem" }}>
          <strong style={{ color: "var(--ink-soft)", fontWeight: 560 }}>
            From research.
          </strong>{" "}
          {researchContextLine}
        </p>
      ) : null}
      {showWhyForYou && whyForYou && !isCompact ? (
        <p className="muted" style={{ margin: "0.35rem 0 0", maxWidth: "40rem" }}>
          <strong style={{ color: "var(--ink-soft)", fontWeight: 560 }}>
            {showRelevantToYou
              ? "Why for you."
              : placement === "globally_important"
                ? "Why it leads."
                : placement === "worth_discovering"
                  ? "Why discover."
                  : "Why included."}
          </strong>{" "}
          {whyForYou}
        </p>
      ) : null}
      <MediaIndicators analysis={analysis} compact={isCompact} />
      {!isCompact ? (
        <details className="expandable" style={{ marginTop: "0.85rem" }}>
          <summary>Depth, citations & framing evidence</summary>
          <div className="panel">
            {analysis.ranking ? (
              <p style={{ marginTop: 0 }} className="muted">
                <strong style={{ color: "var(--ink-soft)" }}>Why included.</strong>{" "}
                {analysis.ranking.whyIncluded}
              </p>
            ) : null}
            {analysis.ranking?.filterBubbleGuard ? (
              <p className="muted" style={{ fontSize: "0.9rem" }}>
                {analysis.ranking.filterBubbleGuard}
              </p>
            ) : null}
            <p style={{ marginTop: analysis.ranking ? "0.75rem" : 0 }}>
              <strong>Implications.</strong> {analysis.implications}
            </p>
            <hr className="rule" style={{ margin: "0.85rem 0" }} />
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
            <hr className="rule" style={{ margin: "0.85rem 0" }} />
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
          </div>
        </details>
      ) : (
        <p style={{ marginTop: "0.65rem" }}>
          <Link href={`/story/${clusterId}`} style={{ color: "var(--accent)", fontSize: "0.92rem" }}>
            Open story →
          </Link>
        </p>
      )}
    </>
  );

  if (isLead) {
    return (
      <article className={`story-lead animate-rise${hasMedia ? " has-media" : ""}`}>
        <div className="story-copy">
          {meta}
          {!hasMedia ? (
            <TopicVisual
              topics={topics}
              publishers={publishers}
              experience={experience}
            />
          ) : null}
          {body}
        </div>
        {hasMedia ? (
          <TopicVisual
            topics={topics}
            publishers={publishers}
            experience={experience}
            src={mediaSrc}
            alt={mediaAlt}
          />
        ) : null}
      </article>
    );
  }

  return (
    <article className="story-supporting animate-rise">
      {isCompact ? (
        <div className={`story-compact-layout${hasMedia ? " has-media" : ""}`}>
          <TopicVisual
            topics={topics}
            publishers={publishers}
            compact
            experience={experience}
            src={mediaSrc}
            alt={mediaAlt}
          />
          <div>
            {meta}
            {body}
          </div>
        </div>
      ) : (
        <>
          {meta}
          {body}
        </>
      )}
    </article>
  );
}
