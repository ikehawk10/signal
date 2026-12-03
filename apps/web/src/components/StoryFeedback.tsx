import { submitStoryFeedbackAction } from "@/app/preferences/feedback-actions";

const ACTIONS: Array<{ kind: string; label: string }> = [
  { kind: "more_like_this", label: "More like this" },
  { kind: "less_like_this", label: "Less like this" },
  { kind: "already_knew", label: "Already knew this" },
  { kind: "particularly_useful", label: "Particularly useful" },
  { kind: "follow_development", label: "Follow this development" },
  { kind: "unfollow", label: "Unfollow" },
  { kind: "not_relevant", label: "Not relevant" },
];

export function StoryFeedback({
  clusterId,
  narrativeId,
  title,
  topics,
}: {
  clusterId: string;
  narrativeId?: string | null;
  title: string;
  topics: string[];
}) {
  const category = topics[0] ?? "";
  return (
    <section className="story-section" aria-label="Story feedback">
      <h2 className="kicker">Feedback</h2>
      <p className="muted" style={{ marginTop: 0, maxWidth: "40rem" }}>
        Lightweight signals become inspectable preference updates — never engagement
        optimization. Globally consequential news stays eligible.
      </p>
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: "0.5rem",
          marginTop: "0.65rem",
        }}
      >
        {ACTIONS.map((a) => (
          <form key={a.kind} action={submitStoryFeedbackAction}>
            <input type="hidden" name="kind" value={a.kind} />
            <input type="hidden" name="clusterId" value={clusterId} />
            <input type="hidden" name="narrativeId" value={narrativeId ?? ""} />
            <input type="hidden" name="title" value={title} />
            <input type="hidden" name="topics" value={topics.join(",")} />
            <input type="hidden" name="category" value={category} />
            <button type="submit" className="btn secondary" style={{ fontSize: "0.85rem" }}>
              {a.label}
            </button>
          </form>
        ))}
      </div>
    </section>
  );
}
