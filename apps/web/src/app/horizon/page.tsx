import { projectHorizonNotes } from "@signal/domain";
import { DevPanel } from "@/components/DevPanel";
import { EditionBanner } from "@/components/EditionBanner";
import { SiteHeader } from "@/components/SiteHeader";
import { EmptyState } from "@/components/StatusBlock";
import { StoryCard } from "@/components/StoryCard";
import { getEditionItems, getForecasts, getNotifications, getPipelineMetrics } from "@/lib/data";

export const dynamic = "force-dynamic";

type HorizonItem = Awaited<ReturnType<typeof getEditionItems>>["items"][number];

export default async function HorizonPage() {
  const [{ edition, items }, notifications, forecasts, metrics] = await Promise.all([
    getEditionItems("horizon"),
    getNotifications(),
    getForecasts(24),
    getPipelineMetrics(),
  ]);
  const unread = notifications.filter((n) => !n.read).length;
  const projected = items.map((item) => ({
    item,
    notes: item.analysis.horizonNotes
      ? projectHorizonNotes(item.analysis)
      : undefined,
  }));

  const openForecasts = forecasts.filter((f) => f.status === "open" || f.status === "revisited");
  const resolvedForecasts = forecasts.filter((f) =>
    ["confirmed", "falsified", "expired"].includes(f.status),
  );

  return (
    <main className="experience-shell" data-experience="horizon">
      <SiteHeader current="/horizon" unread={unread} experience="horizon" />
      <div className="container" style={{ paddingBottom: "3.5rem" }}>
        <EditionBanner
          title="The Horizon"
          subtitle="Longer-view intelligence: emerging trends, structural shifts, attributed forecasts, competing scenarios, and monitoring signals — kept apart from today’s Briefing headlines."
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
              <span className="badge badge-fact">Facts</span> Observable from provided sources
            </li>
            <li>
              <span className="badge badge-expert">Expert forecast</span> Attributed prediction
              language from sources
            </li>
            <li>
              <span className="badge badge-signal">Signal analysis</span> Model synthesis — not a
              cited expert
            </li>
          </ul>
        </section>

        {!items.length ? (
          <EmptyState title="No horizon items">
            <p>
              No longer-view stories in the latest edition. Horizon prefers structural and forecast
              fit over recycled Briefing leads.
            </p>
          </EmptyState>
        ) : (
          <>
            <HorizonStorySection
              kicker="Emerging trends & structural changes"
              blurb="What appears to be shifting beneath the daily cycle — not a second copy of the morning Briefing."
              rows={projected}
              editionIsFixture={Boolean(edition?.isFixture)}
            />

            <section className="story-section horizon-board">
              <h2 className="kicker">Competing scenarios</h2>
              <p className="muted" style={{ marginTop: 0, maxWidth: "42rem" }}>
                Rival paths sources emphasize. Scenarios are framed as contested, not as Signal
                verdicts.
              </p>
              <ScenarioBoard rows={projected} />
            </section>

            <section className="story-section horizon-board">
              <h2 className="kicker">Forecasts — expert vs Signal</h2>
              <p className="muted" style={{ marginTop: 0, maxWidth: "42rem" }}>
                Expert-attributed lines stay separate from Signal analysis. Neither is world-truth.
              </p>
              <ForecastSplit rows={projected} />
            </section>

            <section className="story-section horizon-board">
              <h2 className="kicker">Monitoring signals</h2>
              <p className="muted" style={{ marginTop: 0, maxWidth: "42rem" }}>
                Watchpoints to revisit on the next edition — uncertainty made explicit.
              </p>
              <MonitoringList rows={projected} />
            </section>

            <section className="story-section">
              <h2 className="kicker">Forecast register</h2>
              <p className="muted" style={{ marginTop: 0, maxWidth: "40rem" }}>
                Open forecasts persist across regenerations and are revisited when new evidence
                overlaps — confirmed, falsified, or kept under watch. No invented outcomes.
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
                    Resolved / expired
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

function HorizonStorySection({
  kicker,
  blurb,
  rows,
  editionIsFixture,
}: {
  kicker: string;
  blurb: string;
  rows: Array<{
    item: HorizonItem;
    notes: ReturnType<typeof projectHorizonNotes>;
  }>;
  editionIsFixture: boolean;
}) {
  const [lead, ...rest] = rows;
  if (!lead) return null;
  return (
    <section className="story-section">
      <h2 className="kicker">{kicker}</h2>
      <p className="muted" style={{ marginTop: 0, maxWidth: "42rem" }}>
        {blurb}
      </p>
      <StoryCard
        clusterId={lead.item.clusterId ?? lead.item.cluster.id}
        title={lead.item.cluster.canonicalTitle}
        analysis={lead.item.analysis}
        experienceNote="Longer view"
        isFixture={
          lead.item.articles.some((a) => a.isFixture) || editionIsFixture
        }
        topics={lead.item.cluster.primaryTopics as string[]}
        publishers={lead.item.articles.map((a) => a.publisher)}
        variant="lead"
        experience="horizon"
      />
      {lead.notes ? <HorizonLayers notes={lead.notes} /> : null}
      {rest.length ? (
        <>
          <hr className="rule-strong" />
          <div className="kicker" style={{ padding: "1rem 0 0.25rem" }}>
            Further on the horizon
          </div>
          <div className="story-list">
            {rest.map(({ item, notes }) => (
              <div key={item.id}>
                <StoryCard
                  clusterId={item.clusterId ?? item.cluster.id}
                  title={item.cluster.canonicalTitle}
                  analysis={item.analysis}
                  experienceNote="Longer view"
                  isFixture={
                    item.articles.some((a) => a.isFixture) || editionIsFixture
                  }
                  topics={item.cluster.primaryTopics as string[]}
                  publishers={item.articles.map((a) => a.publisher)}
                  experience="horizon"
                />
                {notes ? <HorizonLayers notes={notes} /> : null}
              </div>
            ))}
          </div>
        </>
      ) : null}
    </section>
  );
}

function ScenarioBoard({
  rows,
}: {
  rows: Array<{ notes: ReturnType<typeof projectHorizonNotes> }>;
}) {
  const scenarios = rows.flatMap((r) => r.notes?.competingScenarios ?? []).slice(0, 8);
  if (!scenarios.length) {
    return (
      <p className="muted">
        No competing scenarios extracted for this edition (often single-source or headline-only
        coverage).
      </p>
    );
  }
  return (
    <ul className="horizon-chip-list">
      {scenarios.map((s) => (
        <li key={s}>{s}</li>
      ))}
    </ul>
  );
}

function ForecastSplit({
  rows,
}: {
  rows: Array<{ notes: ReturnType<typeof projectHorizonNotes> }>;
}) {
  const expert = rows.flatMap((r) => [
    ...(r.notes?.expertPredictions ?? []),
    ...(r.notes?.forecasts ?? [])
      .filter((f) => f.attribution === "expert")
      .map((f) => f.text),
  ]);
  const signal = rows.flatMap((r) => [
    ...(r.notes?.aiAnalysis ?? []),
    ...(r.notes?.forecasts ?? [])
      .filter((f) => f.attribution === "signal_analysis" || !f.attribution)
      .map((f) => f.text),
  ]);
  const uniq = (xs: string[]) => [...new Set(xs.map((x) => x.trim()).filter(Boolean))];
  const expertU = uniq(expert).slice(0, 6);
  const signalU = uniq(signal).slice(0, 6);

  return (
    <div className="horizon-split">
      <div>
        <div className="kicker">
          <span className="badge badge-expert">Expert</span>
        </div>
        {expertU.length ? (
          <ul className="horizon-chip-list">
            {expertU.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        ) : (
          <p className="muted">No attributed expert forecast language in snippets.</p>
        )}
      </div>
      <div>
        <div className="kicker">
          <span className="badge badge-signal">Signal analysis</span>
        </div>
        {signalU.length ? (
          <ul className="horizon-chip-list">
            {signalU.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        ) : (
          <p className="muted">No Signal analysis lines for this edition.</p>
        )}
      </div>
    </div>
  );
}

function MonitoringList({
  rows,
}: {
  rows: Array<{ notes: ReturnType<typeof projectHorizonNotes> }>;
}) {
  const signals = [
    ...new Set(rows.flatMap((r) => r.notes?.monitoringSignals ?? [])),
  ].slice(0, 10);
  if (!signals.length) {
    return <p className="muted">No monitoring signals recorded.</p>;
  }
  return (
    <ul className="horizon-chip-list">
      {signals.map((s) => (
        <li key={s}>{s}</li>
      ))}
    </ul>
  );
}

function ForecastRow({
  forecast,
}: {
  forecast: Awaited<ReturnType<typeof getForecasts>>[number];
}) {
  return (
    <li>
      <span className="badge">{forecast.status}</span>{" "}
      <span className="badge">{forecast.horizon}</span>{" "}
      <span className="badge">{forecast.source}</span> {forecast.text}
      {forecast.revisitNote ? (
        <div className="muted" style={{ fontSize: "0.9rem" }}>
          Revisit: {forecast.revisitNote}
        </div>
      ) : null}
    </li>
  );
}

function HorizonLayers({
  notes,
}: {
  notes: NonNullable<ReturnType<typeof projectHorizonNotes>>;
}) {
  return (
    <details className="expandable horizon-layers" style={{ marginBottom: "1rem" }}>
      <summary>Distinguished layers — facts, forecasts, uncertainty</summary>
      <div className="panel">
        <Layer title="Facts" items={notes.facts} badge="badge-fact" />
        <Layer title="Emerging trends" items={notes.emergingTrends} />
        <Layer title="Structural changes" items={notes.structuralChanges} />
        <Layer
          title="Expert predictions"
          items={notes.expertPredictions}
          badge="badge-expert"
        />
        <Layer title="Signal analysis" items={notes.aiAnalysis} badge="badge-signal" />
        <Layer title="Competing scenarios" items={notes.competingScenarios} />
        <Layer title="Monitoring signals" items={notes.monitoringSignals} />
        <Layer title="Uncertainty" items={notes.uncertainty} />
        {notes.forecasts?.length ? (
          <div className="layer">
            <strong>Tracked forecasts</strong>
            <ul style={{ margin: "0.25rem 0 0", paddingLeft: "1.1rem" }}>
              {notes.forecasts.map((f) => (
                <li key={f.id}>
                  [{f.status}] [{f.attribution ?? "unattributed"}] {f.text}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </details>
  );
}

function Layer({
  title,
  items,
  badge,
}: {
  title: string;
  items: string[];
  badge?: string;
}) {
  if (!items?.length) return null;
  return (
    <div className="layer">
      <strong>
        {badge ? <span className={`badge ${badge}`}>{title}</span> : title}
      </strong>
      <ul style={{ margin: "0.25rem 0 0", paddingLeft: "1.1rem" }}>
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  );
}
