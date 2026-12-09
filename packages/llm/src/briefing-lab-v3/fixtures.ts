/**
 * Nvidia post37/post38 fixtures for STRUCTURAL + artifact-replay tests.
 * Prefer sanitized excerpts from frozen lab-out checkpoints; keep small/safe.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  LabV3EvidenceDossierSchema,
  domainFamilyFromUrl,
  type LabV3EvidenceDossier,
} from "@signal/domain";
import type { FixtureDocument } from "../research/providers/fixture.js";

export const NVIDIA_STORY_ID = "6460cbf4-cef3-43c5-82ff-f691c1e5849c";

export const WARREN_QUESTIONING_URL =
  "https://www.banking.senate.gov/newsroom/minority/warren-questioning-of-nvidia-ceo-jensen-huang";
export const WARREN_OPENING_URL =
  "https://www.banking.senate.gov/newsroom/minority/warren-opening-statement-at-jensen-huang-hearing";
export const BANKS_RELEASE_URL =
  "https://www.banks.senate.gov/news/press-releases/sen-banks-presses-nvidia-ceo-jensen-huang-at-senate-banking-committee-hearing-on-ai-export-controls";
export const REUTERS_CORR_URL =
  "https://www.reuters.com/technology/nvidia-huang-senate-chip-smuggling-hearing-2026-12-03/";

/** Fallback synthetic bodies when artifact JSON is unavailable. */
export const WARREN_QUESTIONING_BODY = [
  "Warren Questioning of NVIDIA CEO Jensen Huang — Senate Banking Committee.",
  "Senator Warren asked Jensen Huang whether computers with Nvidia chips are being smuggled.",
  "Huang stated he believes computers with Nvidia chips are being smuggled, while denying proof that a named customer diverted chips to China.",
  "The exchange concerned prior public remarks and export-control enforcement risk.",
  "This sanitized fixture retains the questioning page that post38 extracted but dropped from packet intake.",
].join(" ");

export const WARREN_OPENING_BODY = [
  "Warren Opening Statement at Jensen Huang Hearing — Senate Banking Committee.",
  "The committee convened a hearing on artificial intelligence export controls.",
  "Senator Warren said the hearing would examine chip diversion risks and public statements by Nvidia leadership.",
  "Opening materials identify the Banking Committee venue but do not alone establish a calendar date for every quoted exchange.",
].join(" ");

export const BANKS_RELEASE_BODY = [
  "Sen. Banks Presses NVIDIA CEO Jensen Huang on AI Export Controls.",
  "Senator Banks released a statement emphasizing export-control enforcement and AI chip policy.",
  "The release references the same Senate Banking Committee hearing on Nvidia and export controls.",
].join(" ");

export const REUTERS_CORR_BODY = [
  "Reuters: Nvidia CEO Jensen Huang told a U.S. Senate hearing he believes computers with Nvidia chips are being smuggled.",
  "Independent wire coverage corroborates the hearing topic and Huang's attributed belief statement.",
  "The report does not claim a regulatory finding that a specific customer diverted chips.",
].join(" ");

type ArtifactDoc = {
  id: string;
  url: string;
  title: string;
  publisher: string;
  sourceClass: string;
  independenceGroup: string;
  excerpt: string;
  questionIds?: string[];
};

type ArtifactBundle = {
  source: string;
  storyId: string;
  post37: { packetId: string; documents: ArtifactDoc[] };
  post38: {
    packetId: string;
    documents: ArtifactDoc[];
    extractedRetained: ArtifactDoc[];
  };
};

let cachedArtifacts: ArtifactBundle | null = null;

export function loadNvidiaArtifactFixtures(): ArtifactBundle {
  if (cachedArtifacts) return cachedArtifacts;
  const here = dirname(fileURLToPath(import.meta.url));
  const path = join(here, "fixtures", "nvidia-post37-post38.sanitized.json");
  cachedArtifacts = JSON.parse(readFileSync(path, "utf8")) as ArtifactBundle;
  return cachedArtifacts;
}

export function buildFrozenDossierFromArtifact(
  which: "post37" | "post38",
): LabV3EvidenceDossier {
  const art = loadNvidiaArtifactFixtures();
  const packetDocs = art[which].documents;
  const retained =
    which === "post38" ? art.post38.extractedRetained ?? [] : [];
  const documents = [
    ...packetDocs.map((d) => ({
      id: d.id,
      url: d.url,
      title: d.title,
      publisher: d.publisher || "Senate",
      sourceClass: d.sourceClass || "primary",
      independenceGroup: d.independenceGroup || "unknown",
      domainFamily: domainFamilyFromUrl(d.url),
      excerpt: d.excerpt,
      quotations: [],
      provenance: "packet_intake" as const,
      questionIds: d.questionIds ?? ["q_primary_document"],
    })),
    ...retained.map((d) => ({
      id: d.id,
      url: d.url,
      title: d.title,
      publisher: d.publisher || "Senate",
      sourceClass: d.sourceClass || "primary",
      independenceGroup: d.independenceGroup || "unknown",
      domainFamily: domainFamilyFromUrl(d.url),
      excerpt: d.excerpt,
      quotations: [],
      provenance: "extracted_retained" as const,
      questionIds: d.questionIds ?? ["q_primary_document"],
    })),
  ];
  // Deduplicate by URL — prefer packet_intake then merge excerpt richness in tests via dossier builder.
  const byUrl = new Map<string, (typeof documents)[number]>();
  for (const d of documents) {
    const prev = byUrl.get(d.url);
    if (!prev) byUrl.set(d.url, d);
    else if (
      prev.provenance === "packet_intake" &&
      d.provenance === "extracted_retained" &&
      d.excerpt.length > prev.excerpt.length
    ) {
      byUrl.set(d.url, { ...prev, excerpt: d.excerpt });
    } else if (!prev && d) {
      byUrl.set(d.url, d);
    }
  }
  const docs = [...byUrl.values()];
  const families = [...new Set(docs.map((d) => d.domainFamily))];
  return LabV3EvidenceDossierSchema.parse({
    storyId: art.storyId,
    briefFingerprint: `${which}_artifact`,
    documents: docs,
    unresolvedQuestions: [
      {
        id: "q_independent_corroboration",
        intent: "independent_corroboration",
        status: "open",
        text: "Independent corroboration still open in frozen artifact replay",
        rationale: "Artifact packet remained Senate-centric",
      },
    ],
    contradictions: [],
    gaps: ["independent_corroboration:open|no_question_specific_search"],
    usableEvidence: docs.some((d) => d.excerpt.length >= 40),
    meaningfulSupportedEvidence: docs.some((d) => d.excerpt.length >= 120),
    diversitySatisfied: families.some(
      (f) => f !== "us_senate" && f !== "us_congress",
    ),
    domainFamilies: families,
    independenceGroups: [
      ...new Set(docs.map((d) => d.independenceGroup)),
    ],
    researchNotes: [`artifact_replay:${which}`, art.source],
  });
}

export const nvidiaFixtureDocuments: FixtureDocument[] = (() => {
  try {
    const art = loadNvidiaArtifactFixtures();
    return art.post37.documents.map((d) => ({
      url: d.url,
      title: d.title,
      snippet: d.excerpt.slice(0, 280),
      publisher: d.publisher,
      sourceClass: (d.sourceClass as FixtureDocument["sourceClass"]) || "primary",
      matchTerms: ["huang", "warren", "smuggling", "nvidia", "senate", "hearing"],
      independenceGroup: d.independenceGroup,
    }));
  } catch {
    return [
      {
        url: WARREN_QUESTIONING_URL,
        title: "Warren Questioning of NVIDIA CEO Jensen Huang",
        snippet: "Warren questioned Huang about smuggling of computers with Nvidia chips.",
        publisher: "Senate Banking Committee",
        sourceClass: "primary" as const,
        matchTerms: ["huang", "warren", "smuggling", "nvidia", "senate", "hearing"],
        independenceGroup: "banking.senate.gov",
      },
    ];
  }
})();

export const nvidiaExtractFixtures = (() => {
  try {
    const art = loadNvidiaArtifactFixtures();
    const docs = [
      ...art.post37.documents,
      ...art.post38.extractedRetained,
    ];
    const byUrl = new Map<string, string>();
    for (const d of docs) {
      if (!byUrl.has(d.url) || (d.excerpt?.length ?? 0) > (byUrl.get(d.url)?.length ?? 0)) {
        byUrl.set(d.url, d.excerpt);
      }
    }
    return [...byUrl.entries()].map(([url, body]) => ({
      url,
      body,
      costUsd: 0,
    }));
  } catch {
    return [
      { url: WARREN_QUESTIONING_URL, body: WARREN_QUESTIONING_BODY, costUsd: 0 },
      { url: WARREN_OPENING_URL, body: WARREN_OPENING_BODY, costUsd: 0 },
      { url: BANKS_RELEASE_URL, body: BANKS_RELEASE_BODY, costUsd: 0 },
      { url: REUTERS_CORR_URL, body: REUTERS_CORR_BODY, costUsd: 0 },
    ];
  }
})();

export function nvidiaCardAndSlate() {
  return {
    card: {
      id: NVIDIA_STORY_ID,
      title:
        "Nvidia chips 'are being smuggled,' Jensen Huang tells Senate hearing",
      topics: ["chips", "export-controls", "nvidia"],
      publishers: [] as string[],
      sourceCount: 1,
      globalImportance: 0.9,
      discoveryScore: 0.5,
      snippet:
        "Huang told a Senate Banking hearing about chip smuggling; Warren challenged prior statements.",
      previouslyReported: false,
      materialUpdate: false,
      inProductionBriefing: false,
      stratum: "importance" as const,
    },
    slateItem: {
      id: NVIDIA_STORY_ID,
      rank: 1,
      whySelected: "Hearing tests export controls",
      personalVsGlobal: "both" as const,
      researchObjectives: [
        "primary_source",
        "competing_perspectives",
        "evidence_gaps",
      ] as Array<"primary_source" | "competing_perspectives" | "evidence_gaps">,
      theme: "Nvidia testimony and chip export enforcement",
      groupId: "chip-trade",
    },
  };
}
