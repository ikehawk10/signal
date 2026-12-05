# Briefing Lab

Isolated experimental Briefing workflow for editorial-intelligence quality. **Does not change production Briefing, Horizon, Following, or Discovery.**

## What it does

1. Samples **100–150** compact candidate cards from the export’s **full pre-selection corpus** (not only published edition items).
2. Gives the editor (LLM when authorized; heuristic in unpaid CI) authority over **selection, grouping, prioritization, and research objectives**.
3. Runs either **cached evidence only** (Experiment A) or **fresh AI-directed research** (Experiment B).
4. Synthesizes layered stories (**facts / interpretation / uncertainty / implications**) without Lab-side deterministic packet lifting.
5. Runs an **edition-wide review** that may remove weak / redundant / accuracy-failing stories.
6. Writes `briefing.md` (reading experience) + `lab-result.json` (diagnostics). Experiment B with `--compare-with` also writes `ab-compare.json`.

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

### Research engine V2 (Lab-only opt-in)

Default research remains the V1 deterministic orchestrator. Opt into the bounded investigative agent with:

```bash
pnpm briefing:lab -- \
  --synthetic --experiment fresh \
  --research-engine=v2 \
  --out "$REPO_ROOT/lab-out-v2"
```

V2 differences (Lab only): question ledger + tool host, slot-reserved intake, primary connectors, selective extract with separately observable `extractCostUsd`, semantic verification for consequential claims, claim-specific corroboration (including authoritative primary), natural journalistic `body` (no forced Facts/Interpretation/Uncertainty/Implications), and **HOLD** (no heuristic narrative) when inference for narrative/verify is exhausted. Production Briefing / Horizon / Following / Discovery are unchanged.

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

Preserve this directory. Experiment B reuses its slate and compares against it.

Est. inference: **~$0.13–0.45** / edition at `gpt-6.2-sol` (observed Exp A ≈ **$0.128**). Search: **$0**.

### B — Fresh research intelligence (controlled vs A)

Locks Experiment A’s eight-story slate, runs AI-directed research from each story’s `researchObjectives`, synthesizes with deeper packet context, and writes an A/B research-quality compare. **Does not overwrite Exp A artifacts.**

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
SIGNAL_SEARCH_LIMIT_USD=1 \
SIGNAL_EDITION_RESEARCH_LIMIT_USD=0.45 \
SIGNAL_LAB_COMBINED_LIMIT_USD=0.75 \
pnpm briefing:lab -- \
  --in "$REPO_ROOT/edition-export.json" \
  --experiment fresh \
  --allow-paid-inference \
  --allow-paid-search \
  --slate-from "$REPO_ROOT/lab-out-cached-paid/lab-result.json" \
  --compare-with "$REPO_ROOT/lab-out-cached-paid/lab-result.json" \
  --combined-limit 0.75 \
  --out "$REPO_ROOT/lab-out-fresh-paid"
```

**Budget (proposed combined ceiling $0.75):**

| Bucket | Cap | Notes |
| --- | ---: | --- |
| Combined this Lab run | **$0.75** | `SIGNAL_LAB_COMBINED_LIMIT_USD` / `--combined-limit` — reserves before every paid search + inference (slate/synth/review); reconciles actuals |
| Edition search | **$0.45** | `SIGNAL_EDITION_RESEARCH_LIMIT_USD` (renewable per Lab run) |
| Cumulative search | **$1.00** (exhausted) | Keep `SIGNAL_SEARCH_LIMIT_USD=1` unless the founder **explicitly** authorizes a higher amount. History is never erased. |

**Unified search ledger:** production DB (`DrizzleCostLedgerStore` / `cost_stage_ledger`) is authoritative. `--preflight` computes the DB∪file union **in memory only** (no `append` / `updateEntry` / import). Authorized paid runs import unique historical file rows by entry id into the DB (no double-counting) so every reservation sees durable full history. Missing history **fails closed**. Do not set `SIGNAL_SEARCH_LIMIT_USD=10` to unblock Exp B — that silently expands the exhausted $1 ceiling.

Inference reserves use the **actual request payload** (system + user including research evidence + JSON schema), not abbreviated prompt stubs.

**Read-only preflight** (no paid calls):

```bash
pnpm briefing:lab -- \
  --preflight \
  --in "$REPO_ROOT/edition-export.json" \
  --slate-from "$REPO_ROOT/lab-out-cached-paid/lab-result.json" \
  --combined-limit 0.75 \
  --out "$REPO_ROOT/lab-out-preflight"
```

Writes `lab-preflight.json` with historical search spend, remaining cumulative/combined authorization, and projected Experiment B search + inference costs.

If cumulative search cannot fund at least one live health+search reserve, **`--allow-paid-search` fresh runs fail closed before paid inference** (including unlocked slate). Use `--experiment cached` (no paid search) when you only want editorial synthesis on export packets.

Locked slate skips the slate LLM call, leaving more of the $0.75 for research + synthesis + review. Lab **fails closed** if durable search/inference ledgers cannot be read, live research is not armed, the provider health probe fails, or remaining combined authorization cannot cover the next reserved call.

**Research failure visibility:** `_meta.completionStatus` is `failed_research` (CLI exits non-zero) when paid fresh research yields no usable evidence. Per-story outcomes live in `_meta.researchByStoryId` / `researchSummary` (`live`, `live_cache_hit`, `export_cache`, `checkpoint_recovery`, `budget_skip`, `live_empty`, …).

**Checkpoints (per-story only):** `--out/checkpoints/research|inference` store atomic research packets and synthesis results bound to deterministic fingerprints (story/corpus inputs, research plan/objectives, provider/config, evidence packet, synthesis prompt/schema/model/promptVersion). Fingerprint mismatches are rejected. Recovery does **not** bypass live-research readiness or spending authorization; reused work is labeled `checkpoint_recovery` with `$0` new spend while historical ledger rows remain. Slate and edition-review are **not** recovered from checkpoints. Zero new search spend is valid for authentic cache/checkpoint hits with usable evidence — never for silent fixture fallback under `--allow-paid-search`.

Research behavior in B:

- Slate `researchObjectives` map to executable queries (development, historical context, competing perspectives, evidence gaps, primary sources)
- Bounded follow-up when packets remain thin / questions unanswered
- Synthesis must **answer** objectives when evidence supports answers — not merely list gaps
- Reader citations are clickable publisher links (not internal doc ids)
- Evidence gate rejects publisher-name / candidate-summary-only “verification” and the France 24 `24` statistic false positive

Outputs: `$REPO_ROOT/lab-out-fresh-paid/{briefing.md,lab-result.json,ab-compare.json}`

Completed briefing artifacts are persisted **before** A/B comparison. Compare failures cannot discard paid research/synthesis. Older Exp A artifacts missing `citations` / `factualClaims` / `costs` are normalized automatically.

#### Recover A/B compare (no paid calls)

If Exp B finished research/synthesis but A/B compare crashed on a legacy Exp A artifact:

```bash
# Prefer this when lab-result.json already exists for Exp B:
pnpm briefing:lab -- \
  --recover-ab-compare \
  --treatment "$REPO_ROOT/lab-out-fresh-paid/lab-result.json" \
  --compare-with "$REPO_ROOT/lab-out-cached-paid/lab-result.json" \
  --out "$REPO_ROOT/lab-out-fresh-paid"

# Or replay Exp B from durable LLM cache only (refuses paid dispatch on miss):
pnpm briefing:lab -- \
  --experiment fresh \
  --cache-only \
  --in "$REPO_ROOT/edition-export.json" \
  --slate-from "$REPO_ROOT/lab-out-cached-paid/lab-result.json" \
  --compare-with "$REPO_ROOT/lab-out-cached-paid/lab-result.json" \
  --combined-limit 0.75 \
  --out "$REPO_ROOT/lab-out-fresh-paid-recovered"
```

`--cache-only` serves `SIGNAL_DATA_DIR/llm-cache` hits only and disables paid search. It does not reset ledgers or raise budgets.

#### Two search limits (keep separate)

| Limit | Env | Meaning |
| --- | --- | --- |
| **Cumulative ceiling** | `SIGNAL_SEARCH_LIMIT_USD` | Founder-authorized experiment total across runs. Loaded from the unified ledger (production DB + unique file history). History is never erased. |
| **Edition / Lab-run cap** | `SIGNAL_EDITION_RESEARCH_LIMIT_USD` | Renewable per Lab execution. Independent of cumulative history. |

Paid Lab search **fails closed** if the durable ledger cannot be read. If cumulative history already meets/exceeds `SIGNAL_SEARCH_LIMIT_USD`, **no paid search is dispatched**. Actual spend is never clamped to the remaining budget — overages are reported as `budgetViolations` in `_meta.costs.search`.

## Accuracy / evidence gate

Publication requires `evidenceStatus: verified`. Diagnostics distinguish:

| State | Meaning |
| --- | --- |
| `verified` | Packet-backed, evidence-linked claims + valid source ids + dated signals + no unsupported statistics |
| `unsupported` | Evidence present but claims/sources/stats/dating fail grounding |
| `insufficient_evidence` | No usable packet corpus (publisher names / candidate summaries alone do **not** count) |

`structuralPlausibilityCheck` is **keyword/structure overlap only** — not factual verification. Invented statistics fail even when vocabulary overlaps. Outlet numerals like **France 24** are not treated as quantitative claims.

- `evaluations.structural` — gates, corpus warnings, locked-slate / budget notes  
- `evaluations.llm` — which stages used the model  
- `evaluations.human` — reserved for founder review  
- `_meta.stageMethods` — model/method per slate, synthesis, review  
- `experimentCompare` / `ab-compare.json` — story-by-story research quality (information gain, depth, source quality, freshness, readability) — **not** structural completeness  

Founder-paid inference mode **fails closed** on editorial stage failure (no silent heuristic fallback).

## Slate output budget

Slate `numPredict` is capped at **4096** output tokens. `deferred[]` is limited to **12 near-misses**; the model must not explain every rejected candidate. Remaining omissions go in `omissionsNote`. Experiment B typically **locks** the Exp A slate (`--slate-from`) and skips slate inference.

## Corpus provenance

Exports label `corpusKind`: `live_db_at_export` vs edition snapshot. Lab metadata sets `faithfulSameDayReplay: false` when the live DB at export may include post-edition material. Do not treat Lab runs as same-day replays unless provenance says otherwise.

## Costs

`_meta.costs` reports **actual** inference and search separately (authorization, historical spend, this-run spend, durable ledger total, cache savings, edition cap, cumulative ceiling, skipped-due-to-budget, overages). Paid inference is never reported as $0 when non-cache calls ran. Failed paid runs still persist usage in `lab-failure.json`.

Success for Experiment B is **not** a longer briefing — it is a briefing that leaves the reader substantially better informed than Experiment A on the same slate.
