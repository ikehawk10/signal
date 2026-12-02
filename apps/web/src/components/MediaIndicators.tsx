import type { StoryAnalysis } from "@signal/domain";

function formatLean(lean: string) {
  return lean.replaceAll("_", "-");
}

export function MediaIndicators({
  analysis,
  compact = false,
}: {
  analysis: StoryAnalysis;
  compact?: boolean;
}) {
  const leans = analysis.sourceLeans.slice(0, 4);
  const leanSummary =
    leans.length > 0
      ? leans
          .map((s) => `${s.publisher} (${s.documented ? formatLean(s.lean) : "unknown"})`)
          .join(" · ")
      : "unknown";

  const claimLabels = [...new Set(analysis.claims.map((c) => c.label))].join(" / ");
  const multiSource = analysis.framing.coverageDifferences.length > 1;

  return (
    <div className="media-intel">
      <p className="lean-line">
        <strong>Source lean</strong> — {leanSummary}
      </p>
      {!compact ? (
        <details>
          <summary>Media intelligence</summary>
          <div className="media-intel-body">
            <dl className="media-intel-grid">
              <div>
                <dt>Framing</dt>
                <dd>{analysis.framing.tone}</dd>
              </div>
              <div>
                <dt>Coverage</dt>
                <dd>{multiSource ? "Multi-source variance" : "Single-source"}</dd>
              </div>
              <div>
                <dt>Claims</dt>
                <dd>{claimLabels || "—"}</dd>
              </div>
              <div>
                <dt>Note</dt>
                <dd className="muted" style={{ fontSize: "0.9rem" }}>
                  Political lean ≠ factual reliability. Unknown is preferred over invented
                  certainty.
                </dd>
              </div>
            </dl>
          </div>
        </details>
      ) : null}
    </div>
  );
}
