/**
 * EDITORIAL-EVAL (unpaid / local Ollama) — NOT a STRUCTURAL CI quality gate.
 *
 * These tests may call local Ollama models when installed (qwen3:4b / llama3.2).
 * On CI / hosts without Ollama they soft-skip — never fail the suite.
 * Do not treat pass/fail here as editorial-quality proof.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { LabV3EvidenceDossierSchema } from "@signal/domain";
import { checkOllamaHealth } from "../ollama.js";
import { getLlmConfig } from "../config.js";
import { buildLabV3ResearchBrief, runOllamaJournalistOnDossier } from "./index.js";
import {
  WARREN_OPENING_URL,
  WARREN_QUESTIONING_BODY,
  WARREN_QUESTIONING_URL,
  nvidiaCardAndSlate,
} from "./fixtures.js";
import { assertDraftGroundedInDossier } from "./journalist.js";

const FROZEN_POST37_DOSSIER = LabV3EvidenceDossierSchema.parse({
  storyId: nvidiaCardAndSlate().card.id,
  briefFingerprint: "post37freeze",
  documents: [
    {
      id: "doc_warren_q",
      url: WARREN_QUESTIONING_URL,
      title: "Warren Questioning of NVIDIA CEO Jensen Huang",
      publisher: "Senate Banking Committee",
      sourceClass: "primary",
      independenceGroup: "banking.senate.gov",
      domainFamily: "us_senate",
      excerpt: WARREN_QUESTIONING_BODY,
      quotations: [
        "Huang stated he believes computers with Nvidia chips are being smuggled",
      ],
      provenance: "extracted_retained",
      questionIds: ["q_primary_document"],
    },
    {
      id: "doc_opening",
      url: WARREN_OPENING_URL,
      title: "Warren Opening Statement",
      publisher: "Senate Banking Committee",
      sourceClass: "primary",
      independenceGroup: "banking.senate.gov",
      domainFamily: "us_senate",
      excerpt:
        "Opening statement for AI export-controls hearing with Nvidia CEO before the Senate Banking Committee.",
      quotations: [],
      provenance: "packet_intake",
      questionIds: ["q_primary_document"],
    },
  ],
  unresolvedQuestions: [
    {
      id: "q_independent_corroboration",
      intent: "independent_corroboration",
      status: "open",
      text: "Independent corroboration open",
    },
  ],
  contradictions: [],
  gaps: ["independent_corroboration:open", "dated_fact:open"],
  usableEvidence: true,
  meaningfulSupportedEvidence: true,
  diversitySatisfied: false,
  domainFamilies: ["us_senate"],
  independenceGroups: ["banking.senate.gov"],
  researchNotes: ["editorial_eval_frozen_post37"],
});

describe("Lab V3 EDITORIAL-EVAL — local Ollama journalist (unpaid)", () => {
  it("reports whether unpaid local journalist eval is feasible (soft-skip without Ollama)", async () => {
    const cfg = getLlmConfig();
    const health = await checkOllamaHealth({
      ...cfg,
      ollamaModel: "qwen3:4b",
    });
    // Feasibility report — not an editorial quality assertion, and not a CI gate.
    if (!health.ok) {
      expect(health.ok).toBe(false);
      expect(health.error || "ollama_unreachable").toBeTruthy();
      return;
    }
    expect(health.models.length).toBeGreaterThanOrEqual(0);
    const hasQwen = health.models.some((m) => m.startsWith("qwen3:4b"));
    const hasLlama = health.models.some((m) => m.startsWith("llama3.2"));
    if (!hasQwen && !hasLlama) {
      // Ollama up but neither preferred model installed — report, don't fail CI.
      expect(health.models).toEqual(expect.any(Array));
      return;
    }
    expect(hasQwen || hasLlama).toBe(true);
  }, 30_000);

  it("runs unpaid preliminary journalist draft on frozen post37 dossier when Ollama is available", async () => {
    const { card, slateItem } = nvidiaCardAndSlate();
    const brief = buildLabV3ResearchBrief({ card, slateItem });
    let result = await runOllamaJournalistOnDossier({
      brief,
      dossier: FROZEN_POST37_DOSSIER,
      model: "qwen3:4b",
    });
    if (result.feasible && (result.error || !result.draft)) {
      const fallback = await runOllamaJournalistOnDossier({
        brief,
        dossier: FROZEN_POST37_DOSSIER,
        model: "llama3.2",
      });
      if (fallback.draft) result = fallback;
      else if (!result.error && fallback.error) result = fallback;
    }

    const outDir = resolve(process.cwd(), "lab-out-v3-ollama-editorial-eval");
    mkdirSync(outDir, { recursive: true });

    if (!result.feasible) {
      writeFileSync(
        resolve(outDir, "report.json"),
        JSON.stringify(
          {
            feasible: false,
            reason: result.reason,
            model: result.model,
            note: "soft-skip: Ollama unavailable in this environment (expected on CI)",
          },
          null,
          2,
        ),
      );
      expect(result.reason).toBeTruthy();
      return;
    }
    if (result.error) {
      writeFileSync(
        resolve(outDir, "report.json"),
        JSON.stringify({ feasible: true, error: result.error, model: result.model }, null, 2),
      );
      expect(result.error.length).toBeGreaterThan(0);
      return;
    }
    expect(result.draft).toBeDefined();
    expect(result.draft!.body.length).toBeGreaterThan(24);
    const grounded = assertDraftGroundedInDossier(
      result.draft!,
      FROZEN_POST37_DOSSIER,
    );
    writeFileSync(
      resolve(outDir, "report.json"),
      JSON.stringify(
        {
          feasible: true,
          model: result.model,
          grounded,
          headline: result.draft!.headline,
          headlineRewritten: result.draft!.headlineRewritten,
          narrowedScope: result.draft!.narrowedScope,
          body: result.draft!.body,
          claims: result.draft!.claims,
          uncertaintyNotes: result.draft!.uncertaintyNotes,
          limitations: [
            "EDITORIAL-EVAL only — not a quality gate",
            "Local small model (qwen3:4b); may invent source ids or hedge poorly",
            "Frozen sanitized fixtures, not live Tavily extracts",
          ],
        },
        null,
        2,
      ),
    );
    if (!grounded.ok) {
      expect(grounded.errors.join("|")).toMatch(/claim_/);
    }
  }, 180_000);
});
