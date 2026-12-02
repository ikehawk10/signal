import type { StoryAnalysis } from "@signal/domain";

export function MediaIndicators({ analysis }: { analysis: StoryAnalysis }) {
  const leanSummary = analysis.sourceLeans
    .map((s) => `${s.publisher}: ${s.documented ? s.lean : "unknown"}`)
    .slice(0, 3)
    .join(" · ");

  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem", marginTop: "0.65rem" }}>
      <span className="badge" title="Documented source-level editorial lean when available">
        Lean {leanSummary || "unknown"}
      </span>
      <span className="badge" title="Framing / emotional language heuristic">
        Frame {analysis.framing.tone}
      </span>
      {analysis.framing.coverageDifferences.length > 1 ? (
        <span className="badge accent">Multi-source variance</span>
      ) : (
        <span className="badge">Single-source</span>
      )}
      <span className="badge">
        Claims{" "}
        {[...new Set(analysis.claims.map((c) => c.label))].join(" / ")}
      </span>
      {analysis.analysisMode !== "llm" ? (
        <span className="badge warn">{analysis.analysisMode}</span>
      ) : null}
    </div>
  );
}
