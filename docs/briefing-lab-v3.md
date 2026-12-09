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
| Research | Investigative researcher via reused `LabV2ToolHost` | Bounded loop | maxQueries / maxExtracts / maxToolCalls / $ |
| Dossier | Freeze evidence; retain extracted-not-intaken docs | No | reserved |
| Journalism | Dedicated journalist after research freeze | Single invocation | reserved |
| Verification | Semantic coverage + completeness + stacked labels | Assessor | reserved |
| Edition | Existing Lab edition review | Existing | reserved |

Two specialized AI roles only:

1. **Investigative researcher** — tool loop; banned from `write_narrative` / `verify_claims`.
2. **Journalist** — dedicated write on frozen dossier; may narrow/rewrite headline.

## Lifecycle / handoff schemas

- `LabV3ResearchBrief` — question-specific retrieval objectives + source-diversity obligations + stop rules.
- `LabV3EvidenceDossier` — documents with original ids, excerpts, quotations, provenance (`packet_intake` | `extracted_retained` | …), contradictions, unresolved questions, diversity flags.
- `LabV3StoryDraft` — headline (+ rewritten flag), body, claims→dossier sourceIds, uncertaintyNotes (never a substitute for sources).
- `LabV3StageTrace` — per-stage ok / duration / notes / spentUsd.

## Host-enforced protections (not advisory)

- Diversity / premature-exit gate: refuse research-complete while `remQ>0` and open primary/corroboration intents without a diversity attempt / satisfied diversity.
- Stage budgets via `LAB_V3_DEFAULT_STAGE_BUDGETS` + reused V2 host ceilings.
- Untrusted-evidence delimiters, extract dedupe, checkpoints, LangSmith spans (model I/O + source-content redaction defaults unchanged).
- Independent semantic verification + publication gates preserved.

## Migration / coexistence

| Engine | CLI | Behavior |
| --- | --- | --- |
| v1 | default | Unchanged deterministic Lab synthesizer |
| v2 | `--research-engine=v2` | Unchanged single investigative agent loop |
| v3 | `--research-engine=v3` | New staged pipeline |

First **paid** V3 experiment would need: founder-authorized `--allow-paid-search` + `--allow-paid-inference`, live Tavily provider armed, combined ceiling + cumulative search ledger headroom, frozen slate from a prior run, and a single-story out dir — after offline STRUCTURAL + unpaid Ollama editorial-eval green.

## Testing taxonomy

| Suite | File | Claims |
| --- | --- | --- |
| **STRUCTURAL** | `packages/llm/src/briefing-lab-v3/structural.test.ts` | Pipeline mechanics with mocked providers |
| **EDITORIAL-EVAL** | `packages/llm/src/briefing-lab-v3/editorial-eval.ollama.test.ts` | Unpaid local-model draft attempt; **not** editorial quality proof |

### Local-model evaluation (2026-12-08, America/Chicago)

- Installed: **Ollama** with `qwen3:4b` (2.5 GB) and `llama3.2:latest` (2.0 GB). No new downloads.
- Feasible unpaid preliminary journalist testing: **yes** (offline against frozen sanitized dossiers).
- Sample `qwen3:4b` draft on frozen post37 dossier: grounded sourceIds; body attributed to Senate questioning; **limitation** — one claim overstated “are being smuggled” vs Huang’s *belief* wording in the fixture. Not editorial-quality proof.

## Cost reconciliation & optimization

See `docs/briefing-lab-v3-cost-reconciliation.md`.
