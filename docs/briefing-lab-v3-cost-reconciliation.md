# Lab cost reconciliation + V3 optimization strategy

**Date:** 2026-12-08 (America/Chicago)  
**Sources:** `lab-out-fresh-v31` (V1 @ git `b569113`), `lab-out-v2-single-6460-post37`, `lab-out-v2-single-6460-post38`, agent-store result docs.  
**Mode:** offline artifact reconciliation only — no paid calls.

## Historical metrics table

| Run / claim | Stated metric | Artifact / ledger check | Status |
| --- | ---: | --- | --- |
| V1 Nvidia slate (`lab-out-fresh-v31`, git `b569113`) | **$0.223144** · **8 stories / 7 published** | Exact artifact: inference **$0.193144** + search **$0.03** = **$0.223144** `totalActualUsd`. SHA-256 `lab-result.json` = `b3c80ae3e8da02db…`; `briefing.md` = `8253a33465e0dcf1…`. 7 verified published; 1 held/removed. | **OK (exact)** |
| live-3 (pre-#33 / #33) | **3 failures** (0 published) | Confirmed: schema/Zod contract failures before usable research on the three selected stories; no publishable articles. | **OK** |
| post37 (single `6460cbf4`) | **Corrected $0.181574** | Components: inference **$0.111574** + search/health **$0.05** + extraction **$0.02** = **$0.181574**. Artifact `totalActualUsd` reported **$0.161575** (inference + search-stage $0.05) and nested `extractUsd=$0.02` without adding extract into the headline total — **ledger under-count vs economic cost**. HOLD `narrative_missing_hold_no_heuristic`. | **CORRECTED** |
| post38 (single `6460cbf4`) | **$0.138** | Artifact: inference $0.08808 + search-stage $0.05 = **$0.13808**. Nested extract observational $0.03 folded into search-stage actual (PR #38). HOLD `director_hold`. | **OK** |
| Cumulative search ledger | **$1.98 / $2.30** | After post38: before $1.93 + $0.05 = **$1.98**; ceiling **$2.30**; remaining **$0.32**. | **OK** |
| post37 “search $0.05” vs “story search $0.04” | Mixed wording | Story searches $0.04 + readiness health $0.01 = $0.05 search/health; extract $0.02 is **additional** for corrected total. | **FLAG → corrected above** |
| V2 “published” vs V1 | V2 post37/38 published=0 | Correct — edition removed held stories. Do not compare as quality win. | **OK** |

### post37 corrected arithmetic (authoritative for V3 docs)

```text
$0.111574  inference (actual)
$0.05      search/health (story searches $0.04 + readiness $0.01)
$0.02      extraction
---------
$0.181574  corrected economic total
```

Artifact files still show `totalActualUsd=0.161575` — do not “repair” historical JSON; document the under-count and use **$0.181574** in V3 planning comparisons.

### V1 baseline fingerprint (git `b569113`)

| File | SHA-256 (prefix) | Bytes |
| --- | --- | ---: |
| `lab-out-fresh-v31/lab-result.json` | `b3c80ae3e8da02db…` | 120606 |
| `lab-out-fresh-v31/briefing.md` | `8253a33465e0dcf1…` | 19528 |

V1 cost breakdown matches original baseline: inference $0.193144 + search $0.03 = **$0.223144**.

## Realistic cost-optimization strategy (quality-preserving)

Assumptions for a future **single-story paid V3** under combined ≤ **$0.50** and cumulative search ≤ **$2.30** (remaining ≈ **$0.32** today):

| Lever | Mechanism | Expected $ impact (1 story) | Quality risk if misused |
| --- | --- | --- | --- |
| **Model tiering by stage** | Scope/dossier: cheap/small or deterministic; Research director: mid; Journalism: mid-high; Verify: mid; Edition: cheap | Save **~$0.03–0.06** vs uniform premium | Under-tiering journalism hurts prose |
| **Research query discipline** | 1 primary-family search + 1 diversity search before any third; host diversity gate already forces this | Avoid wasted **$0.02–0.03** (post38 left 3 queries unused after early HOLD; post37 burned 4 with double extract) | Over-search without intake wastes $ |
| **Extract cache / dedupe** | Reuse normalized URL cache (already in host) | Save **$0.01** per duplicate (post37 re-extracted same URL) | None |
| **Context compression** | Dossier excerpts capped; journalist sees frozen dossier not full tool trace | Save **~$0.02–0.05** inference tokens | Over-compression drops quotes |
| **Guaranteed journalism on meaningful evidence** | Separate stage — spend reserved narrative $ even if researcher would HOLD | Uses reserved **~$0.05** deliberately | Must keep verify gates |
| **Stage dollar reserves** | Host-enforced `LAB_V3_DEFAULT_STAGE_BUDGETS` + `LabV3StageBudgetTracker` (reserved ≠ spent) | Prevents research from eating verify/edition | Too-tight research reserve → thin dossiers |

### Illustrative budget split (single story, $0.50 combined)

| Bucket | Cap (USD) | Notes |
| --- | ---: | --- |
| Research search+extract | 0.08 | ≤4 queries × $0.01 + ≤3 extracts × $0.01; prefer 2+1 |
| Research director inference | 0.16 | Stage `maxInferenceUsd` after reallocation to verification |
| Journalism inference | 0.05 | One dedicated write on dossier |
| Verification inference | 0.14 | ~26 content-reserved assesses + final-call estimate headroom |
| Edition / misc | 0.05 | Existing review |
| Contingency | 0.02 | Health checks, retries refused by policy |

**Stage capacity reconciliation (no combined-ceiling increase):** verification was previously `$0.03` / `1` tool-call / `20s` — incompatible with ~26 assesses @ ~`$0.104`. Reallocated from research: verification now `$0.14` / `40` tool-calls / `90s`; research inference `$0.16` / `60s`. Combined ceiling remains **$0.50**.

**Target first paid V3 single-story envelope:** ≈ **$0.25–0.35** actual (under $0.50), with cumulative search delta ≤ **$0.06** if health+2 search+3 extract. Compare against corrected post37 **$0.181574**, not the under-counted $0.161575 ledger total.

## Unpaid cost projection — representative V3 article (7 consequential claims)

Offline projection only (no paid calls). Assumes one story, 7 consequential claims, ~2 cited sources/claim, ~3 body semantic chunks, 6 research director turns, 2 searches, 2 extracts.

### Provider / inference call counts by stage

| Stage | Call kind | Count | Notes |
| --- | --- | ---: | --- |
| Scope | — | 0 | Deterministic brief |
| Research | Director `completeJson` | **6** | Bounded turns; each turn budget-reserved |
| Research | Search (Tavily) | **2** | Primary + diversity |
| Research | Extract (Tavily) | **2** | URL dedupe assumed |
| Dossier | — | 0 | Deterministic freeze |
| Journalism | Journalist `completeJson` | **1** | Single dedicated write |
| Verification | Claim↔cited-evidence assess | **7** | One isolated assess per claim |
| Verification | Narrative↔ledger assess | **1** | One batch for extracted assertions |
| Verification | Headline + body chunks | **4** | 1 headline + 3 body chunks (full article) |
| Verification | Per-source corroboration | **14** | 7 claims × 2 sources (independent) |
| Edition | Review (existing) | **1** | Host edition review |
| **Total inference-shaped calls** | | **≈33** | 6 dir + 1 journ + 26 verify + 1 edition |
| **Total retrieval calls** | | **4** | 2 search + 2 extract |

### Dollar projection (illustrative mid-tier rates; unpaid / not a live quote)

| Bucket | Assumed unit | Projected USD |
| --- | --- | ---: |
| Research director (6 × ~$0.012) | mid model | **0.072** |
| Journalism (1 × ~$0.025) | mid-high | **0.025** |
| Verification assess (26 × ~$0.004) | mid/small | **0.104** |
| Edition review (1 × ~$0.015) | cheap/mid | **0.015** |
| Search+extract (4 × $0.01) | Tavily | **0.040** |
| **Projected total** | | **≈ $0.256** |

Fits under combined **$0.50** with headroom for one schema-repair director call. Verification is now the largest inference surface because corroboration is per-source and every assess is budget-reserved (including corroboration — no settle-before-corroboration hole).

**Reservation sizing:** each verify assess reserves from the full serialized semantic request (`buildSemanticAssessRequest`: system + claims/excerpts JSON + `SEMANTIC_FORMAT` schema + bounded `numPredict`), not claim-count stubs. Usage-ledger deltas are settled even when the underlying provider throws.

**Unpaid integration proof:** `seven-claim-budget.test.ts` runs a representative 7-claim article with realistic simulated usage under intended experiment config (`LabCombinedBudget(0.50)`) and completes verified inside the existing combined ceiling.

## Remaining limitations

- Offline STRUCTURAL + entrypoint tests prove mechanics / fail-closed wiring, not live Tavily ranking or OpenAI director quality.
- Local Ollama editorial-eval is preliminary and often weak on source-id discipline.
- V3 still depends on V2 tool host semantics for search/extract/intake.
- Historical post37 JSON still stores under-counted `totalActualUsd`; narrative uses corrected **$0.181574**.
- No claim that V3 will beat V1’s published Nvidia article until a paid experiment.
