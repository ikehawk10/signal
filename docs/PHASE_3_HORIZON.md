# Phase 3 — Horizon forecasting distinctness (ADR)

**Status:** Accepted for Agent 3 implementation (2026-12-02, America/Chicago)  
**Branch:** `cursor/phase-3-agent3-horizon`  
**Related contracts:** `docs/PHASE_3_CONTRACTS.md` / store `internal/phase-3/contracts.md`

## Context

Horizon previously selected the top clusters by `globalImportance` and rendered them like a second Briefing with collapsed layer details. That made Briefing and Horizon feel overlapping. Phase 3 requires a distinct longer-view product: emerging trends, structural changes, expert forecasts, competing scenarios, and monitoring signals — with facts, attributed forecasts, and Signal analysis kept visibly apart.

## Decision

1. **Selection (`selectHorizon` in `@signal/domain`)**  
   Score structural / forecast / continuity fit; penalize breaking urgency; cap Briefing overlap (default ≤1 shared story). Do **not** reuse Briefing’s importance top-N.

2. **Analysis usage**  
   Request `horizonNotes` only for Horizon-targeted clusters. Persist projected additive layers (`emergingTrends`, `structuralChanges`, `competingScenarios`, `monitoringSignals`) and forecast `attribution` (`expert` | `signal_analysis` | `unattributed`). Projection fills gaps from existing notes without inventing expert quotes.

3. **Forecast register revisit**  
   On rebuild, detach cluster FKs but do not blindly expire. After analysis, `revisitForecastRegister` matches open forecasts to new evidence (confirm / falsify / revisit) using conservative overlap — never fabricate outcomes. Live Ollama quality remains **founder-side / unverified** for agents.

4. **UX (`/horizon`)**  
   Editorial sections for trends/structure, competing scenarios, expert vs Signal forecasts, monitoring signals, and a status-split forecast register. Epistemic legend on-page. Diagnostics stay in DevPanel (Agent 5 banner policy respected).

## Consequences

- Horizon composition can diverge from Briefing even on the same corpus.  
- Additive Zod fields are backward-compatible (defaults). Agent 2 may later emit the new fields natively.  
- Agents must **not** claim founder MacBook Ollama access or fabricate live pass rates.

## Alternatives considered

| Option | Why rejected |
| --- | --- |
| Keep importance top-N + richer copy only | Still recycles Briefing leads |
| Hard-exclude all Briefing IDs | Too harsh on tiny corpora; allow one overlap |
| Require LLM schema rewrite first | Blocks Agent 3; projection keeps UI honest meanwhile |
