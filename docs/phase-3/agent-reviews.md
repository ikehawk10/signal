# Phase 3 — Independent PR reviews (Agent 5)

Review date: 2026-12-02 (America/Chicago). Live Ollama **not** re-tested.

## Stacking recommendation

1. **#9 (Agent 2) is on `main`** — #12 restacked onto that tip; D13–D17 preserved (no duplicate Agent 2 commits needed beyond merge).
2. **#11 (Agent 3)** — merged into #12; ADR renumbered to **D18**.
3. **#10 (Agent 4)** — merged into #12 through tip `7c9dd34`; ADR **D19**; chats detach/reattach across rebuilds (no delete); empty follow = none; auth scopes; `shouldNotifyMaterialUpdate`.
4. **#13 (Agent 1)** — expanded editorial brief folded into #12 (`71a8b46`): registry/completeness/clustering/ranking/experience selection; schema additives (`ArticleCompleteness`, ranking dimension keys, PipelineMetrics funnel). Reuters stays disabled (not URL-swapped). `selectHorizon` name collision resolved: Agent 3 eligibility API owns package export; Agent 1 heuristic renamed `selectHorizonStories`.

Remaining: keep #12 as integration tip; siblings rebase onto `main`/`#12` rather than stacking on closed #9.

---

## PR #9 — Agent 2 AI reasoning

| Check | Result |
| --- | --- |
| Contract compliance | Pass — `packages/llm/**` + docs; no domain schema redefine |
| Architecture | Pass — adaptive depth still single-pass; aligns with D8 |
| Tests | Pass claim (56); CI was green / re-running on sync |
| Security | Pass — keeps untrusted wrappers; rejects length-truncated JSON |
| Product value | High — truncation hygiene + semantic quoteSpan checks |
| Live Ollama claims | Correctly marked unverified |
| Merge risk | Low vs #12 |

**Verdict:** Approve for merge after #12 (or rebase onto #12).

## PR #11 — Agent 3 Horizon

| Check | Result |
| --- | --- |
| Contract compliance | Pass — additive horizon module; briefing selection not rewritten |
| Architecture | Pass — distinct Horizon selection + UX |
| Schema | Additive `horizonNotes` / forecast attribution — compatible with `trustNotes` if merged carefully |
| ADR clash | **Fail soft** — claimed D13; must renumber |
| Eval ownership | Respected (did not overwrite EVAL_RESULTS) |
| Merge risk | Medium — `pipeline.ts` + `schemas.ts` + DECISIONS |

**Verdict:** Approve with ADR renumber + rebase onto #12.

## PR #10 — Agent 4 Personalization

| Check | Result |
| --- | --- |
| Contract compliance | Pass — personalization/narrative/chat-memory modules |
| Filter bubble | Pass — consequential floor retained per notes |
| ADR clash | **Fail soft** — also claimed D13 → renumber D19 |
| Merge risk | Medium — `pipeline.ts` vs Agent 3; StoryCard additive OK |
| Eval ownership | Respected |

**Verdict:** Approve with ADR renumber; merge after #11 or reconcile pipeline once.

## Agent 1 — News / editorial

No PR open at review time. Reuters 404 contract documented; expect registry + ranking PR. **Blocked** on URL replacement until PR appears.

## Integration PR

Prefer evolving **#12** into the integration branch after stacking, or open `cursor/phase-3-integration` once 9/10/11 merge. Do not squash incompatible schema renames.
