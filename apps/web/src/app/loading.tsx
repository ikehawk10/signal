export default function Loading() {
  return (
    <main className="experience-shell" data-experience="briefing">
      <div className="container" style={{ padding: "3rem 0" }}>
        <div className="kicker animate-fade">Loading</div>
        <h1
          className="brand animate-rise"
          style={{ fontSize: "clamp(1.8rem, 4vw, 2.4rem)", margin: "0.35rem 0" }}
        >
          Preparing your edition…
        </h1>
        <p className="muted animate-rise" style={{ maxWidth: "28rem" }}>
          Gathering today’s stories, citations, and media-intelligence notes.
        </p>
        <div
          className="animate-fade"
          style={{
            marginTop: "1.75rem",
            height: 2,
            background: "var(--rule)",
            position: "relative",
            overflow: "hidden",
          }}
          aria-hidden="true"
        >
          <div
            style={{
              position: "absolute",
              inset: 0,
              width: "40%",
              background: "var(--accent)",
              animation: "rule-draw 1.1s ease-in-out infinite alternate",
            }}
          />
        </div>
      </div>
    </main>
  );
}
