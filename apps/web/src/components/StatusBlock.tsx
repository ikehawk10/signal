export function EmptyState({
  title = "No edition yet",
  children,
}: {
  title?: string;
  children?: React.ReactNode;
}) {
  return (
    <section className="status-block animate-rise" role="status">
      <div className="kicker">Empty</div>
      <h2>{title}</h2>
      <div className="muted">
        {children ?? (
          <p>
            From the repo root run{" "}
            <code style={{ fontFamily: "var(--mono)" }}>pnpm run setup</code> (or{" "}
            <code style={{ fontFamily: "var(--mono)" }}>pnpm pipeline:fixture</code> after
            migrate/seed).
          </p>
        )}
      </div>
    </section>
  );
}

export function ErrorState({
  title = "Something went wrong",
  message,
}: {
  title?: string;
  message?: string;
}) {
  return (
    <section className="status-block animate-rise" role="alert">
      <div className="kicker">Error</div>
      <h2>{title}</h2>
      <p className="muted">{message ?? "Try regenerating the edition from Preferences."}</p>
    </section>
  );
}
