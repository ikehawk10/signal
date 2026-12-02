function isDegraded(modelInfo?: string, warnings: string[] = []): boolean {
  const blob = `${modelInfo ?? ""} ${warnings.join(" ")}`.toLowerCase();
  return (
    blob.includes("degraded") ||
    blob.includes("heuristic") ||
    (!!modelInfo && !/openai|anthropic|llm/i.test(modelInfo) && /heuristic/i.test(modelInfo))
  );
}

export function EditionBanner({
  date,
  modelInfo,
  isFixture,
  warnings = [],
  title,
  subtitle,
  experience = "briefing",
}: {
  date?: string;
  modelInfo?: string;
  isFixture?: boolean;
  warnings?: string[];
  title: string;
  subtitle: string;
  experience?:
    | "briefing"
    | "horizon"
    | "following"
    | "discovery"
    | "preferences";
}) {
  const degraded = isDegraded(modelInfo, warnings);
  const consumerWarnings = warnings.filter(
    (w) =>
      /degraded|heuristic|fixture|live rss skipped|mixed|no llm/i.test(w) ||
      w.length < 160,
  ).slice(0, 4);

  return (
    <section className="edition-banner animate-rise" data-experience={experience}>
      <div className="kicker experience-label">
        <span className="experience-mark" aria-hidden="true" />
        {date ? `Edition · ${date}` : "Edition"}
      </div>
      <h1
        className="brand"
        style={{ fontSize: "clamp(1.75rem, 3.6vw, 2.35rem)", margin: "0.35rem 0 0.5rem" }}
      >
        {title}
      </h1>
      <p className="muted" style={{ maxWidth: "38rem", margin: 0, fontSize: "1.02rem" }}>
        {subtitle}
      </p>
      <div className="story-meta-row" style={{ marginTop: "0.95rem" }}>
        {isFixture ? <span className="badge fixture">Fixture / demo corpus</span> : null}
        {!isFixture ? <span className="badge">Live or mixed corpus</span> : null}
        {degraded ? (
          <span className="badge degraded" title={modelInfo}>
            DEGRADED · heuristic analysis
          </span>
        ) : modelInfo ? (
          <span className="badge" title={modelInfo}>
            Model · {modelInfo}
          </span>
        ) : null}
      </div>
      {degraded || consumerWarnings.length ? (
        <div className="edition-trust-note" role="status">
          {degraded ? (
            <p style={{ margin: 0 }}>
              Analysis ran without a live LLM API key (or fell back). Treat summaries as
              grounded heuristics over titles/snippets — not model-grade intelligence.
              {modelInfo ? (
                <>
                  {" "}
                  <code>{modelInfo}</code>
                </>
              ) : null}
            </p>
          ) : null}
          {consumerWarnings.length ? (
            <ul style={{ margin: degraded ? "0.45rem 0 0" : 0, paddingLeft: "1.1rem" }}>
              {consumerWarnings.map((w) => (
                <li key={w}>
                  <code style={{ fontSize: "0.86rem" }}>{w}</code>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
