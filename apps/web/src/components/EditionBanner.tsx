import { partitionWarnings, warningListKeys } from "@signal/domain";

function isDegraded(modelInfo?: string, warnings: string[] = []): boolean {
  const blob = `${modelInfo ?? ""} ${warnings.join(" ")}`.toLowerCase();
  return (
    blob.includes("degraded") ||
    blob.includes("heuristic") ||
    (!!modelInfo && !/openai|anthropic|llm|ollama/i.test(modelInfo) && /heuristic/i.test(modelInfo))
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
  const { consumer } = partitionWarnings(warnings);
  // Consumer surface: calm trust notes only — never raw RSS/HTTP/provider dumps.
  const consumerNotes = consumer
    .filter((w) => !TECH_LEAK.test(w))
    .slice(0, 3);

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
          <span className="badge degraded">
            DEGRADED · heuristic analysis
          </span>
        ) : null}
      </div>
      {degraded || consumerNotes.length ? (
        <div className="edition-trust-note" role="status">
          {degraded ? (
            <p style={{ margin: 0 }}>
              Analysis ran without a live model (or in an explicitly labeled degraded
              mode). Treat summaries as grounded heuristics over titles and snippets —
              not model-grade intelligence. Technical provider details stay in the
              Developer panel.
            </p>
          ) : null}
          {consumerNotes.length ? (
            <ul style={{ margin: degraded ? "0.45rem 0 0" : 0, paddingLeft: "1.1rem" }}>
              {warningListKeys(consumerNotes).map(({ key, warning }) => (
                <li key={key}>{warning}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

const TECH_LEAK = /\b(https?:\/\/|RSS fetch|status\s*\d{3}|ECONN|Ollama|tok\/s|TTFT)\b/i;
