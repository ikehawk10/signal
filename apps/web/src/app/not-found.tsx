import Link from "next/link";

export default function NotFound() {
  return (
    <main className="experience-shell" data-experience="briefing">
      <div className="container">
        <section className="status-block animate-rise" role="alert">
          <div className="kicker">Not found</div>
          <h2>This page isn’t in today’s edition.</h2>
          <p className="muted">
            The story or route may have moved, or the edition hasn’t been generated yet.
          </p>
          <div style={{ marginTop: "1rem" }}>
            <Link className="btn secondary" href="/briefing">
              Return to The Briefing
            </Link>
          </div>
        </section>
      </div>
    </main>
  );
}
