# Briefing Lab V3 — Staged Research & Journalism

**Status:** Lab-only opt-in (`--research-engine=v3`)  
**Date:** 2026-12-08 (America/Chicago)  
**Constraint:** V1 and V2 remain intact experimental baselines. No production path changes.

## Architecture

Deterministic host orchestration (no multi-agent swarm, no new framework):

```text
Scope → Research → Evidence Dossier → Journalism → Verification → Edition Review
```

| Stage | Role | Agentic? | Capacity |
| --- | --- | --- | --- |
| Scope | Durable `LabV3ResearchBrief` (objectives + diversity obligations) | No (deterministic) | reserved inference |
| Research | Investigative researcher via reused `LabV2ToolHost` + evidence-aware director context | Bounded loop | maxQueries / maxExtracts / maxToolCalls / $ |
| Dossier | Freeze evidence; retain richer extracts, quotations, questionIds, contradictions | No | reserved |
| Journalism | Dedicated **LLM journalist** after research freeze (structural journalist = offline tests only) | Single invocation | reserved ≠ spent |
| Verification | Independent headline/body-vs-cited-evidence + semantic coverage + stacked labels | Assessor | reserved |
| Edition | Existing Lab edition review | Existing | reserved |

Two specialized AI roles only (authorized live / unpaid model path):

1. **Investigative researcher** — `createLlmDirector` tool loop; banned from `write_narrative` / `verify_claims`. Sees PR #37 evidence-aware context (excerpts, tool outcomes, assessments, budgets, candidate relevance).
2. **Journalist** — `createLlmJournalist` dedicated write on frozen dossier; may narrow/rewrite headline.

**Fail-closed live adapters:** scripted directors, structural journalists, and mock semantic/extract adapters require explicit `v3Overrides.allowOfflineTestDoubles=true`. Authorized live V3 refuses missing live adapters.

## Lifecycle / handoff schemas

- `LabV3ResearchBrief` — question-specific retrieval objectives + source-diversity obligations + stop rules. Domain diversity alone does **not** establish independent corroboration.
- `LabV3EvidenceDossier` — documents with original ids, excerpts, quotations, provenance (`packet_intake` | `extracted_retained` | …), contradictions, unresolved questions (+ explicit unresolved reasons), diversity flags.
- `LabV3StoryDraft` — headline (+ rewritten flag), body, claims→dossier sourceIds, uncertaintyNotes (never a substitute for sources).
- `LabV3StageTrace` — per-stage ok / duration / notes / spentUsd (reserved reported separately).

## Host-enforced protections (not advisory)

- Diversity / premature-exit gate: refuse research-complete while open primary/corroboration intents lack question-specific investigative attempts; domain-family count ≠ corroboration.
- Stage budgets via `LAB_V3_DEFAULT_STAGE_BUDGETS` + `LabV3StageBudgetTracker` (reserved fences never counted as actual spend) + shared combined/cumulative budgets.
- Untrusted-evidence delimiters, extract dedupe, checkpoints, LangSmith spans (model I/O + source-content redaction defaults unchanged).
- Independent gates: narrative↔ledger coverage AND claim↔cited-evidence semantic assessment (neither upgrades the other). Headline/body acceptance is semantic; lexical overlap is diagnostic only.
- Claim assessment uses **only that claim’s cited excerpts** (wrong citation cannot borrow support elsewhere). Corroboration counts independently supported sources/groups — not raw citation counts.
- Full-article body verification via chunking (no silent 1,200-char truncation). Narrative assessment matches by claimId only (no positional fallback).
- Stage + combined inference reservations before research director, journalism, and **every** verification assess call (claim-evidence, narrative, headline/body, corroboration) via `createBudgetAwareSemanticAssessor` (`reserved ≠ spent`).
- Verification stage capacity reconciled for ~26 assesses (`$0.14` / 40 tool-calls / 90s) by reallocating research headroom — combined ceiling stays **$0.50**.
- Assess reserves sized from serialized request content + schema + bounded output tokens; usage settled on provider throw.

## Migration / coexistence

| Engine | CLI | Behavior |
| --- | --- | --- |
| v1 | default | Unchanged deterministic Lab synthesizer |
| v2 | `--research-engine=v2` | Unchanged single investigative agent loop |
| v3 | `--research-engine=v3` | New staged pipeline |

First **paid** V3 experiment would need: founder-authorized `--allow-paid-search` + `--allow-paid-inference`, live Tavily provider armed, combined ceiling + cumulative search ledger headroom, frozen slate from a prior run, and a single-story out dir — after offline STRUCTURAL + entrypoint + unpaid Ollama editorial-eval green. Compare spend to corrected post37 **$0.181574** (see cost doc).

## Testing taxonomy

| Suite | File | Claims |
| --- | --- | --- |
| **STRUCTURAL** | `packages/llm/src/briefing-lab-v3/structural.test.ts` | Pipeline mechanics; frozen post37/38 artifact replay; stage budgets |
| **ADVERSARIAL** | `packages/llm/src/briefing-lab-v3/adversarial-verify.test.ts` | Fabricated/reversed/overstated claims; irrelevant primary; stage budget exhaustion |
| **ISOLATION** | `packages/llm/src/briefing-lab-v3/verify-isolation.test.ts` | Wrong citation isolation; independent-source corroboration; full-body tail; fail-closed IDs; request construction |
| **BUDGET-AWARE ASSESSOR** | `packages/llm/src/briefing-lab-v3/budget-aware-assessor.test.ts` | Per-call reserve/settle/record; multi-call exhaustion blocks before provider; throw settles ledger; content-based reserves |
| **SEVEN-CLAIM BUDGET** | `packages/llm/src/briefing-lab-v3/seven-claim-budget.test.ts` | Unpaid 7-claim article under `$0.50` combined with simulated usage |
| **ENTRYPOINT** | `packages/llm/src/briefing-lab-v3/briefing-lab-v3-entrypoint.test.ts` | Real `runBriefingLab` V3 wiring; fail-closed live adapters; budget exhaustion |
| **EDITORIAL-EVAL** | `packages/llm/src/briefing-lab-v3/editorial-eval.ollama.test.ts` | Unpaid local-model draft attempt; **not** editorial quality proof |

### Local-model evaluation (2026-12-08, America/Chicago)

- Installed: **Ollama** with `qwen3:4b` (2.5 GB) and `llama3.2:latest` (2.0 GB). No new downloads.
- Feasible unpaid preliminary journalist testing: **yes** (offline against frozen sanitized dossiers).
- Sample `qwen3:4b` draft on frozen post37 dossier: grounded sourceIds; body attributed to Senate questioning; **limitation** — one claim overstated “are being smuggled” vs Huang’s *belief* wording in the fixture. Not editorial-quality proof.

## Cost reconciliation & optimization

See `docs/briefing-lab-v3-cost-reconciliation.md`.

- **post37 corrected:** $0.111574 inference + $0.05 search/health + $0.02 extraction = **$0.181574** (artifact `totalActualUsd` under-counted at $0.161575).
- **V1 exact baseline:** `lab-out-fresh-v31` @ git `b569113` → **$0.223144** (`lab-result.json` sha256 `b3c80ae3…`).
