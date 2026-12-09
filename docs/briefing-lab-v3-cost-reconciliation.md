# Lab cost reconciliation + V3 optimization strategy

**Date:** 2026-12-08 (America/Chicago)  
**Sources:** `lab-out-fresh-v31` (V1), live-3 / post33, `lab-out-v2-single-6460-post37`, `lab-out-v2-single-6460-post38`, agent-store result docs.  
**Mode:** offline artifact reconciliation only — no paid calls.

## Historical metrics table

| Run / claim | Stated metric | Artifact / ledger check | Status |
| --- | ---: | --- | --- |
| V1 Nvidia slate | **$0.223** · **8 stories / 7 published** | Matches restored `lab-out-fresh-v31` narrative (7 verified published; 1 held/removed). Cost figure is run `totalActualUsd` class (~$0.22), not cumulative search alone. | **OK** |
| live-3 (pre-#33 / #33) | **3 failures** (0 published) | Confirmed: schema/Zod contract failures before usable research on the three selected stories; no publishable articles. | **OK** |
| post37 (single `6460cbf4`) | **$0.162** | Artifact: inference $0.111574 + search/extract $0.05 ≈ **$0.161575** (rounds to $0.162). HOLD `narrative_missing_hold_no_heuristic`. | **OK** |
| post38 (single `6460cbf4`) | **$0.138** | Artifact: inference $0.08808 + search-stage $0.05 = **$0.13808**. HOLD `director_hold`. | **OK** |
| Cumulative search ledger | **$1.98 / $2.30** | After post38: before $1.93 + $0.05 = **$1.98**; ceiling **$2.30**; remaining **$0.32**. | **OK** |
| post37 “search $0.05” vs “story search $0.04” | Mixed wording | Story searches $0.04 + readiness health $0.01 = $0.05 accounted; **flag wording ambiguity only** — totals reconcile. | **FLAG (wording)** |
| post38 extract observational $0.03 | Included once in search-stage $0.05 | PR #38 fold-in: extract counted in search-stage actual, not double-added to total. | **OK** |
| V2 “published” vs V1 | V2 post37/38 published=0 | Correct — edition removed held stories. Do not compare as quality win. | **OK** |

No numerical discrepancy requiring ledger repair. Only soft flag: post37 prose sometimes says “story search $0.04” without restating the $0.01 health line in the same sentence.

## Realistic cost-optimization strategy (quality-preserving)

Assumptions for a future **single-story paid V3** under combined ≤ **$0.50** and cumulative search ≤ **$2.30** (remaining ≈ **$0.32** today):

| Lever | Mechanism | Expected $ impact (1 story) | Quality risk if misused |
| --- | --- | --- | --- |
| **Model tiering by stage** | Scope/dossier: cheap/small or deterministic; Research director: mid; Journalism: mid-high; Verify: mid; Edition: cheap | Save **~$0.03–0.06** vs uniform premium | Under-tiering journalism hurts prose |
| **Research query discipline** | 1 primary-family search + 1 diversity search before any third; host diversity gate already forces this | Avoid wasted **$0.02–0.03** (post38 left 3 queries unused after early HOLD; post37 burned 4 with double extract) | Over-search without intake wastes $ |
| **Extract cache / dedupe** | Reuse normalized URL cache (already in host) | Save **$0.01** per duplicate (post37 re-extracted same URL) | None |
| **Context compression** | Dossier excerpts capped; journalist sees frozen dossier not full tool trace | Save **~$0.02–0.05** inference tokens | Over-compression drops quotes |
| **Guaranteed journalism on meaningful evidence** | Separate stage — spend reserved narrative $ even if researcher would HOLD | Uses reserved **~$0.05** deliberately | Must keep verify gates |
| **Stage dollar reserves** | Host-enforced `LAB_V3_DEFAULT_STAGE_BUDGETS` | Prevents research from eating verify/edition | Too-tight research reserve → thin dossiers |

### Illustrative budget split (single story, $0.50 combined)

| Bucket | Cap (USD) | Notes |
| --- | ---: | --- |
| Research search+extract | 0.08 | ≤4 queries × $0.01 + ≤3 extracts × $0.01; prefer 2+1 |
| Research director inference | 0.20 | Bounded turns; stop after diversity satisfied or remQ=0 |
| Journalism inference | 0.08 | One dedicated write on dossier |
| Verification inference | 0.05 | Semantic assessor only |
| Edition / misc | 0.05 | Existing review |
| Contingency | 0.04 | Health checks, retries refused by policy |

**Target first paid V3 single-story envelope:** ≈ **$0.25–0.35** actual (under $0.50), with cumulative search delta ≤ **$0.06** if health+2 search+3 extract.

## Remaining limitations

- Offline STRUCTURAL tests prove mechanics, not live Tavily ranking or OpenAI director quality.
- Local Ollama editorial-eval is preliminary and often weak on source-id discipline.
- V3 still depends on V2 tool host semantics for search/extract/intake.
- No claim that V3 will beat V1’s published Nvidia article until a paid experiment.
