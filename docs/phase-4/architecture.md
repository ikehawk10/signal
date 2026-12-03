# Phase 4 — Architecture overview

## Mission

Less noise. More understanding. Move beyond RSS + summaries via:

```text
GLOBAL DISCOVERY → NORMALIZE/DEDUP → CLUSTER → PRELIM RANK
  → RESEARCH ORCHESTRATOR → EVIDENCE PACKET → GPT-6.2 ANALYSIS
  → CLAIM VERIFY → FINAL SELECTION → Briefing | Horizon | Following | Discovery
```

Separate **inexpensive discovery** from **expensive research and reasoning**. Do not deep-analyze every discovered article.

## Runtime foundation (unchanged)

- Modular monolith: `apps/web`, `apps/worker`, `packages/{domain,db,news,llm,evals}`
- PGlite default + Postgres-shaped Drizzle schema
- Providers: Ollama (local) + GPT-6.2 Sol (commercial experiment)
- Edition versioning (`version` + `is_current`) preserved

## New Phase 4 surfaces

| Surface | Package | Notes |
| --- | --- | --- |
| Discovery adapters | `packages/news` + `domain/phase4/discovery` | Agent 1 |
| Research providers / jobs | `packages/llm` or `packages/news` research module + `domain/phase4/research` | Agent 2 |
| Evidence packets | DB `evidence_packets` + domain schema | Agent 2 writes |
| Clustering / prelim rank hooks | `domain/phase4/clustering-hooks` + existing clustering | Agent 3 |
| Claim verification workflow | `domain/phase4/claim-verification` | Agent 5 scaffold; Agent 4 semantic |
| Staged cost ledger | DB `cost_stage_ledger` + `domain/phase4/cost-accounting` | Agent 5 |
| Diagnostics funnel | `PipelineMetrics.phase4` + DevPanel | Agent 5 hooks; siblings fill |

## Deterministic vs AI

| Deterministic | AI / interpretive |
| --- | --- |
| Normalize, dedupe, SSRF gates, budget checks | Synthesis, framing, implications |
| Syndicate fingerprint merge | Cross-source judgment |
| Lexical claim checks | Targeted semantic verification |
| Cache keys, idempotent jobs | Research planning adaptations |

## Hard constraints

- No inventing RSS/sources; no paywall bypass
- No unpaid→paid silent fallback; no agent-initiated paid APIs
- Preserve editions, analyses, prefs, follows, chats, usage ledgers
- Additive migrations only; do not delete usage history
- Do not rename repo to Lucent
- No public deploy from agents
