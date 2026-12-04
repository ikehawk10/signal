import {
  ResearchPlanSchema,
  ResearchQuerySchema,
  type ResearchBounds,
  type ResearchPlan,
  type ResearchQuery,
  DEFAULT_RESEARCH_BOUNDS,
} from "@signal/domain";
import { contentHash } from "@signal/domain";
import { RESEARCH_WORKFLOW_VERSION } from "./config.js";

export interface ResearchEventInput {
  /**
   * Durable research cache / continuity identity.
   * Prefer durableEventKey (not ephemeral cluster UUID) so consecutive
   * editions and restarts share the same research continuity key.
   */
  eventId: string;
  /** Short event / cluster title. */
  title: string;
  /** Optional summary or lead snippet from discovery. */
  summary?: string;
  /** Named entities (orgs, people, places). */
  entities?: string[];
  /** Topics / categories. */
  topics?: string[];
  /** When true, force counterevidence objectives. */
  disputed?: boolean;
  durableEventKey?: string;
  /**
   * Incoming article content fingerprints for material-change cache
   * invalidation across editions. Prefer article hashes over document hashes.
   */
  contentFingerprints?: string[];
}

export interface PlanResearchOptions {
  bounds?: Partial<ResearchBounds>;
  workflowVersion?: string;
  maxQueries?: number;
}

function queryId(eventId: string, text: string): string {
  return `q_${contentHash([eventId, text]).slice(0, 12)}`;
}

function makeQuery(
  eventId: string,
  text: string,
  objective: string,
  maxResults: number,
  extras?: Partial<ResearchQuery>,
): ResearchQuery {
  return ResearchQuerySchema.parse({
    id: queryId(eventId, text),
    text,
    objective,
    maxResults,
    ...extras,
  });
}

/**
 * Build a bounded, event-adaptive research plan.
 * Not a rigid checklist — objectives/queries depend on title, entities, dispute signals.
 */
export function createResearchPlan(
  event: ResearchEventInput,
  opts: PlanResearchOptions = {},
): ResearchPlan {
  const bounds = { ...DEFAULT_RESEARCH_BOUNDS, ...(opts.bounds ?? {}) };
  const title = event.title.trim();
  const entityHint = (event.entities ?? []).slice(0, 3).join(" ");
  const base = [title, entityHint].filter(Boolean).join(" ").trim();
  const objectives: string[] = [];
  const queries: ResearchQuery[] = [];
  const maxResults = bounds.resultsPerQuery;
  const maxQueries = Math.min(
    opts.maxQueries ?? bounds.queriesPerStory,
    bounds.queriesPerStory,
  );

  const lower = `${title} ${event.summary ?? ""}`.toLowerCase();
  const isCentralBank =
    /\b(fed|federal reserve|ecb|boe|central bank|interest rate|fomc)\b/i.test(
      lower,
    );
  const isPolicy =
    /\b(congress|legislation|bill|executive order|regulation|agency)\b/i.test(
      lower,
    );
  const isEarnings =
    /\b(earnings|revenue|sec filing|10-k|10-q|guidance)\b/i.test(lower);

  // 1. Primary / official source when recognizable
  if (isCentralBank) {
    objectives.push("Locate the central bank's official announcement");
    queries.push(
      makeQuery(
        event.eventId,
        `${base} official statement OR press release site:federalreserve.gov OR site:ecb.europa.eu`,
        "Locate the central bank's official announcement",
        maxResults,
        {
          domainAllowlist: [
            "federalreserve.gov",
            "ecb.europa.eu",
            "bankofengland.co.uk",
          ],
        },
      ),
    );
    objectives.push("Identify the actual rate change and stated rationale");
    queries.push(
      makeQuery(
        event.eventId,
        `${base} rate decision basis points rationale`,
        "Identify the actual rate change and stated rationale",
        maxResults,
      ),
    );
  } else if (isPolicy) {
    objectives.push("Locate the official government or agency publication");
    queries.push(
      makeQuery(
        event.eventId,
        `${base} official announcement OR text of`,
        "Locate the official government or agency publication",
        maxResults,
      ),
    );
  } else if (isEarnings) {
    objectives.push("Locate the primary filing or investor release");
    queries.push(
      makeQuery(
        event.eventId,
        `${base} earnings release OR 8-K OR investor relations`,
        "Locate the primary filing or investor release",
        maxResults,
      ),
    );
  } else {
    objectives.push("Locate primary or authoritative reporting on the event");
    queries.push(
      makeQuery(
        event.eventId,
        `${base} official OR primary source`,
        "Locate primary or authoritative reporting on the event",
        maxResults,
      ),
    );
  }

  // 2. Independent reporting
  objectives.push("Retrieve independent reporting from distinct publishers");
  queries.push(
    makeQuery(
      event.eventId,
      `${base} reporting analysis`,
      "Retrieve independent reporting from distinct publishers",
      maxResults,
    ),
  );

  // 3. Context / data
  if (isCentralBank || /\binflation|employment|jobs|gdp\b/i.test(lower)) {
    objectives.push("Examine recent inflation and employment data");
    queries.push(
      makeQuery(
        event.eventId,
        `${entityHint || "US"} inflation employment CPI payroll latest`,
        "Examine recent inflation and employment data",
        maxResults,
        { domainAllowlist: ["bls.gov", "bea.gov", "imf.org", "oecd.org"] },
      ),
    );
  }

  objectives.push("Identify relevant historical context");
  queries.push(
    makeQuery(
      event.eventId,
      `${base} historical context previous`,
      "Identify relevant historical context",
      maxResults,
    ),
  );

  // 4. Counterevidence — default on so we do not only confirm the headline
  objectives.push("Search for conflicting evidence and dissenting interpretations");
  queries.push(
    makeQuery(
      event.eventId,
      `${base} dispute OR deny OR contradict OR criticism OR skepticism`,
      "Search for conflicting evidence and dissenting interpretations",
      maxResults,
    ),
  );

  const cappedQueries = queries.slice(0, maxQueries);
  const cappedObjectives = [
    ...new Set([
      ...objectives.slice(0, Math.max(cappedQueries.length, 3)),
      ...cappedQueries.map((q) => q.objective),
    ]),
  ].slice(0, maxQueries + 2);

  return ResearchPlanSchema.parse({
    eventId: event.eventId,
    objectives: cappedObjectives,
    queries: cappedQueries,
    seekCounterevidence: true,
    maxIterations: bounds.researchIterations,
    maxQueries,
    maxDocuments: bounds.documentsRetrieved,
    maxDurationMs: bounds.researchDurationMs,
    workflowVersion: opts.workflowVersion ?? RESEARCH_WORKFLOW_VERSION,
  });
}

/**
 * Extend a research plan with Lab slate researchObjectives.
 * Lab enums previously only mutated plan.objectives (cache key) without
 * adding queries — this maps each objective to a targeted search.
 */
export function extendPlanWithLabObjectives(
  plan: ResearchPlan,
  labObjectives: string[],
  event: ResearchEventInput,
): ResearchPlan {
  if (!labObjectives.length) return plan;
  const base = [event.title, (event.entities ?? []).slice(0, 2).join(" ")]
    .filter(Boolean)
    .join(" ")
    .trim();
  const maxResults = plan.queries[0]?.maxResults ?? 5;
  const extras: ResearchQuery[] = [];
  const objectives = [...plan.objectives];
  const seenText = new Set(plan.queries.map((q) => q.text.toLowerCase()));

  const push = (text: string, objective: string) => {
    const key = text.toLowerCase();
    if (seenText.has(key)) return;
    seenText.add(key);
    extras.push(makeQuery(event.eventId, text, objective, maxResults));
    objectives.push(objective);
  };

  for (const obj of labObjectives) {
    switch (obj) {
      case "development":
        push(
          `${base} latest development what happened timeline`,
          "Establish the core development and dated timeline",
        );
        break;
      case "historical_context":
        push(
          `${base} historical context previous episodes background`,
          "Retrieve historical context that explains significance",
        );
        break;
      case "competing_perspectives":
        push(
          `${base} competing explanation OR alternative view OR dissent`,
          "Surface competing explanations and dissenting views",
        );
        break;
      case "evidence_gaps":
        push(
          `${base} unresolved OR unclear OR disputed OR evidence gap`,
          "Investigate consequential evidence gaps and open questions",
        );
        break;
      case "primary_source":
        push(
          `${base} primary source OR official statement OR original reporting OR filing`,
          "Locate primary documents and original reporting",
        );
        break;
      default:
        break;
    }
  }

  if (extras.length === 0) return plan;

  const mergedQueries = [...plan.queries, ...extras].slice(
    0,
    Math.max(plan.maxQueries, plan.queries.length + extras.length),
  );
  // Raise maxQueries so Lab-directed extras are actually executed.
  const maxQueries = Math.min(
    Math.max(plan.maxQueries, mergedQueries.length),
    plan.maxQueries + extras.length,
  );

  return ResearchPlanSchema.parse({
    ...plan,
    objectives: [...new Set(objectives)].slice(0, maxQueries + 4),
    queries: mergedQueries.slice(0, maxQueries),
    maxQueries,
    // Allow one bounded follow-up pass when evidence remains thin.
    maxIterations: Math.max(plan.maxIterations, 2),
    seekCounterevidence:
      plan.seekCounterevidence ||
      labObjectives.includes("competing_perspectives") ||
      labObjectives.includes("evidence_gaps"),
  });
}
