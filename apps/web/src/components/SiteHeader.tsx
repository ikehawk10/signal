import Link from "next/link";

const NAV = [
  { href: "/briefing", label: "The Briefing" },
  { href: "/horizon", label: "The Horizon" },
  { href: "/following", label: "Following" },
  { href: "/discovery", label: "The Discovery" },
  { href: "/preferences", label: "Preferences" },
] as const;

export function SiteHeader({
  current,
  unread = 0,
}: {
  current: string;
  unread?: number;
}) {
  return (
    <header style={{ padding: "1.75rem 0 0.5rem" }}>
      <div className="container">
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "baseline",
            gap: "1rem",
            flexWrap: "wrap",
          }}
        >
          <div>
            <div className="kicker">Less noise. More understanding.</div>
            <Link href="/briefing" className="brand" style={{ fontSize: "2.35rem" }}>
              Signal
            </Link>
          </div>
          <div className="muted" style={{ fontSize: "0.92rem" }}>
            Single-user edition
            {unread > 0 ? ` · ${unread} update${unread === 1 ? "" : "s"}` : ""}
          </div>
        </div>
        <div className="masthead-rule" style={{ marginTop: "0.85rem" }} />
        <nav
          className="nav"
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: "0.9rem 1.25rem",
            padding: "0.85rem 0 0.25rem",
            fontSize: "0.95rem",
          }}
        >
          {NAV.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              aria-current={current === item.href ? "page" : undefined}
            >
              {item.label}
            </Link>
          ))}
        </nav>
      </div>
    </header>
  );
}
