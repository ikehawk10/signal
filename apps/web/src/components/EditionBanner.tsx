export function EditionBanner({
  date,
  modelInfo,
  isFixture,
  warnings,
  title,
  subtitle,
}: {
  date?: string;
  modelInfo?: string;
  isFixture?: boolean;
  warnings?: string[];
  title: string;
  subtitle: string;
}) {
  return (
    <section style={{ padding: "1.5rem 0 0.5rem" }} className="animate-rise">
      <div className="kicker">{date ? `Edition · ${date}` : "Edition"}</div>
      <h1
        className="brand"
        style={{ fontSize: "clamp(1.8rem, 4vw, 2.6rem)", margin: "0.2rem 0 0.45rem" }}
      >
        {title}
      </h1>
      <p className="muted" style={{ maxWidth: "40rem", margin: 0 }}>
        {subtitle}
      </p>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem", marginTop: "0.85rem" }}>
        {isFixture ? <span className="badge fixture">Fixture / demo corpus labeled</span> : null}
        {modelInfo ? <span className="badge">Analysis · {modelInfo}</span> : null}
        {warnings?.length ? (
          <span className="badge warn">{warnings.length} pipeline warning(s)</span>
        ) : null}
      </div>
    </section>
  );
}
