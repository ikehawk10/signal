import {
  partitionWarnings,
  warningListKeys,
  type PipelineMetrics,
} from "@signal/domain";
import { LlmStatus } from "./LlmStatus";

export function DevPanel({
  modelInfo,
  isFixture,
  warnings = [],
  analysisModes = [],
  metrics,
  editionVersion,
  extra,
}: {
  modelInfo?: string;
  isFixture?: boolean;
  warnings?: string[];
  analysisModes?: string[];
  metrics?: PipelineMetrics | null;
  editionVersion?: number;
  extra?: React.ReactNode;
}) {
  const modes = [...new Set(analysisModes.filter(Boolean))];
  const { technical } = partitionWarnings(warnings);
  // Full original warning list belongs here — banner already filtered for consumers.
  const panelWarnings = warnings;

  return (
    <details className="dev-panel">
      <summary>Developer panel · pipeline diagnostics</summary>
      <div className="dev-panel-body">
        <div>
          Analysis model: <code>{modelInfo ?? "unknown"}</code>
        </div>
        {typeof editionVersion === "number" ? (
          <div>
            Edition version: <code>v{editionVersion}</code>
          </div>
        ) : null}
        {modes.length ? (
          <div>
            Story analysis modes: <code>{modes.join(", ")}</code>
          </div>
        ) : null}
        <div>
          Corpus:{" "}
          <code>{isFixture ? "fixture / demo (labeled in UI)" : "live or mixed"}</code>
        </div>
        <LlmStatus />
        {metrics ? (
          <div style={{ marginTop: "0.55rem" }}>
            <div className="kicker">Pipeline metrics</div>
            <ul style={{ margin: "0.35rem 0 0", paddingLeft: "1.1rem" }}>
              <li>
                Mode <code>{metrics.mode}</code> · articles{" "}
                <code>
                  {metrics.articlesInserted}/{metrics.articlesSeen}
                </code>{" "}
                · clusters <code>{metrics.clustersBuilt}</code> · analyses{" "}
                <code>{metrics.analysesCompleted}</code>
              </li>
              {metrics.llm ? (
                <li>
                  Edition LLM <code>{metrics.llm.provider}</code>
                  {metrics.llm.model ? (
                    <>
                      {" "}
                      · model <code>{metrics.llm.model}</code>
                    </>
                  ) : null}{" "}
                  · calls <code>{metrics.llm.calls}</code> · cache{" "}
                  <code>{metrics.llm.cacheHits}</code> · this edition ~$
                  <code>{metrics.llm.estimatedCostUsd.toFixed(4)}</code>
                  {typeof metrics.llm.cumulativeSpendUsd === "number" ? (
                    <>
                      {" "}
                      · cumulative ~$
                      <code>{metrics.llm.cumulativeSpendUsd.toFixed(4)}</code>
                    </>
                  ) : null}
                  {metrics.llm.runtimeProvider &&
                  metrics.llm.runtimeProvider !== metrics.llm.provider ? (
                    <>
                      {" "}
                      · runtime now <code>{metrics.llm.runtimeProvider}</code>
                      {metrics.llm.runtimeModel ? (
                        <>
                          /<code>{metrics.llm.runtimeModel}</code>
                        </>
                      ) : null}
                    </>
                  ) : null}{" "}
                  · <code>{metrics.llm.totalLatencyMs}ms</code>
                  {typeof metrics.llm.validationFailures === "number" ? (
                    <>
                      {" "}
                      · validation fails{" "}
                      <code>{metrics.llm.validationFailures}</code>
                    </>
                  ) : null}
                  {typeof metrics.llm.cacheSavingsUsd === "number" &&
                  metrics.llm.cacheSavingsUsd > 0 ? (
                    <>
                      {" "}
                      · cache save ~$
                      <code>{metrics.llm.cacheSavingsUsd.toFixed(4)}</code>
                    </>
                  ) : null}
                  {typeof metrics.llm.inputTokens === "number" ? (
                    <>
                      {" "}
                      · tok in/out/reason{" "}
                      <code>
                        {metrics.llm.inputTokens}/
                        {metrics.llm.outputTokens ?? "—"}/
                        {metrics.llm.reasoningTokens ?? "—"}
                      </code>
                      {typeof metrics.llm.cachedInputTokens === "number" &&
                      metrics.llm.cachedInputTokens > 0 ? (
                        <>
                          {" "}
                          · cached in{" "}
                          <code>{metrics.llm.cachedInputTokens}</code>
                        </>
                      ) : null}
                    </>
                  ) : null}
                  {typeof metrics.llm.remainingBudgetUsd === "number" ? (
                    <>
                      {" "}
                      · budget left ~$
                      <code>{metrics.llm.remainingBudgetUsd.toFixed(4)}</code>
                    </>
                  ) : null}
                  {metrics.llm.degraded ? " · DEGRADED" : ""}
                </li>
              ) : null}
              <li>
                <span className="kicker" style={{ display: "inline" }}>
                  Registry / ingestion
                </span>
                {": "}
                {metrics.sourceHealth?.length ? (
                  metrics.sourceHealth
                    .map((s) => `${s.name}:${s.ok ? "ok" : "fail"}`)
                    .join(" · ")
                ) : (
                  <code>fixture-only run (no live feed health)</code>
                )}
              </li>
              {metrics.phase4 ? (
                <li>
                  Phase 4 funnel · research{" "}
                  <code>{metrics.phase4.researchEnabled ? "on" : "off"}</code>
                  {typeof metrics.phase4.sourcesEnabled === "number" ? (
                    <>
                      {" · "}sources{" "}
                      <code>
                        {metrics.phase4.sourcesHealthy ?? "?"}/
                        {metrics.phase4.sourcesEnabled}
                      </code>
                    </>
                  ) : null}
                  {typeof metrics.phase4.articlesDiscovered === "number" ? (
                    <>
                      {" · "}discovered{" "}
                      <code>{metrics.phase4.articlesDiscovered}</code>
                    </>
                  ) : null}
                  {metrics.phase4.gdeltEnabled ? (
                    <>
                      {" · "}gdelt <code>{metrics.phase4.gdeltArticles ?? 0}</code>
                    </>
                  ) : null}
                  {" · "}queries{" "}
                  <code>{metrics.phase4.researchQueriesExecuted}</code>
                  {" · "}docs <code>{metrics.phase4.documentsRetrieved}</code>
                  {" · "}packets{" "}
                  <code>{metrics.phase4.evidencePacketsBuilt}</code>
                  {" · "}verify fails{" "}
                  <code>{metrics.phase4.verificationFailures}</code>
                  {" · "}primary{" "}
                  <code>{metrics.phase4.primarySourceCoverageCount}</code>
                  {typeof metrics.phase4.independentSourcesPerEventAvg ===
                  "number" ? (
                    <>
                      {" · "}indep/event avg{" "}
                      <code>
                        {metrics.phase4.independentSourcesPerEventAvg.toFixed(1)}
                      </code>
                    </>
                  ) : null}
                  {metrics.phase4.editionCompletion ? (
                    <>
                      {" · "}edition{" "}
                      <code>{metrics.phase4.editionCompletion}</code>
                    </>
                  ) : null}
                  {metrics.phase4.costByStage?.length ? (
                    <>
                      {" · "}cost stages{" "}
                      <code>
                        {metrics.phase4.costByStage
                          .map((s) => {
                            const scope = /cumulative/i.test(s.stage)
                              ? "cum"
                              : "edition";
                            return `${s.stage}(${scope}):$${s.spentUsd.toFixed(4)}`;
                          })
                          .join(" · ")}
                      </code>
                    </>
                  ) : null}
                </li>
              ) : (
                <li>
                  Phase 4 funnel: <code>not populated</code> (contracts ready;
                  siblings fill when research path is live)
                </li>
              )}
            </ul>
          </div>
        ) : null}
        {panelWarnings.length ? (
          <div>
            Pipeline warnings (full — including feed/HTTP/provider detail withheld from the banner):
            <ul style={{ margin: "0.35rem 0 0", paddingLeft: "1.1rem" }}>
              {warningListKeys(panelWarnings).map(({ key, warning }) => (
                <li key={key}>
                  <code>{warning}</code>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <div>
            Pipeline warnings: <code>none</code>
          </div>
        )}
        {technical.length ? (
          <div style={{ marginTop: "0.45rem" }}>
            Technical diagnostics routed out of consumer UI:{" "}
            <code>{technical.length}</code>
          </div>
        ) : null}
        {extra}
        <p style={{ margin: "0.35rem 0 0", fontSize: "0.84rem" }}>
          Engineering diagnostics live here so the reading surface stays calm. Demo and
          fixture disclosures remain visible on stories and editions. Citation URLs prove
          grounding, not correctness.
        </p>
      </div>
    </details>
  );
}
