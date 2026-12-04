import {
  isPersistedTrendIneligibleForReader,
  type HorizonEntry,
} from "@signal/domain";
import { DevPanel } from "@/components/DevPanel";
import { EditionBanner } from "@/components/EditionBanner";
import { SiteHeader } from "@/components/SiteHeader";
import { EmptyState } from "@/components/StatusBlock";
import {
  getEditionItems,
  getForecasts,
  getHorizonTrendEvents,
  getHorizonTrends,
  getNotifications,
  getPipelineMetrics,
} from "@/lib/data";

export const dynamic = "force-dynamic";

export default async function HorizonPage() {
  const [
    { edition, items },
    notifications,
    forecasts,
    trends,
    timeline,
    metrics,
  ] = await Promise.all([
    getEditionItems("horizon"),
    getNotifications(),
    getForecasts(30),
    getHorizonTrends(8),
    getHorizonTrendEvents(20),
    getPipelineMetrics(),
  ]);
  const unread = notifications.filter((n) => !n.read).length;

  const entriesFromTrends = trends
    .map((t) => t.entry)
    .filter((e): e is HorizonEntry => Boolean(e))
    .filter(
      (e) =>
        !isPersistedTrendIneligibleForReader({
          title: e.title,
          entry: e,
        }),
    )
    .slice(0, 5);

  const entriesFromItems = items
    .map((i) => i.analysis.horizonEntry)
    .filter((e): e is HorizonEntry => Boolean(e))
    .filter(
      (e) =>
        !isPersistedTrendIneligibleForReader({
          title: e.title,
          entry: e,
        }),
    );

  const entries =
    entriesFromTrends.length > 0
      ? entriesFromTrends
      : entriesFromItems.slice(0, 5);

  const openForecasts = forecasts.filter(
    (f) => f.status === "open" || f.status === "revisited",
  );
  const resolvedForecasts = forecasts.filter((f) =>
    ["confirmed", "falsified", "expired"].includes(f.status),
  );

  return (
    <main className="experience-shell" data-experience="horizon">
      <SiteHeader current="/horizon" unread={unread} experience="horizon" />
      <div className="container" style={{ paddingBottom: "3.5rem" }}>
        <EditionBanner
          title="The Horizon"
          subtitle="Trend-level intelligence — structural shifts, attributed forecasts, and competing futures — not a second copy of today’s Briefing."
          date={edition?.editionDate}
          modelInfo={edition?.modelInfo}
          isFixture={edition?.isFixture}
          warnings={(edition?.warningsJson as string[]) ?? []}
          experience="horizon"
        />

        <section className="horizon-legend" aria-label="Epistemic legend">
          <div className="kicker">How to read Horizon</div>
          <ul>
            <li>
              <span className="badge badge-fact">Facts</span> Established from
              provided sources
            </li>
            <li>
              <span className="badge badge-expert">Expert forecast</span>{" "}
              Attributed prediction with source evidence — never invented
            </li>
            <li>
              <span className="badge badge-signal">Signal scenario</span> Model
              synthesis / competing futures — not expert consensus
            </li>
          </ul>
          <p className="muted" style={{ margin: "0.75rem 0 0", maxWidth: "40rem" }}>
            Prefer 3–5 meaningful trends. Isolated breaking events stay in Briefing.
            Qualitative confidence only — no fake precision probabilities.
          </p>
        </section>

        {!entries.length ? (
          <EmptyState title="No horizon trends yet">
            <p>
              Insufficient structural or forecast evidence in this edition. Horizon
              publishes fewer entries rather than recycling Briefing headlines.
            </p>
          </EmptyState>
        ) : (
          <>
            <section className="story-section">
              <h2 className="kicker">Tracked trends</h2>
              <p className="muted" style={{ marginTop: 0, maxWidth: "42rem" }}>
                Emerging developments with durable identities across editions.
              </p>
              <div className="horizon-entry-list">
                {entries.map((entry) => (
                  <HorizonEntryCard key={entry.trendKey} entry={entry} />
                ))}
              </div>
            </section>

            <section className="story-section">
              <h2 className="kicker">Understanding over time</h2>
              <p className="muted" style={{ marginTop: 0, maxWidth: "42rem" }}>
                How evidence strengthened, weakened, or revised prior readings.
                Historical forecasts are retained — not deleted on regenerate.
              </p>
              {timeline.length ? (
                <ol className="horizon-timeline">
                  {timeline.map((event) => (
                    <li key={event.id}>
                      <span className="badge">{event.kind}</span>{" "}
                      <strong>{event.trendTitle}</strong>
                      <div>{event.summary}</div>
                      <div className="muted" style={{ fontSize: "0.85rem" }}>
                        {event.createdAt.toISOString().slice(0, 10)}
                      </div>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="muted">Timeline will fill as editions revisit trends.</p>
              )}
            </section>

            <section className="story-section">
              <h2 className="kicker">Forecast register</h2>
              <p className="muted" style={{ marginTop: 0, maxWidth: "40rem" }}>
                Open forecasts persist and are revisited when new evidence overlaps —
                confirmed, falsified, or kept under watch.
              </p>
              {openForecasts.length ? (
                <>
                  <div className="kicker" style={{ paddingTop: "0.75rem" }}>
                    Open / under watch
                  </div>
                  <ul className="forecast-list">
                    {openForecasts.map((f) => (
                      <ForecastRow key={f.id} forecast={f} />
                    ))}
                  </ul>
                </>
              ) : (
                <p className="muted">No open forecasts in the register yet.</p>
              )}
              {resolvedForecasts.length ? (
                <>
                  <div className="kicker" style={{ paddingTop: "1rem" }}>
                    Resolved / expired (retained)
                  </div>
                  <ul className="forecast-list">
                    {resolvedForecasts.map((f) => (
                      <ForecastRow key={f.id} forecast={f} />
                    ))}
                  </ul>
                </>
              ) : null}
            </section>

            <DevPanel
              modelInfo={edition?.modelInfo}
              isFixture={edition?.isFixture}
              warnings={(edition?.warningsJson as string[]) ?? []}
              analysisModes={items.map((i) => i.analysis.analysisMode)}
              metrics={metrics}
              editionVersion={edition?.version}
            />
          </>
        )}
      </div>
    </main>
  );
}

function HorizonEntryCard({ entry }: { entry: HorizonEntry }) {
  const expert = entry.forecasts.filter(
    (f) => f.kind === "expert" || f.attribution === "expert",
  );
  const scenarios = entry.forecasts.filter(
    (f) => f.kind === "signal_scenario" || f.attribution === "signal_analysis",
  );

  return (
    <article className="horizon-entry">
      <div className="horizon-entry-meta">
        <span className="badge">{entry.lifecycle}</span>
        {entry.eligibilityKinds.slice(0, 3).map((k) => (
          <span className="badge" key={k}>
            {k.replace(/_/g, " ")}
          </span>
        ))}
      </div>
      <h3 className="horizon-entry-title">{entry.title}</h3>
      {entry.personalRelevanceNote ? (
        <p className="muted" style={{ marginTop: 0 }}>
          {entry.personalRelevanceNote}
        </p>
      ) : null}

      <EntryBlock label="Emerging development" body={entry.emergingDevelopment} />
      <EntryBlock label="Why it matters over time" body={entry.whyItMattersOverTime} />
      {entry.recentChange ? (
        <EntryBlock label="What changed recently" body={entry.recentChange} />
      ) : null}

      <EntryList
        label="Evidence supporting the trend"
        items={entry.supportingEvidence}
        badge="badge-fact"
      />
      <EntryList
        label="Where observers disagree"
        items={entry.disagreements}
      />
      <EntryList label="Plausible futures (Signal scenarios)" items={entry.plausibleFutures} />
      <EntryList label="What to watch next" items={entry.watchNext} />

      {expert.length ? (
        <div className="horizon-entry-forecasts">
          <div className="kicker">
            <span className="badge badge-expert">Attributed expert forecasts</span>
          </div>
          <ul>
            {expert.map((f) => (
              <li key={f.id}>
                <div>{f.text}</div>
                <div className="muted" style={{ fontSize: "0.88rem" }}>
                  Horizon: {f.timeHorizon || f.horizon} · Confidence: {f.confidence}
                  {f.publisher ? ` · ${f.publisher}` : ""}
                  {f.attributedTo ? ` · ${f.attributedTo}` : ""}
                </div>
                {f.assumptions?.length ? (
                  <div className="muted" style={{ fontSize: "0.88rem" }}>
                    Assumptions: {f.assumptions.join("; ")}
                  </div>
                ) : null}
                {f.invalidationConditions?.length ? (
                  <div className="muted" style={{ fontSize: "0.88rem" }}>
                    Would weaken if: {f.invalidationConditions.join("; ")}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {scenarios.length ? (
        <div className="horizon-entry-forecasts">
          <div className="kicker">
            <span className="badge badge-signal">Signal scenarios (not expert consensus)</span>
          </div>
          <ul>
            {scenarios.map((f) => (
              <li key={f.id}>
                <div>{f.text}</div>
                <div className="muted" style={{ fontSize: "0.88rem" }}>
                  Confidence: {f.confidence} · not an attributed expert opinion
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </article>
  );
}

function EntryBlock({ label, body }: { label: string; body: string }) {
  return (
    <div className="horizon-entry-block">
      <div className="kicker">{label}</div>
      <p style={{ margin: "0.2rem 0 0" }}>{body}</p>
    </div>
  );
}

const HORIZON_DIAGNOSTIC_RE =
  /\b(PACKET_|RESEARCH_|BRIEFING_|VERIFICATION_|DEGRADED:|INSUFFICIENT_EVIDENCE|Provider |prompt signal-analyze)\b/i;

function readerFacingLines(items: string[] | undefined): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items ?? []) {
    const t = raw.trim();
    if (!t || t.length < 12) continue;
    if (HORIZON_DIAGNOSTIC_RE.test(t)) continue;
    if (/^\|/.test(t) || /\|[-:]+\|/.test(t)) continue;
    const key = t.toLowerCase().slice(0, 72);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }
  return out;
}

function EntryList({
  label,
  items,
  badge,
}: {
  label: string;
  items: string[];
  badge?: string;
}) {
  const clean = readerFacingLines(items);
  if (!clean.length) return null;
  return (
    <div className="horizon-entry-block">
      <div className="kicker">
        {badge ? <span className={`badge ${badge}`}>{label}</span> : label}
      </div>
      <ul className="horizon-chip-list">
        {clean.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

function ForecastRow({
  forecast,
}: {
  forecast: Awaited<ReturnType<typeof getForecasts>>[number];
}) {
  const meta = (forecast.metaJson ?? {}) as {
    confidence?: string;
    kind?: string;
    attribution?: string;
  };
  return (
    <li>
      <span className="badge">{forecast.status}</span>{" "}
      <span className="badge">{forecast.horizon}</span>{" "}
      <span className="badge">{forecast.source}</span>{" "}
      {meta.kind ? <span className="badge">{meta.kind}</span> : null} {forecast.text}
      {meta.confidence ? (
        <div className="muted" style={{ fontSize: "0.9rem" }}>
          Confidence: {meta.confidence}
        </div>
      ) : null}
      {forecast.revisitNote ? (
        <div className="muted" style={{ fontSize: "0.9rem" }}>
          Revisit: {forecast.revisitNote}
        </div>
      ) : null}
    </li>
  );
}
