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
import {
  clearInferredInterestsAction,
  removeInferredInterestAction,
} from "./feedback-actions";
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
          Explicit interests and inspectable inferred interests are stored locally by
          default. A global-consequence floor keeps major news visible; muted topics
          dampen but do not erase consequential coverage. See{" "}
          <code>docs/PRIVACY_PERSONALIZATION.md</code> for retention details.
        </p>

        <form action={updatePreferencesAction} style={{ padding: "1.25rem 0 2rem" }}>
          <h2 className="kicker">Explicit categories & relative importance</h2>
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
            <label htmlFor="geographicRegions">Geographic relevance (comma-separated)</label>
            <input
              id="geographicRegions"
              name="geographicRegions"
              defaultValue={prefs.geographicRegions.join(", ")}
              placeholder="e.g. Midwest, EU, Taiwan Strait"
            />
          </div>

          <div className="field">
            <label htmlFor="professionalInterests">
              Professional interests (comma-separated)
            </label>
            <input
              id="professionalInterests"
              name="professionalInterests"
              defaultValue={prefs.professionalInterests.join(", ")}
              placeholder="e.g. energy markets, public health ops"
            />
          </div>

          <div className="field">
            <label htmlFor="mutedTopics">Muted topics (comma-separated)</label>
            <input
              id="mutedTopics"
              name="mutedTopics"
              defaultValue={prefs.mutedTopics.join(", ")}
              placeholder="Topics to dampen — consequential floor still applies"
            />
          </div>

          <div className="field">
            <label htmlFor="globalPersonalBalance">
              Global ↔ personal balance ({prefs.globalPersonalBalance.toFixed(2)})
            </label>
            <input
              id="globalPersonalBalance"
              name="globalPersonalBalance"
              type="number"
              min={0}
              max={1}
              step={0.05}
              defaultValue={prefs.globalPersonalBalance}
            />
            <p className="muted" style={{ fontSize: "0.88rem", margin: "0.25rem 0 0" }}>
              0 leans global consequence; 1 leans personal match. Floor still protects
              major news.
            </p>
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
            <label htmlFor="depth">Preferred depth</label>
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
            Discovery preferences
          </h2>
          <label style={{ display: "block", margin: "0.45rem 0" }}>
            <input
              type="checkbox"
              name="discoveryEnabled"
              defaultChecked={prefs.discovery.enabled}
            />{" "}
            Enable Discovery outsider slots
          </label>
          <label style={{ display: "block", margin: "0.45rem 0" }}>
            <input
              type="checkbox"
              name="discoveryConstructive"
              defaultChecked={prefs.discovery.preferConstructive}
            />{" "}
            Prefer constructive / restorative angles when available
          </label>
          <div className="field">
            <label htmlFor="discoveryMaxItems">Discovery max items (0–4)</label>
            <input
              id="discoveryMaxItems"
              name="discoveryMaxItems"
              type="number"
              min={0}
              max={4}
              defaultValue={prefs.discovery.maxItems}
            />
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
              name="quietRepetitiveCoverage"
              defaultChecked={prefs.notifications.quietRepetitiveCoverage}
            />{" "}
            Quiet repetitive coverage (no spam for restatements)
          </label>
          <label style={{ display: "block", margin: "0.45rem 0" }}>
            <input
              type="checkbox"
              name="preparePushLater"
              defaultChecked={prefs.notifications.preparePushLater}
            />{" "}
            Prepare for future push (no external push infra in this phase)
          </label>

          <h2 className="kicker" style={{ marginTop: "1.5rem" }}>
            Privacy
          </h2>
          <label style={{ display: "block", margin: "0.45rem 0" }}>
            <input
              type="checkbox"
              name="sendProfileToExternalModels"
              defaultChecked={prefs.privacy.sendProfileToExternalModels}
            />{" "}
            Allow sending a minimal profile summary to external model providers (off by
            default — local/Ollama paths do not need this)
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
          <h2 className="kicker">Inferred interests (inspect & remove)</h2>
          <p className="muted" style={{ maxWidth: "40rem" }}>
            Soft inferences from feedback only — never sensitive personal characteristics.
            Explicit categories above are separate.
          </p>
          {prefs.inferredInterests.length === 0 ? (
            <p className="muted">No inferred interests yet.</p>
          ) : (
            <ul style={{ paddingLeft: "1.1rem" }}>
              {prefs.inferredInterests.map((inf) => (
                <li key={inf.id} style={{ marginBottom: "0.55rem" }}>
                  <strong>{inf.label}</strong> (weight {inf.weight.toFixed(2)})
                  <div className="muted" style={{ fontSize: "0.9rem" }}>
                    {inf.reason}
                  </div>
                  <form action={removeInferredInterestAction}>
                    <input type="hidden" name="inferredId" value={inf.id} />
                    <button
                      type="submit"
                      className="btn secondary"
                      style={{ fontSize: "0.8rem", marginTop: "0.25rem" }}
                    >
                      Remove
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          )}
          <form action={clearInferredInterestsAction} style={{ marginTop: "0.75rem" }}>
            <button type="submit" className="btn secondary">
              Clear all inferred interests
            </button>
          </form>
        </section>

        <hr className="rule" />
        <section style={{ padding: "1.15rem 0 1rem" }}>
          <h2 className="kicker">Pipeline</h2>
          <p className="muted" style={{ maxWidth: "38rem" }}>
            Regenerate today’s edition from fixture corpus (and live RSS if enabled).
            Requires local worker dependencies. Does not reset your preference or narrative
            memory database.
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
