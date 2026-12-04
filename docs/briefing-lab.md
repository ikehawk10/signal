# Briefing Lab

Isolated experimental Briefing workflow for editorial-intelligence quality. **Does not change production Briefing, Horizon, Following, or Discovery.**

## What it does

1. Samples **100–150** compact candidate cards from the export’s **full pre-selection corpus** (not only published edition items).
2. Gives the editor (LLM when authorized; heuristic in unpaid CI) authority over **selection, grouping, prioritization, and research objectives**.
3. Runs either **cached evidence only** or **fresh research**.
4. Synthesizes layered stories (**facts / interpretation / uncertainty / implications**) without Lab-side deterministic packet lifting.
5. Runs an **edition-wide review** that may remove weak / redundant / accuracy-failing stories.
6. Writes `briefing.md` (reading experience) + `lab-result.json` (diagnostics).

## Paths (PNPM workspaces)

`pnpm briefing:lab` and `pnpm edition:export` run via `pnpm --filter` with the **package** as `cwd` (`packages/llm`, `packages/db`). Relative `--in` / `--out` paths therefore resolve under those packages, not the monorepo root.

**Always pass absolute paths** (or `$PWD/...` from the repo root):

```bash
# From the signal monorepo root:
REPO_ROOT="$(pwd)"
```

## Export prerequisite

```bash
pnpm edition:export -- --out "$REPO_ROOT/edition-export.json"
```

Exports now include `corpus.*` with `_meta.corpusScope: "full_preselection"`. `stories` / `clusters` remain edition-scoped for Horizon replay compatibility.

## Unpaid / agent runs (default)

```bash
# Synthetic 120-cluster corpus (no DB required)
pnpm briefing:lab -- --synthetic --experiment cached --out "$REPO_ROOT/lab-out-cached"
pnpm briefing:lab -- --synthetic --experiment fresh --out "$REPO_ROOT/lab-out-fresh"

# Against a real export (heuristic editors; fixture research on fresh)
pnpm briefing:lab -- --in "$REPO_ROOT/edition-export.json" --experiment cached --out "$REPO_ROOT/lab-out-cached"
pnpm briefing:lab -- --in "$REPO_ROOT/edition-export.json" --experiment fresh --out "$REPO_ROOT/lab-out-fresh"
```

These paths do **not** call OpenAI or paid search.

## Founder-paid experiments

### A — Cached evidence only (isolate editorial quality)

```bash
REPO_ROOT="$(pwd)"
SIGNAL_LLM_PROVIDER=openai \
OPENAI_API_KEY=… \
SIGNAL_ALLOW_HEURISTIC_FALLBACK=false \
pnpm briefing:lab -- \
  --in "$REPO_ROOT/edition-export.json" \
  --experiment cached \
  --allow-paid-inference \
  --out "$REPO_ROOT/lab-out-cached-paid"
```

Est. inference: **~$0.35–0.45** / edition at `gpt-6.2-sol` list rates (150-card slate + ~8 syntheses + edition review; worst-case, zero cache). Search: **$0**.

On editorial stage failure the Lab **fails closed**, prints provider/truncation/parse/Zod diagnostics, and writes `$OUT/lab-failure.json` with token usage and cost so far (does not silent-fallback to heuristics).

### B — Fresh research (maximum intelligence quality)

```bash
REPO_ROOT="$(pwd)"
SIGNAL_LLM_PROVIDER=openai \
OPENAI_API_KEY=… \
SIGNAL_ALLOW_HEURISTIC_FALLBACK=false \
SIGNAL_SEARCH_ENABLED=true \
SIGNAL_ALLOW_PAID_SEARCH=true \
SIGNAL_ALLOW_PAID_SEARCH_NETWORK=true \
SIGNAL_RESEARCH_PROVIDER=tavily \
TAVILY_API_KEY=… \
SIGNAL_SEARCH_LIMIT_USD=10 \
SIGNAL_EDITION_RESEARCH_LIMIT_USD=0.35 \
pnpm briefing:lab -- \
  --in "$REPO_ROOT/edition-export.json" \
  --experiment fresh \
  --allow-paid-inference \
  --allow-paid-search \
  --out "$REPO_ROOT/lab-out-fresh-paid"
```

Est. inference: **~$0.35–0.45** · search this edition: **≤ $0.35** · **total ~$0.70–0.80** / edition (subject to remaining cumulative headroom).

#### Two search limits (keep separate)

| Limit | Env | Meaning |
| --- | --- | --- |
| **Cumulative ceiling** | `SIGNAL_SEARCH_LIMIT_USD` | Founder-authorized experiment total across runs. Loaded from the durable `FileCostLedgerStore` (`SIGNAL_DATA_DIR/cost-ledger/cost-stage-ledger.json`). History is never erased. |
| **Edition / Lab-run cap** | `SIGNAL_EDITION_RESEARCH_LIMIT_USD` (default `$0.35`) | Renewable per Lab execution. Independent of cumulative history. |

Paid Lab search **fails closed** if the durable ledger cannot be read. If cumulative history already meets/exceeds `SIGNAL_SEARCH_LIMIT_USD`, **no paid search is dispatched**. Actual spend is never clamped to the remaining budget — overages are reported as `budgetViolations` in `_meta.costs.search`.

## Accuracy / evidence gate

Publication requires `evidenceStatus: verified`. Diagnostics distinguish:

| State | Meaning |
| --- | --- |
| `verified` | Evidence-linked claims + valid source ids + no unsupported statistics |
| `unsupported` | Evidence present but claims/sources/stats fail grounding |
| `insufficient_evidence` | No usable packet/snippet corpus |

`structuralPlausibilityCheck` is **keyword/structure overlap only** — not factual verification. Invented statistics fail even when vocabulary overlaps.

- `evaluations.structural` — gates, corpus warnings, heuristic path notes  
- `evaluations.llm` — which stages used the model  
- `evaluations.human` — reserved for founder review  
- `_meta.stageMethods` — model/method per slate, synthesis, review  

Founder-paid inference mode **fails closed** on editorial stage failure (no silent heuristic fallback).

## Slate output budget

Slate `numPredict` is capped at **4096** output tokens. `deferred[]` is limited to **12 near-misses**; the model must not explain every rejected candidate (that dump alone exceeds the budget on a 100–150 card pool). Remaining omissions go in `omissionsNote`.

## Corpus provenance

Exports label `corpusKind`: `live_db_at_export` vs edition snapshot. Lab metadata sets `faithfulSameDayReplay: false` when the live DB at export may include post-edition material. Do not treat Lab runs as same-day replays unless provenance says otherwise.

## Costs

`_meta.costs` reports **actual** inference and search separately (authorization, historical spend, this-run spend, durable ledger total, cache savings, edition cap, cumulative ceiling, skipped-due-to-budget, overages). Paid inference is never reported as $0 when non-cache calls ran. Paid fresh research uses the **durable** search cost ledger (shared with other research) plus one in-run budget tracker. Failed paid runs still persist usage in `lab-failure.json`.

| Stage | ~Input tok | ~Output tok | ~USD |
| --- | ---: | ---: | ---: |
| Slate (150 cards) | 30k | 4k | $0.10 |
| Synthesis ×8 | 36k | 10k | $0.17 |
| Edition review | 12k | 3k | $0.05 |
| **Inference** | | | **~$0.32–0.45** |
| Fresh search (cap) | | | **≤ $0.35** |
