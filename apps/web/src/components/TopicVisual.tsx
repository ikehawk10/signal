const TOPIC_COLORS: Record<string, [string, string]> = {
  world: ["#2a4558", "#152836"],
  politics: ["#3a4554", "#1e2530"],
  business: ["#1f4a52", "#123038"],
  technology: ["#2c3f5c", "#172536"],
  science: ["#35524a", "#1c322c"],
  climate: ["#3d5a45", "#223528"],
  health: ["#4a4e5c", "#2a2e38"],
  culture: ["#5a4a3c", "#352a22"],
  security: ["#3a3f4a", "#1f232a"],
  local: ["#4a5550", "#2a322e"],
};

const EXPERIENCE_TINT: Record<string, [string, string]> = {
  briefing: ["#0d4f5c", "#123038"],
  horizon: ["#2f4a6e", "#172536"],
  following: ["#2f5d4a", "#1c322c"],
  discovery: ["#6b5a3e", "#352a22"],
};

function topicPair(topics: string[], experience?: string): [string, string] {
  if (experience && EXPERIENCE_TINT[experience]) {
    const tint = EXPERIENCE_TINT[experience]!;
    const key = (topics[0] ?? "world").toLowerCase();
    const base = TOPIC_COLORS[key] ?? TOPIC_COLORS.world!;
    return [tint[0], base[1]];
  }
  const key = (topics[0] ?? "world").toLowerCase();
  return TOPIC_COLORS[key] ?? TOPIC_COLORS.world!;
}

/**
 * Reserved media slot for story photography / charts.
 * Without `src`, renders a minimal topic mark — not a fake photo block —
 * so hierarchy stays typographic until real media is wired in.
 */
export function TopicVisual({
  topics = [],
  publishers = [],
  compact = false,
  experience,
  src,
  alt,
}: {
  topics?: string[];
  publishers?: string[];
  compact?: boolean;
  experience?: string;
  /** Optional real photography or chart asset. When set, the slot expands. */
  src?: string;
  alt?: string;
}) {
  const [a, b] = topicPair(topics, experience);
  const label = topics[0] ?? "Story";
  const mark = label.slice(0, 1).toUpperCase();
  const caption = [label, publishers[0] ? `· ${publishers[0]}` : null]
    .filter(Boolean)
    .join(" ");
  const filled = Boolean(src);
  const sizeClass = compact ? "media-slot--compact" : "media-slot--lead";

  return (
    <figure
      className={`media-slot ${sizeClass} ${filled ? "is-filled" : "is-empty"} animate-fade`}
      style={
        {
          ["--topic-a" as string]: a,
          ["--topic-b" as string]: b,
        } as React.CSSProperties
      }
      data-media={filled ? "image" : "placeholder"}
      aria-hidden={filled ? undefined : true}
    >
      {filled ? (
        <img
          className="media-slot-image"
          src={src}
          alt={alt || `Illustration for ${label}`}
        />
      ) : (
        <div className="media-slot-fallback">
          <span className="media-slot-accent" />
          <span className="media-slot-mark">{mark}</span>
          <span className="media-slot-caption">{caption}</span>
        </div>
      )}
    </figure>
  );
}
