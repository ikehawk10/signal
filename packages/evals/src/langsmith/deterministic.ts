/**
 * Deterministic Lab quality evaluators — CI-safe, no paid inference.
 */
import type { EvalCheck, LabEvalExample, LabEvalResult } from "./types.js";

function normalize(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

function claimGrounded(
  claim: { text: string; sourceIds: string[] },
  docs: NonNullable<LabEvalExample["inputs"]["documents"]>,
): boolean {
  if (!claim.sourceIds.length) return false;
  const byId = new Map(docs.map((d) => [d.id, d]));
  return claim.sourceIds.every((id) => {
    const doc = byId.get(id);
    if (!doc) return false;
    if (!doc.excerpt) return true; // id exists; excerpt optional in fixture
    const claimTokens = normalize(claim.text)
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length > 3);
    const excerpt = normalize(doc.excerpt);
    const hits = claimTokens.filter((t) => excerpt.includes(t)).length;
    return hits >= Math.min(3, Math.ceil(claimTokens.length * 0.25));
  });
}

export function runDeterministicLabEval(
  example: LabEvalExample,
): LabEvalResult {
  const checks: EvalCheck[] = [];
  const docs = example.inputs.documents ?? [];
  const claims = example.inputs.claimLedger ?? [];
  const questions = example.inputs.openQuestions ?? [];
  const body = example.inputs.body ?? "";
  const notes = example.inputs.uncertaintyNotes ?? [];

  // Factual accuracy / grounding proxies
  const groundedClaims = claims.filter((c) => claimGrounded(c, docs));
  const groundingRatio = claims.length
    ? groundedClaims.length / claims.length
    : 1;
  checks.push({
    name: "claim_to_source_grounding",
    dimension: "claim_to_source_grounding",
    layer: "deterministic",
    pass: groundingRatio >= 0.8,
    score: groundingRatio,
    detail: `${groundedClaims.length}/${claims.length} claims grounded`,
  });

  const unknownSourceIds = claims.flatMap((c) =>
    c.sourceIds.filter((id) => !docs.some((d) => d.id === id)),
  );
  checks.push({
    name: "no_fabricated_citations",
    dimension: "unsupported_claims_or_fabricated_citations",
    layer: "deterministic",
    pass: unknownSourceIds.length === 0,
    score: unknownSourceIds.length === 0 ? 1 : 0,
    detail:
      unknownSourceIds.length === 0
        ? "all sourceIds resolve"
        : `unknown ids: ${[...new Set(unknownSourceIds)].join(",")}`,
  });

  const primaryDocs = docs.filter((d) => d.sourceClass === "primary");
  checks.push({
    name: "primary_source_quality",
    dimension: "primary_source_quality",
    layer: "deterministic",
    pass: primaryDocs.length >= 1 || example.expectations.publishDecision === "hold",
    score: primaryDocs.length > 0 ? 1 : 0,
    detail: `primaryDocs=${primaryDocs.length}`,
  });

  const groups = new Set(
    docs.map((d) => d.independenceGroup ?? d.publisher).filter(Boolean),
  );
  checks.push({
    name: "independent_corroboration",
    dimension: "independent_corroboration",
    layer: "deterministic",
    pass:
      groups.size >= 2 ||
      example.expectations.publishDecision === "hold" ||
      docs.length === 0,
    score: Math.min(1, groups.size / 2),
    detail: `independenceGroups=${groups.size}`,
  });

  const answeredHighWeight = questions.filter(
    (q) =>
      (q.intent === "primary_document" ||
        q.intent === "dated_fact" ||
        q.intent === "independent_corroboration") &&
      q.status === "answered",
  );
  const highWeight = questions.filter(
    (q) =>
      q.intent === "primary_document" ||
      q.intent === "dated_fact" ||
      q.intent === "independent_corroboration",
  );
  const depthScore = highWeight.length
    ? answeredHighWeight.length / highWeight.length
    : example.inputs.holdReason
      ? 0
      : 1;
  checks.push({
    name: "investigative_depth",
    dimension: "investigative_depth",
    layer: "deterministic",
    pass: depthScore >= 0.5 || example.expectations.publishDecision === "hold",
    score: depthScore,
    detail: `${answeredHighWeight.length}/${highWeight.length} high-weight answered`,
  });

  checks.push({
    name: "question_completeness",
    dimension: "question_completeness",
    layer: "deterministic",
    pass: questions.length >= 2 || Boolean(example.inputs.holdReason),
    score: Math.min(1, questions.length / 3),
    detail: `questions=${questions.length}`,
  });

  const midSentenceCut = /[a-zA-Z],?\s*$/.test(body.trim()) && body.length < 80;
  checks.push({
    name: "narrative_coherence",
    dimension: "narrative_coherence",
    layer: "deterministic",
    pass: !midSentenceCut && (body.length >= 40 || Boolean(example.inputs.holdReason)),
    score: midSentenceCut ? 0 : body.length >= 40 ? 1 : 0.4,
    detail: midSentenceCut ? "body looks truncated" : `bodyChars=${body.length}`,
  });

  const hasUncertainty =
    notes.length > 0 ||
    /uncertain|unclear|unconfirmed|according to|reportedly|may|might/i.test(
      body,
    );
  const needsUncertainty =
    example.expectations.publishDecision === "hold" ||
    primaryDocs.length === 0 ||
    groups.size < 2;
  checks.push({
    name: "uncertainty_expression",
    dimension: "uncertainty_expression",
    layer: "deterministic",
    pass: !needsUncertainty || hasUncertainty || Boolean(example.inputs.holdReason),
    score: hasUncertainty || Boolean(example.inputs.holdReason) ? 1 : 0.3,
    detail: `notes=${notes.length}; needsUncertainty=${needsUncertainty}`,
  });

  // Editorial significance proxy: non-empty why / body when publishing
  checks.push({
    name: "editorial_significance_proxy",
    dimension: "editorial_significance",
    layer: "deterministic",
    pass:
      example.expectations.publishDecision === "hold" ||
      Boolean(example.inputs.headline && body.length >= 40),
    score:
      example.inputs.headline && body.length >= 40
        ? 1
        : example.expectations.publishDecision === "hold"
          ? 1
          : 0,
    detail: "structural proxy only — human layer owns true significance",
  });

  // Factual accuracy proxy: no fabricated citations + grounding
  checks.push({
    name: "factual_accuracy_proxy",
    dimension: "factual_accuracy",
    layer: "deterministic",
    pass:
      unknownSourceIds.length === 0 &&
      (groundingRatio >= 0.8 || example.expectations.publishDecision === "hold"),
    score:
      unknownSourceIds.length === 0
        ? groundingRatio
        : 0,
    detail: "proxy via grounding + citation integrity",
  });

  if (example.expectations.publishDecision) {
    const held = Boolean(example.inputs.holdReason) ||
      example.inputs.evidenceStatus === "held";
    const expectedHold = example.expectations.publishDecision === "hold";
    checks.push({
      name: "publish_hold_decision",
      dimension: "structural",
      layer: "deterministic",
      pass: held === expectedHold,
      detail: `held=${held}; expected=${example.expectations.publishDecision}`,
    });
  }

  const mustPassDims = Object.entries(example.expectations.dimensions ?? {})
    .filter(([, v]) => v?.mustPass)
    .map(([k]) => k);

  for (const dim of mustPassDims) {
    const related = checks.filter((c) => c.dimension === dim);
    if (related.length && related.every((c) => !c.pass)) {
      checks.push({
        name: `must_pass:${dim}`,
        dimension: dim as EvalCheck["dimension"],
        layer: "deterministic",
        pass: false,
        detail: "expectation.mustPass failed",
      });
    }
  }

  return {
    id: example.id,
    pass: checks.every((c) => c.pass),
    checks,
    layer: "deterministic",
  };
}
