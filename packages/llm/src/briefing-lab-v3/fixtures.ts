/**
 * Sanitized / trimmed Nvidia post37+post38 replay fixtures for STRUCTURAL tests.
 * Bodies are synthetic stand-ins (safe, small) — not live paid extracts.
 */
import type { FixtureDocument } from "../research/providers/fixture.js";

export const NVIDIA_STORY_ID = "6460cbf4-cef3-43c5-82ff-f691c1e5849c";

export const WARREN_QUESTIONING_URL =
  "https://www.banking.senate.gov/newsroom/minority/warren-questioning-of-nvidia-ceo-jensen-huang";
export const WARREN_OPENING_URL =
  "https://www.banking.senate.gov/newsroom/minority/warren-opening-statement-at-jensen-huang-hearing";
export const BANKS_RELEASE_URL =
  "https://www.banks.senate.gov/press-releases/sen-banks-presses-nvidia-ceo-jensen-huang-on-ai-export-controls";
export const REUTERS_CORR_URL =
  "https://www.reuters.com/technology/nvidia-huang-senate-chip-smuggling-hearing-2026-12-03/";

/** Trimmed synthetic extract bodies (post37/38 shape; not verbatim paid content). */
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

export const nvidiaFixtureDocuments: FixtureDocument[] = [
  {
    url: WARREN_QUESTIONING_URL,
    title: "Warren Questioning of NVIDIA CEO Jensen Huang",
    snippet: "Warren questioned Huang about smuggling of computers with Nvidia chips.",
    publisher: "Senate Banking Committee",
    sourceClass: "primary",
    matchTerms: ["huang", "warren", "smuggling", "nvidia", "senate", "hearing"],
    independenceGroup: "banking.senate.gov",
  },
  {
    url: WARREN_OPENING_URL,
    title: "Warren Opening Statement at Jensen Huang Hearing",
    snippet: "Opening statement for AI export-controls hearing with Nvidia CEO.",
    publisher: "Senate Banking Committee",
    sourceClass: "primary",
    matchTerms: ["huang", "warren", "opening", "export", "senate", "hearing"],
    independenceGroup: "banking.senate.gov",
  },
  {
    url: BANKS_RELEASE_URL,
    title: "Sen. Banks Presses NVIDIA CEO Jensen Huang on AI Export Controls",
    snippet: "Banks press release on Nvidia export-controls hearing.",
    publisher: "Office of Sen. Banks",
    sourceClass: "primary",
    matchTerms: ["banks", "huang", "nvidia", "export", "senate"],
    independenceGroup: "banks.senate.gov",
  },
  {
    url: REUTERS_CORR_URL,
    title: "Nvidia CEO says he believes chips are being smuggled, Senate told",
    snippet: "Independent coverage of Huang Senate testimony on chip smuggling.",
    publisher: "Reuters",
    sourceClass: "secondary",
    matchTerms: [
      "huang",
      "smuggling",
      "nvidia",
      "reuters",
      "corroboration",
      "independent",
    ],
    independenceGroup: "reuters",
  },
];

export const nvidiaExtractFixtures = [
  { url: WARREN_QUESTIONING_URL, body: WARREN_QUESTIONING_BODY, costUsd: 0 },
  { url: WARREN_OPENING_URL, body: WARREN_OPENING_BODY, costUsd: 0 },
  { url: BANKS_RELEASE_URL, body: BANKS_RELEASE_BODY, costUsd: 0 },
  { url: REUTERS_CORR_URL, body: REUTERS_CORR_BODY, costUsd: 0 },
];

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
