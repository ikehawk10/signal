# Phase 3 — Multi-agent orchestration retrospective

**Status:** Partial — timing/cost telemetry incomplete; no invented numbers.

## Agents & work

| Agent | Scope | Artifact | Parallel? |
| --- | --- | --- | --- |
| 5 | Contracts, trust, evals, UX, reviews | PR #12 | Lead / sequential start |
| 2 | AI reasoning / llm | PR #9 | Parallel after contracts |
| 3 | Horizon | PR #11 | Parallel after contracts |
| 4 | Personalization / narratives | PR #10 | Parallel after contracts |
| 1 | News / editorial / Reuters | In progress | Parallel after contracts |

## What worked

- **Contracts-first** unblocked 2–4 without schema free-for-all.
- Clear file ownership reduced accidental eval/banner edits.
- Separating fixture evals from live Ollama prevented fabricated metrics.
- Focused PRs are reviewable (~1k LOC each).

## Overhead & defects

| Issue | Impact |
| --- | --- |
| ADR number collisions (multiple agents claimed D13) | Integration rename required |
| Shared `pipeline.ts` / `schemas.ts` touch points (3 & 4) | Merge conflict likely |
| Agent 1 lag on Reuters URL | Live diversity still degraded |
| No shared wall-clock instrumentation | Elapsed time **not recorded** — Deferred |
| Model/tooling $ | Not metered this phase — **not invented** |

## Parallel vs sequential

| Task type | Recommendation |
| --- | --- |
| Shared Zod/DB migrations | **Central** (Agent 5) |
| LLM prompts/provider | Parallel OK (Agent 2) |
| Horizon UX + selection | Parallel OK if additive |
| Personalization modules | Parallel OK if additive |
| Final integration / conflict resolve | **Central** |
| Live Ollama calibration | **Founder sequential** |

## vs prior single-agent phases

Phase 1–2.1 were effectively single-lead implementations with optional subagents for screenshots/review. Phase 3’s parallel specialists increased throughput on isolated modules but **shifted cost into integration and ADR hygiene**. Evidence does not yet show net calendar savings (times not logged).

## Follow-ups

1. Renumber sibling ADRs; land #12 → #9 → #11 → #10 → Agent 1.
2. Add lightweight PR metadata (start/finish timestamps) if measuring orchestration again.
3. Wire `durable*Id` helpers into worker persist paths (Partial today).
