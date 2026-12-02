export function DevPanel({
  modelInfo,
  isFixture,
  warnings = [],
  analysisModes = [],
  extra,
}: {
  modelInfo?: string;
  isFixture?: boolean;
  warnings?: string[];
  analysisModes?: string[];
  extra?: React.ReactNode;
}) {
  const modes = [...new Set(analysisModes.filter(Boolean))];

  return (
    <details className="dev-panel">
      <summary>Developer panel · diagnostics</summary>
      <div className="dev-panel-body">
        <div>
          Analysis model: <code>{modelInfo ?? "unknown"}</code>
        </div>
        {modes.length ? (
          <div>
            Story analysis modes:{" "}
            <code>{modes.join(", ")}</code>
          </div>
        ) : null}
        <div>
          Corpus:{" "}
          <code>{isFixture ? "fixture / demo (labeled in UI)" : "live or mixed"}</code>
        </div>
        {warnings.length ? (
          <div>
            Pipeline warnings:
            <ul style={{ margin: "0.35rem 0 0", paddingLeft: "1.1rem" }}>
              {warnings.map((w) => (
                <li key={w}>
                  <code>{w}</code>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <div>
            Pipeline warnings: <code>none</code>
          </div>
        )}
        {extra}
        <p style={{ margin: "0.35rem 0 0", fontSize: "0.84rem" }}>
          Engineering diagnostics live here so the reading surface stays calm. Demo and
          fixture disclosures remain visible on stories and editions.
        </p>
      </div>
    </details>
  );
}
