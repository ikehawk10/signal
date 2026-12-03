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

## Research-enabled editions (after Agent 2 lands)

```bash
# Fixture research edition (mocked providers)
# SIGNAL_RESEARCH_ENABLED=true pnpm pipeline:fixture

# Live research-enabled edition — founder authorized only
# SIGNAL_RESEARCH_ENABLED=true SIGNAL_ALLOW_PAID_SEARCH=true \
#   SIGNAL_LLM_PROVIDER=openai SIGNAL_ALLOW_LIVE_RSS=true pnpm pipeline
```

## Controlled Phase 3.1 vs Phase 4 comparison

```bash
# Same events + same model; vary evidence packet richness (Agent 2/5 harness)
pnpm llm:compare:commercial
# Future: pnpm llm:compare:phase4-evidence   # when Agent 2 ships
```

## Diagnostics

```bash
pnpm dev
# Open briefing → Developer panel · pipeline diagnostics
# Confirm Phase 4 funnel row (populated once siblings wire metrics)
```

## Evaluations

```bash
pnpm eval
# Live (founder):
# pnpm eval:ollama
# pnpm eval:openai
```

## Primary-source smoke (Agent 4)

Documented when primary connectors land — until then use fixture packets only.
