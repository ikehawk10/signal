# Phase 4 — Founder validation commands

Agents must **not** initiate paid validation. Preserve Ollama + GPT-6.2 Sol configuration. Never commit API keys.

## Offline / CI (safe for agents)

```bash
pnpm install
pnpm db:migrate
pnpm typecheck
pnpm test
pnpm eval
pnpm pipeline:fixture
```

Or: `pnpm validate:founder:phase4` (script below — skips paid prompts when non-interactive).

## Database migrations

```bash
pnpm db:migrate
```

## Source health / research config (no paid calls)

```bash
pnpm llm:doctor
# Research providers: set env only when you intend to pay:
# SIGNAL_RESEARCH_PROVIDER=tavily|exa|fixture
# SIGNAL_SEARCH_ENABLED=true
# SIGNAL_SEARCH_SPENDING_LIMIT_USD=...
# SIGNAL_ALLOW_PAID_SEARCH=true   # explicit
```

## Smoke paths

```bash
# Local heuristic / fixture research path (Agent 2 wires)
pnpm pipeline:fixture

# Ollama (local, $0 API) — founder machine
SIGNAL_LLM_PROVIDER=ollama pnpm llm:doctor
SIGNAL_LLM_PROVIDER=ollama pnpm llm:smoke

# OpenAI commercial — founder only, spends inference budget
pnpm llm:doctor -- --openai
pnpm llm:smoke:openai
```

## Research-enabled editions

```bash
# Fixture research edition (mocked providers — safe for agents/CI)
SIGNAL_RESEARCH_ENABLED=true pnpm pipeline:fixture

# Controlled Tavily + OpenAI live edition ($1 search / $10 inference) — founder only:
# see founder-controlled-paid-research.md (do not run from agents)
```

## Controlled Phase 3.1 vs Phase 4 comparison

```bash
# Same events + same model; vary evidence packet richness
pnpm llm:compare:commercial
```

## Diagnostics

```bash
pnpm dev
# Open briefing → Developer panel · pipeline diagnostics
# Registry sync / source health / research cost stages live under DevPanel
# (not the reader EditionBanner)
```

## Evaluations

```bash
pnpm eval
# Live (founder):
# pnpm eval:ollama
# pnpm eval:openai
```

## Primary-source smoke

```bash
# Fixture connectors (CI)
pnpm test -- packages/domain/src/primary-sources.test.ts

# Live primary (founder) — fail-closed, no fixture substitute on error:
# SIGNAL_PRIMARY_LIVE=true SIGNAL_DATA_MODE=live SIGNAL_ALLOW_LIVE_RSS=true pnpm pipeline:live
```

Paid live research command: [founder-controlled-paid-research.md](./founder-controlled-paid-research.md).
