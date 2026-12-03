# Evaluation Strategy — Signal

> Proposal for review. Quality is a product feature. Labels mark **CONFIRMED** goals, **ASSUMPTIONS**, and **RECOMMENDATIONS**.

---

## 1. Why evals ship with the MVP

**CONFIRMED** long-term capability: automated AI quality evals.

**RECOMMENDATION** — Treat evaluation as a **pipeline stage and CI gate**, not a blog-post aspiration. A news summarizer that sounds confident while inventing details is worse than no product.

We care about three integrity properties:

1. **Factual accuracy** — claims match the source material provided to the model (and, over time, the external world).
2. **Citation integrity** — cited sources actually support the claims they are attached to.
3. **Summary quality** — useful, calm, complete enough, non-sensational, epistemically labeled.

---

## 2. Threat model (what goes wrong)

| Failure mode | Example | User harm |
| --- | --- | --- |
| Hallucinated fact | Invents a vote count not in sources | Misinformation |
| Orphan citation | Cites Reuters for a claim Reuters didn’t make | False trust |
| Source amnesia | Omits crucial uncertainty present in sources | Overconfidence |
| Sensational drift | “Crisis erupts” when sources say “dispute continues” | Anxiety / manipulation |
| Framing laundering | Presents one outlet’s opinion as neutral fact | Bias amplification |
| Stale cluster merge | Unrelated events fused by similar titles | Confusion |
| Interest misfire | Floods briefing with low-relevance outrage | Wasted time |

---

## 3. Evaluation layers

**RECOMMENDATION** — Four layers, increasing cost:

### Layer A — Deterministic / structural (cheap, CI)

Run on every PR that touches prompts or summarization code.

- Output parses against Zod schema (required fields, enum labels)
- Every `fact`-labeled sentence has ≥1 citation with `url` + `article_id`
- Citation URLs ⊆ URLs provided in the prompt context
- No empty summary / no duplicate cluster IDs in one briefing
- Profanity/sensational lexicon checks as soft warnings (not gospel)

**Acceptance (MVP):** 100% of structural checks pass on golden fixtures.

### Layer B — Faithfulness to provided sources (core)

**ASSUMPTION** — For MVP, “accuracy” means **faithful to retrieved sources**, not full world-knowledge fact-checking. Open-world verification is a later phase (and much harder).

Methods (combine; don’t bet on one):

| Method | How | Pros | Cons |
| --- | --- | --- | --- |
| **Human rubric** on golden set | Score 0–2 on faithfulness, citation support, calmness | Gold standard | Slow; small N |
| **LLM-as-judge** with source bundle | Judge only given sources + claim + citation | Scalable | Judge bias; needs calibration |
| **NLI / entailment-style check** | Claim vs cited snippet | More mechanical | Brittle on paraphrase |
| **Span overlap heuristics** | Key entities/numbers in claim appear in sources | Catches numeric invention | Misses semantic lies |

**RECOMMENDATION** — Start with **human-scored golden set (30–50 items)** + **LLM-as-judge** constrained to source text + **numeric/entity hallucination heuristics**. Calibrate judge against humans before gating releases.

### Layer C — Citation integrity specifically

For each cited claim:

1. Retrieve stored snippet/title for `article_id`
2. Ask: does this source **support**, **partially support**, **irrelevant**, or **contradict**?
3. Fail closed on **irrelevant** and **contradict** for `fact` labels

**Target (MVP):** ≥90% support or partial-support on sampled `fact` claims; 0% contradict on release candidates.

### Layer D — Product / editorial quality

Periodic (weekly) review, not every commit:

- Completeness vs user interests (recall of major relevant stories — subjective)
- Redundancy across briefing items
- Tone: anxiety/sensationalism rubric
- Framing notes present when multi-source disagreement exists
- Time-to-skim estimate vs actual

---

## 4. Rubrics (concise)

### Faithfulness (0–2)

| Score | Meaning |
| --- | --- |
| 2 | All factual claims supported by provided sources |
| 1 | Minor unsupported color or omission; no material invention |
| 0 | Material invention, wrong numbers, or false attribution |

### Citation support (0–2)

| Score | Meaning |
| --- | --- |
| 2 | Cited source clearly supports the claim |
| 1 | Weak/indirect support; reader can still verify with effort |
| 0 | Citation does not support claim |

### Epistemic labeling (0–2)

| Score | Meaning |
| --- | --- |
| 2 | Facts vs interpretation vs speculation correctly separated |
| 1 | Mostly right; one mild mislabel |
| 0 | Opinion presented as fact or speculation unmarked |

### Calmness / anti-sensationalism (0–2)

| Score | Meaning |
| --- | --- |
| 2 | Neutral diction; uncertainty preserved |
| 1 | Mild hype language |
| 0 | Alarmist or manipulative framing |

**Release heuristic (RECOMMENDATION):** mean faithfulness ≥1.7; citation 0-rate ≤5% on golden set; no score-0 faithfulness on “must-not-fail” cases.

---

## 5. Golden set design

**RECOMMENDATION**

- 30–50 fixtures at MVP; grow to 100+ as failure modes appear
- Each fixture: `sources[]`, `user_interest_context`, `model_output` (or generate live), `human_scores`, tags
- Stratify: politics, science, business, ambiguous breaking stories, single-source, conflicting sources, sparse snippets
- Include **adversarial** cases: contradictory outlets, satire markers, corrected articles, thin RSS descriptions

Store under `packages/evals/cases/` as JSON; never require production DB to run unit evals.

---

## 6. Online / production monitoring

After briefings exist in prod:

| Signal | Collection | Action |
| --- | --- | --- |
| Random sample of items/day | Async judge + weekly human spot-check | Prompt/regression alerts |
| User “this looks wrong” control | Explicit feedback | Quarantine + case promotion to golden set |
| Regeneration diffs | Compare v1 vs v2 summaries | Detect instability |
| Cost/latency | Tokens, duration | Budget caps |

**ASSUMPTION** — Solo user feedback is noisy but high-signal; instrument it early even without fancy analytics.

---

## 7. What we are *not* claiming

- Evals do **not** prove journalistic truth in the open world.
- LLM judges are **not** substitutes for responsibility; they are regression detectors.
- Passing CI does **not** mean the briefing is wise — only that it meets explicit integrity bars.

---

## 8. Implementation sketch (when coding begins)

1. Zod schemas for briefing item outputs
2. `pnpm eval` runs Layer A + golden Layer B/C
3. CI fails on structural regressions; nightly runs judge suite
4. Human review checklist in repo for expanding golden set
5. Promote production failures → fixtures within 48 hours of discovery

Detailed scheduling belongs in [ROADMAP.md](ROADMAP.md). Prompt/model choices that affect evals are open in [DECISIONS.md](DECISIONS.md).

---

## 9. Phase 3 eval expansion (shipped)

Deterministic suites under `packages/evals/cases/`:

| Suite | Focus |
| --- | --- |
| `golden.json` | Grounding, framing, injection, prediction, discovery |
| `hard.json` | Adversarial / syndicate / forecast-not-fact |
| `phase3.json` | Trust notes, horizon distinctness, depth/non-truncation, consumer UX hygiene, reliability labels |

**CI gate:** all three suites must pass 100% on the heuristic path.  
**Live Ollama / live OpenAI:** optional founder-side only — never fabricated by remote agents. See [PHASE_3_CONTRACTS.md](PHASE_3_CONTRACTS.md) and [EVAL_RESULTS.md](EVAL_RESULTS.md).

---

*Proposal — calibrate thresholds with real fixtures before treating them as hard gates. Phase 3 fixture gates are active in CI.*
