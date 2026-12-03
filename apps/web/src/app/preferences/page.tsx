import { InterestCategorySchema } from "@signal/domain";
import { DevPanel } from "@/components/DevPanel";
import { EditionBanner } from "@/components/EditionBanner";
import { SiteHeader } from "@/components/SiteHeader";
import {
  getLatestEdition,
  getNarratives,
  getNotifications,
  getPreferences,
} from "@/lib/data";
import { updatePreferencesAction } from "./actions";
import { RegenerateButton } from "./RegenerateButton";

export const dynamic = "force-dynamic";

const ALL = InterestCategorySchema.options;

export default async function PreferencesPage() {
  const [prefs, narratives, notifications, edition] = await Promise.all([
    getPreferences(),
    getNarratives(),
    getNotifications(),
    getLatestEdition(),
  ]);
  const unread = notifications.filter((n) => !n.read).length;
  const weightByCat = new Map(prefs.categories.map((c) => [c.category, c.weight]));

  return (
    <main className="experience-shell" data-experience="preferences">
      <SiteHeader current="/preferences" unread={unread} experience="preferences" />
      <div className="container" style={{ paddingBottom: "3.5rem" }}>
        <EditionBanner
          title="Preferences"
          subtitle="Personalization shapes emphasis — it must not hide globally consequential news or erase unfamiliar perspectives."
          experience="preferences"
        />

        <p className="muted" style={{ maxWidth: "42rem", margin: "0.5rem 0 0" }}>
          Weights are explicit and inspectable (“why for you” on stories). A global-consequence
          floor keeps major news visible; Discovery reserves outsider slots so preferences
          cannot collapse into a filter bubble. Story chat keeps a bounded memory window —
          recent turns only, not an endless transcript.
        </p>

        <form action={updatePreferencesAction} style={{ padding: "1.25rem 0 2rem" }}>
          <h2 className="kicker">Categories & relative importance</h2>
          <div className="pref-grid">
            {ALL.map((category) => {
              const weight = weightByCat.get(category) ?? 0;
              return (
                <label key={category} className="pref-item">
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
                    aria-label={`${category} weight`}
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
            <input id="timezone" name="timezone" defaultValue={prefs.timezone} />
          </div>

          <h2 className="kicker" style={{ marginTop: "1.5rem" }}>
            Followed narratives
          </h2>
          {narratives.map((n) => (
            <label key={n.id} style={{ display: "block", margin: "0.45rem 0" }}>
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
          <label style={{ display: "block", margin: "0.45rem 0" }}>
            <input
              type="checkbox"
              name="inAppMeaningfulUpdates"
              defaultChecked={prefs.notifications.inAppMeaningfulUpdates}
            />{" "}
            In-app meaningful-update notifications
          </label>
          <label style={{ display: "block", margin: "0.45rem 0" }}>
            <input
              type="checkbox"
              name="preparePushLater"
              defaultChecked={prefs.notifications.preparePushLater}
            />{" "}
            Prepare for future push (no external push infra in Phase 1)
          </label>

          <div
            style={{
              display: "flex",
              gap: "0.75rem",
              flexWrap: "wrap",
              marginTop: "1.35rem",
            }}
          >
            <button className="btn" type="submit">
              Save preferences
            </button>
          </div>
        </form>

        <hr className="rule" />
        <section style={{ padding: "1.15rem 0 1rem" }}>
          <h2 className="kicker">Pipeline</h2>
          <p className="muted" style={{ maxWidth: "38rem" }}>
            Regenerate today’s edition from fixture corpus (and live RSS if enabled).
            Requires local worker dependencies.
          </p>
          <RegenerateButton />
        </section>

        <DevPanel
          modelInfo={edition?.modelInfo}
          isFixture={edition?.isFixture}
          warnings={(edition?.warningsJson as string[]) ?? []}
          extra={
            <div>
              Edition date: <code>{edition?.editionDate ?? "none"}</code>
            </div>
          }
        />
      </div>
    </main>
  );
}
