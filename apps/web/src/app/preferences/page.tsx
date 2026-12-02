import { InterestCategorySchema } from "@signal/domain";
import { EditionBanner } from "@/components/EditionBanner";
import { SiteHeader } from "@/components/SiteHeader";
import {
  getNarratives,
  getNotifications,
  getPreferences,
} from "@/lib/data";
import { updatePreferencesAction } from "./actions";
import { RegenerateButton } from "./RegenerateButton";

export const dynamic = "force-dynamic";

const ALL = InterestCategorySchema.options;

export default async function PreferencesPage() {
  const [prefs, narratives, notifications] = await Promise.all([
    getPreferences(),
    getNarratives(),
    getNotifications(),
  ]);
  const unread = notifications.filter((n) => !n.read).length;
  const weightByCat = new Map(prefs.categories.map((c) => [c.category, c.weight]));

  return (
    <main>
      <SiteHeader current="/preferences" unread={unread} />
      <div className="container" style={{ paddingBottom: "4rem" }}>
        <EditionBanner
          title="Preferences"
          subtitle="Personalization shapes emphasis — it must not hide globally consequential news or erase unfamiliar perspectives."
        />

        <form action={updatePreferencesAction} style={{ padding: "1rem 0 2rem" }}>
          <h2 className="kicker">Categories & relative importance</h2>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))",
              gap: "0.85rem",
              margin: "0.75rem 0 1.25rem",
            }}
          >
            {ALL.map((category) => {
              const weight = weightByCat.get(category) ?? 0;
              return (
                <label
                  key={category}
                  style={{
                    borderTop: "1px solid var(--rule)",
                    borderBottom: "1px solid var(--rule)",
                    padding: "0.75rem 0.25rem",
                    display: "grid",
                    gap: "0.35rem",
                  }}
                >
                  <span>
                    <input
                      type="checkbox"
                      name={`cat_${category}`}
                      defaultChecked={weight > 0}
                    />{" "}
                    {category}
                  </span>
                  <input
                    type="number"
                    name={`weight_${category}`}
                    min={0}
                    max={1}
                    step={0.1}
                    defaultValue={weight || 0.5}
                  />
                </label>
              );
            })}
          </div>

          <div className="field">
            <label htmlFor="briefingLength">Briefing length (5–10)</label>
            <input
              id="briefingLength"
              name="briefingLength"
              type="number"
              min={5}
              max={10}
              defaultValue={prefs.briefingLength}
            />
          </div>

          <div className="field">
            <label htmlFor="depth">Depth</label>
            <select id="depth" name="depth" defaultValue={prefs.depth}>
              <option value="short">Short</option>
              <option value="standard">Standard</option>
            </select>
          </div>

          <div className="field">
            <label htmlFor="timezone">Timezone</label>
            <input
              id="timezone"
              name="timezone"
              defaultValue={prefs.timezone}
            />
          </div>

          <h2 className="kicker" style={{ marginTop: "1.5rem" }}>
            Followed narratives
          </h2>
          {narratives.map((n) => (
            <label key={n.id} style={{ display: "block", margin: "0.4rem 0" }}>
              <input
                type="checkbox"
                name={`follow_${n.id}`}
                defaultChecked={prefs.followedNarrativeIds.includes(n.id)}
              />{" "}
              {n.title}
            </label>
          ))}

          <h2 className="kicker" style={{ marginTop: "1.5rem" }}>
            Notifications
          </h2>
          <label style={{ display: "block", margin: "0.4rem 0" }}>
            <input
              type="checkbox"
              name="inAppMeaningfulUpdates"
              defaultChecked={prefs.notifications.inAppMeaningfulUpdates}
            />{" "}
            In-app meaningful-update notifications
          </label>
          <label style={{ display: "block", margin: "0.4rem 0" }}>
            <input
              type="checkbox"
              name="preparePushLater"
              defaultChecked={prefs.notifications.preparePushLater}
            />{" "}
            Prepare for future push (no external push infra in Phase 1)
          </label>

          <div style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap", marginTop: "1.25rem" }}>
            <button className="btn" type="submit">
              Save preferences
            </button>
          </div>
        </form>

        <hr className="rule" />
        <section style={{ padding: "0.5rem 0 2rem" }}>
          <h2 className="kicker">Pipeline</h2>
          <p className="muted">
            Regenerate today’s edition from fixture corpus (and live RSS if enabled). Requires
            local worker dependencies.
          </p>
          <RegenerateButton />
        </section>
      </div>
    </main>
  );
}
