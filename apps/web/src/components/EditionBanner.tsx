export function EditionBanner({
  date,
  isFixture,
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
      </div>
    </section>
  );
}
