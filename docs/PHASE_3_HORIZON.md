# Phase 3 — Horizon forecasting intelligence (ADR / D18)

**Status:** Accepted for Agent 3 (2026-12-02, America/Chicago)  
**Branch:** `cursor/phase-3-agent3-horizon`  
**PR:** https://github.com/ikehawk10/signal/pull/11  
**Contracts:** store `internal/phase-3/contracts.md` (+ repo mirror when Agent 5 syncs)

## Context

Horizon must not republish Briefing stories with generic implications. It is Signal’s forward-looking surface: emerging developments, structural shifts, competing scenarios, and meaningful monitoring signals — with epistemic honesty.

## Decision

### 1. Eligibility (quality over quantity)

A cluster belongs on Horizon only with credible evidence of structural change, sustained tech development, economic shift, geopolitical realignment, scientific breakthrough, attributed expert forecast, consequential policy change, or a persistent multi-event pattern.

- Isolated breaking / trivial headlines are **excluded**.
- Prefer **3–5** strong entries; publish fewer when evidence is thin (`HORIZON_QUALITY_FLOOR`).

### 2. Trend-level identity

`stableTrendKey` + `horizon_trends` / `horizon_trend_events` persist theme identities across editions. Multiple clusters can associate to one trend. Optional `narrative_id` coordinates with Agent 4 Following narratives via `suggestNarrativeLink` (no invented IDs).

### 3. Forecast / scenario contracts

Distinguish facts, observed trends, **attributed expert forecasts**, Signal scenarios, disagreements, and unknowns.

- Expert forecasts require grounding (source overlap / publisher / URL) — **never invent experts**.
- Signal scenarios are labeled as analysis, not consensus.
- Support time horizon, assumptions, evidence for/against, qualitative confidence, monitoring indicators, invalidation conditions.
- **No arbitrary numeric probabilities.**

### 4. Lifecycle & history

Forecasts and trend events are **retained** across regenerations. Status may move open → revisited / confirmed / falsified / expired; rows are not deleted merely because a new edition runs. Timeline UI shows how understanding evolved.

### 5. Personal relevance

Blend structural score with **configured** preference weights (`personalRelevance`). Founder AI/employment interests are preference data, not hardcoded product logic.

### 6. Inference coordination

Agent 2 owns LLM prompts/schemas. Agent 3 projects/consumes `horizonNotes` / `horizonEntry` additively and may fill gaps without inventing experts. Agent 5 reviews cross-cutting schema/migrations.

## Verification

- Domain unit tests: eligibility, selection vs Briefing, attribution, entries
- Eval suite `horizon-intelligence` (`packages/evals/cases/horizon.json`)
- Live Ollama / founder MacBook quality: **unverified for agents — never claimed**

## Consequences

- Horizon composition diverges from Briefing by construction.
- Additive DB tables require migration on existing installs.
- Agent 4 may later deepen narrative↔trend linking; Agent 2 may emit richer forecast fields natively.
