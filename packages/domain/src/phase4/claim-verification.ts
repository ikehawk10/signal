import { z } from "zod";
import type { EpistemicClaim, EpistemicLabel } from "../schemas.js";
import {
  verifyClaimsAgainstSources,
  type StoryVerificationReport,
} from "../evidence-verify.js";
import type { EvidencePacket } from "./evidence-packet.js";

/**
 * Phase 4 — Claim-level verification workflow scaffolding (Agent 5).
 * Automated verification ≠ guarantee of truth. URL ≠ factual support.
 * Keyword overlap ≠ semantic entailment.
 */

export const ClaimVerificationClassSchema = z.enum([
  "directly_supported",
  "attributed_statement",
  "disputed",
  "analytical_interpretation",
  "forecast",
  "unsupported",
]);
export type ClaimVerificationClass = z.infer<
  typeof ClaimVerificationClassSchema
>;

export const ClaimDispositionSchema = z.enum([
  "keep",
  "rewrite_with_uncertainty",
  "flag",
  "remove",
]);
export type ClaimDisposition = z.infer<typeof ClaimDispositionSchema>;

export const ClassifiedClaimSchema = z.object({
  claimId: z.string(),
  text: z.string(),
  originalLabel: z.string(),
  verificationClass: ClaimVerificationClassSchema,
  disposition: ClaimDispositionSchema,
  notes: z.array(z.string()).default([]),
  /** Deterministic pass completed. */
  deterministicOk: z.boolean().default(false),
  /** Semantic pass requested for material/high-risk claims (Agent 4/2 may fill). */
  semanticReviewRecommended: z.boolean().default(false),
  caveat: z
    .string()
    .default(
      "Automated verification is not a guarantee of truth. Citation URL is not proof of factual support.",
    ),
});
export type ClassifiedClaim = z.infer<typeof ClassifiedClaimSchema>;

export const ClaimVerificationWorkflowResultSchema = z.object({
  eventId: z.string(),
  packetId: z.string().optional(),
  claims: z.array(ClassifiedClaimSchema),
  materialUnsupported: z.array(z.string()).default([]),
  report: z.custom<StoryVerificationReport>().optional(),
  caveat: z
    .string()
    .default(
      "Verification is relative to the evidence packet / provided excerpts — not open-world truth.",
    ),
});
export type ClaimVerificationWorkflowResult = z.infer<
  typeof ClaimVerificationWorkflowResultSchema
>;

const FORECAST_RE =
  /\b(will|likely|predict|forecast|expect(?:ed)? to|may well|projected)\b/i;
const ATTRIBUTION_RE =
  /\b(said|according to|stated|announced|told|claimed that)\b/i;
const DISPUTE_RE =
  /\b(disputed|denied|unconfirmed|alleged|without evidence|conflicting)\b/i;

function classifyFromLabelAndText(
  label: EpistemicLabel,
  text: string,
  supported: boolean | undefined,
  contradicted: boolean,
): ClaimVerificationClass {
  if (label === "forecast" || label === "prediction" || FORECAST_RE.test(text)) {
    return "forecast";
  }
  if (label === "interpretation" || label === "opinion" || label === "speculation") {
    return "analytical_interpretation";
  }
  if (contradicted || DISPUTE_RE.test(text)) return "disputed";
  if (ATTRIBUTION_RE.test(text) || label === "claim") {
    return supported ? "attributed_statement" : "unsupported";
  }
  if (label === "fact" && supported) return "directly_supported";
  if (supported) return "directly_supported";
  return "unsupported";
}

function dispositionFor(
  klass: ClaimVerificationClass,
  material: boolean,
): ClaimDisposition {
  if (klass === "unsupported" && material) return "flag";
  if (klass === "unsupported") return "rewrite_with_uncertainty";
  if (klass === "disputed") return "flag";
  if (klass === "forecast") return "keep";
  return "keep";
}

/**
 * Run deterministic claim verification against an evidence packet (or source list).
 * Does not call paid models. Semantic review flags are recommendations only.
 */
export function runClaimVerificationWorkflow(input: {
  eventId: string;
  claims: EpistemicClaim[];
  packet?: EvidencePacket;
  sources?: Array<{
    articleId: string;
    url: string;
    publisher: string;
    title: string;
    snippet: string;
  }>;
  /** Claim texts treated as material if unsupported. */
  materialClaimIds?: string[];
}): ClaimVerificationWorkflowResult {
  const sources =
    input.sources ??
    (input.packet?.documents ?? []).map((d) => ({
      articleId: d.id,
      url: d.url,
      publisher: d.publisher || "unknown",
      title: d.title,
      snippet:
        input.packet?.excerpts
          .filter((e) => e.sourceDocumentId === d.id)
          .map((e) => e.text)
          .join(" ") ?? "",
    }));

  const report = verifyClaimsAgainstSources({
    claims: input.claims,
    sources,
  });

  const material = new Set(input.materialClaimIds ?? []);
  const byId = new Map(report.claims.map((c) => [c.claimId, c]));

  const classified: ClassifiedClaim[] = input.claims.map((claim) => {
    const row = byId.get(claim.id);
    const corpusText =
      input.packet?.excerpts.map((e) => e.text).join(" ") ||
      input.sources?.map((s) => `${s.title} ${s.snippet}`).join(" ") ||
      "";
    const contradicted =
      (claim.contradictedBy?.length ?? 0) > 0 ||
      row?.semanticSupport === "contradicts" ||
      (/\bconfirmed\b/i.test(claim.text) &&
        /\b(not|no(?:t)?|never|have not|has not)\s+confirmed\b/i.test(
          corpusText,
        ));
    // Partial keyword overlap is not entailment — only full lexical "supports" counts.
    const supported =
      row?.semanticSupport === "supports" ||
      (claim.supported === true &&
        row?.semanticSupport !== "partial" &&
        row?.semanticSupport !== "insufficient" &&
        row?.semanticSupport !== "irrelevant" &&
        row?.semanticSupport !== "contradicts");
    const verificationClass = classifyFromLabelAndText(
      claim.label,
      claim.text,
      supported,
      contradicted,
    );
    const isMaterial =
      material.has(claim.id) ||
      claim.label === "fact" ||
      verificationClass === "unsupported";
    const disposition = dispositionFor(verificationClass, isMaterial);
    const notes = [...(row?.notes ?? [])];
    if (verificationClass === "unsupported") {
      notes.push(
        "Unsupported material claims must be removed, rewritten with uncertainty, or explicitly flagged.",
      );
    }
    return ClassifiedClaimSchema.parse({
      claimId: claim.id,
      text: claim.text,
      originalLabel: claim.label,
      verificationClass,
      disposition,
      notes,
      deterministicOk: Boolean(row?.citationUrlValid && row.verbatimSpanOk !== false),
      semanticReviewRecommended:
        isMaterial &&
        (verificationClass === "unsupported" ||
          verificationClass === "disputed" ||
          row?.semanticSupport === "partial"),
    });
  });

  return ClaimVerificationWorkflowResultSchema.parse({
    eventId: input.eventId,
    packetId: input.packet?.packetId,
    claims: classified,
    materialUnsupported: report.materialUnsupported,
    report,
  });
}
