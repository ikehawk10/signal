import { separateMediaIntelligence, type StoryAnalysis } from "@signal/domain";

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
  const separated = separateMediaIntelligence({
    framing: analysis.framing,
    sourceLeans: analysis.sourceLeans,
    disagreementLines: analysis.layers?.disagreement,
    evidenceQualityNotes: analysis.evidenceIntegrity?.trustNotes,
    evidenceSufficiency: analysis.layers?.evidenceSufficiency,
  });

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
                <dt>Orientation</dt>
                <dd>{leanSummary}</dd>
              </div>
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
                <dt>Evidence quality</dt>
                <dd style={{ fontSize: "0.9rem" }}>
                  {separated.evidenceQuality.slice(0, 2).join(" · ") || "—"}
                </dd>
              </div>
              <div>
                <dt>Factual disagreement</dt>
                <dd style={{ fontSize: "0.9rem" }}>
                  {separated.factualDisagreement[0] ??
                    "None recorded in layers/packet."}
                </dd>
              </div>
              <div>
                <dt>Note</dt>
                <dd className="muted" style={{ fontSize: "0.9rem" }}>
                  Orientation ≠ reliability ≠ framing. Unknown beats invented certainty.
                </dd>
              </div>
            </dl>
          </div>
        </details>
      ) : null}
    </div>
  );
}
