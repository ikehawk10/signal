import Link from "next/link";

const NAV = [
  { href: "/briefing", label: "Briefing" },
  { href: "/horizon", label: "Horizon" },
  { href: "/following", label: "Following" },
  { href: "/discovery", label: "Discovery" },
  { href: "/preferences", label: "Preferences" },
] as const;

export function SiteHeader({
  current,
  unread = 0,
  experience = "briefing",
}: {
  current: string;
  unread?: number;
  experience?:
    | "briefing"
    | "horizon"
    | "following"
    | "discovery"
    | "preferences"
    | "story";
}) {
  return (
    <header className="site-header" data-experience={experience}>
      <div className="container">
        <div className="site-header-top">
          <div>
            <div className="kicker">Less noise. More understanding.</div>
            <Link href="/briefing" className="brand brand-link" aria-label="Signal home">
              Signal
            </Link>
          </div>
          <div className="muted" style={{ fontSize: "0.88rem", paddingBottom: "0.55rem" }}>
            Single-user edition
            {unread > 0 ? ` · ${unread} update${unread === 1 ? "" : "s"}` : ""}
          </div>
        </div>
        <div className="masthead-rule" />
        <nav className="nav" aria-label="Primary">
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
