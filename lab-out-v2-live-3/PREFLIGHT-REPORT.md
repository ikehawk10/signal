# Lab V2 live-3 — unpaid Mac preflight report

**Status:** Preflight complete — **no paid calls executed**.  
**Host:** Isaac Hawkins Mac (`C02F82F2ML7L`, Darwin 24.6.0)  
**Repo:** `/Users/ihawkins/Projects/signal` @ `main` (`f37efd9`)  
**Prepared:** 2026-12-04 21:35 America/Chicago (CST)

---

## 1. Cumulative search ledger reconciliation (Mac-verified)

| Source | Search spent USD | Entries | Notes |
| --- | ---: | ---: | --- |
| **PGlite DB** `cost_stage_ledger` (authoritative) | **1.81** | 181 confirmed | `SUM(actual_usd)` stage=`search` |
| File `.data/signal/cost-ledger/cost-stage-ledger.json` | **0.81** | 81 confirmed | Subset of DB; divergence expected |
| Unified union (preflight) | **1.81** | 181 primary / 81 shared / 0 secondary-only | `using_unified_union_by_id` |
| Exp B `lab-out-fresh-v31` `_meta.costs.search` | historical **1.40** + run **0.41** → ledger **1.81** | — | Matches DB |

| Metric | Value |
| --- | ---: |
| Founder-authorized `SIGNAL_SEARCH_LIMIT_USD` (for this experiment) | **1.85** |
| Historical / unified search spent | **1.81** |
| Cumulative remaining | **0.04** (= 1.85 − 1.81) |
| Root `.env` still has | `SIGNAL_SEARCH_LIMIT_USD=1` (**stale**; paid command must override to **1.85**) |

No ledger resets, no budget file edits, no paid dispatches.

---

## 2. Locked 3-story slate (from Exp B V1 `lab-out-fresh-v31`)

Written to `/Users/ihawkins/Projects/signal/lab-out-v2-live-3/slate-from-v1.json`  
(wrapped as `{ slate: LabSlate }` for `lockedSlateFromLabResult`).

| Rank | Story ID | Theme (V1 headline theme) | V1 status |
| ---: | --- | --- | --- |
| 1 | `cd3d14db-9a24-4677-b0dd-962c917ee446` | NSA call to accelerate encryption upgrades | verified |
| 2 | `6460cbf4-cef3-43c5-82ff-f691c1e5849c` | Nvidia testimony and chip export enforcement (Huang / smuggling) | verified |
| 3 | `89f519bd-1c4e-4f44-aa51-dfe8d3514fce` | India’s proposed parliamentary expansion and redistricting | verified |

Deferred (not in live-3): Kyiv, Gaza, Canada/Carney, Buffett, Lean.

---

## 3. Unpaid preflight outcome

Command run (exact):

```bash
cd /Users/ihawkins/Projects/signal && \
SIGNAL_SEARCH_LIMIT_USD=1.85 \
pnpm briefing:lab -- \
  --preflight \
  --research-engine=v2 \
  --in /Users/ihawkins/Projects/signal/packages/db/edition-export.json \
  --slate-from /Users/ihawkins/Projects/signal/lab-out-v2-live-3/slate-from-v1.json \
  --combined-limit 0.75 \
  --out /Users/ihawkins/Projects/signal/lab-out-v2-live-3-preflight
```

Artifact: `/Users/ihawkins/Projects/signal/lab-out-v2-live-3-preflight/lab-preflight.json`

| Field | Value |
| --- | --- |
| `paidCallsExecuted` | **false** |
| `lockedSlate` / `storyCount` | true / **3** |
| `historicalSearchSpentUsd` | **1.81** |
| `cumulativeSearchLimitUsd` | **1.85** |
| `cumulativeSearchRemainingUsd` | **0.04** |
| `combinedLimitUsd` | **0.75** |
| `editionSearchCapUsd` (preflight default from env) | **0.35** (paid cmd should set **0.45** if matching Exp B) |
| `projected.searchWorstCaseUsd` | **0.03** (only **1** story affordable at $0.03/story vs $0.04 remaining) |
| `projected.inferenceWorstCaseUsd` | **0.094324** (V1-style synthesis estimates; CLI logged V2 opt-in) |
| `projected.totalWorstCaseUsd` | **0.124324** |
| `canDispatchPaidSearch` | **true** (1.81 < 1.85) |
| `canAffordProjectedCombined` | **true** |
| `ledgerSource` | `unified:production_db+file:read_only` |

### Binding constraint

Live search headroom is **$0.04**. V2 investigative search allotment inside a $0.75 combined ceiling (~$0.40 search share for 3 stories) **cannot** be funded from cumulative remaining. Expect cache/connector-first behavior and/or early search HOLDs unless founder separately authorizes a higher cumulative limit (out of scope until asked).

### Credential note (paid path)

`OPENAI_API_KEY` is present in root `.env`. **`TAVILY_API_KEY` is not present** in `.env` / `.env.local` / current process env at preflight time. Founder must ensure Tavily is armed before any paid V2 run (same as prior Exp B).

---

## 4. Exact paid V2 command — **DO NOT RUN** until founder authorizes

```bash
# =============================================================================
# DO NOT RUN until founder explicitly authorizes paid Lab V2 live-3.
# No agent may execute this block without that go-ahead.
# =============================================================================
cd /Users/ihawkins/Projects/signal && \
SIGNAL_SEARCH_LIMIT_USD=1.85 \
SIGNAL_EDITION_RESEARCH_LIMIT_USD=0.45 \
SIGNAL_LAB_COMBINED_LIMIT_USD=0.75 \
SIGNAL_LLM_PROVIDER=openai \
SIGNAL_ALLOW_HEURISTIC_FALLBACK=false \
SIGNAL_LLM_SPENDING_LIMIT_USD=10 \
SIGNAL_SEARCH_ENABLED=true \
SIGNAL_ALLOW_PAID_SEARCH=true \
SIGNAL_ALLOW_PAID_SEARCH_NETWORK=true \
SIGNAL_RESEARCH_PROVIDER=tavily \
pnpm briefing:lab -- \
  --research-engine=v2 \
  --experiment fresh \
  --in /Users/ihawkins/Projects/signal/packages/db/edition-export.json \
  --slate-from /Users/ihawkins/Projects/signal/lab-out-v2-live-3/slate-from-v1.json \
  --combined-limit 0.75 \
  --allow-paid-search \
  --allow-paid-inference \
  --out /Users/ihawkins/Projects/signal/lab-out-v2-live-3
```

Requires `OPENAI_API_KEY` + `TAVILY_API_KEY` in the environment (do not paste keys into chat).  
**Do not raise** `SIGNAL_SEARCH_LIMIT_USD` above **1.85** without a new founder authorization.  
**Do not reset** ledgers.

Optional compare after (still unpaid if reuse only):

```bash
# --compare-with /Users/ihawkins/Projects/signal/lab-out-fresh-v31/lab-result.json
```

---

## 5. Constraints honored

- No paid API calls / no `--allow-paid-*` dispatch executed
- No budget increases applied to durable config (`.env` left at stale `1`; override only for preflight process)
- No ledger resets or mutations (preflight `read_only`)
- No production Briefing / Horizon code changes
- Paid command documented only — **DO NOT RUN**
