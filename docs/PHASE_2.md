# Phase 2 — The Intelligence Engine

## Status labels

| Area | Status |
| --- | --- |
| Fixture briefing end-to-end | **verified** |
| Live RSS acquisition path | **partial** (implemented; depends on network/feed availability; not co-mixed with fixtures) |
| Live LLM analysis | **not live-validated** (no `OPENAI_API_KEY` in this environment) |
| Heuristic single-pass analysis + checklist | **verified** |
| Consumer DEGRADED labeling on edition chrome | **verified** |
| Versioned editions with item snapshots | **verified** (analysis_json retained; cluster_ids detach on rebuild) |
| Story exploration chat | **verified** (heuristic grounding without key) |
| Postgres Docker Compose | **partial** (compose shipped; runtime still PGlite unless driver wired) |
| Push notifications | **deferred** (in-app + push abstraction only) |
| Multi-call stage machine | **deferred** — checklist is retrospective over a single pass |
| Vector / embedding clustering | **deferred** (no measured need) |
| Public deploy | **blocked** (by design) |

## What works

- Configurable source registry across topics with concurrent bounded ingest, retries/backoff, health, normalize, canonical URLs, coverage modes (`headline`/`excerpt`; full refused), provenance, SSRF guards, no paywall bypass
- Clustering with relation kinds (duplicate / corroboration / syndicate / related / new_development), stable keys, entity/time/topic signals
- Editorial ranking with multi-dimension significance + inspectable why-included; anti-filter-bubble floor retained
- **Single-pass** AI analysis with a retrospective 10-item checklist (not separately executed stage calls), Zod validation, evidence integrity, epistemic labels
- Versioned editions (`version`, `is_current`) archive prior editions **with item snapshots** (`analysis_json`); cluster graph rebuild detaches `cluster_id` rather than deleting historical items
- Horizon forecast register (prior forecasts expire/detach on rebuild); Following material-change + push abstraction; Discovery worldview angles
- Grounded story chat with persisted context; voice-ready message schema (no realtime voice)
- Provider-agnostic LLM layer (OpenAI live path, Anthropic reserved, heuristic fallback), cost ledger, spending limit, cache
- Pipeline metrics in developer panel **and** DEGRADED/fixture labeling on consumer edition banners
- Docker Compose Postgres optional; PGlite still zero-config default

## Live vs fixture

| Path | How to run | This environment |
| --- | --- | --- |
| Fixture + heuristic | `pnpm pipeline:fixture` | **verified** |
| Live RSS + heuristic | `SIGNAL_ALLOW_LIVE_RSS=true pnpm pipeline` | **not live-validated** here (may work when feeds reachable) |
| Live RSS + OpenAI | set `OPENAI_API_KEY` then pipeline | **blocked** — key missing; do not fabricate success |

## Cost estimates (LLM only, gpt-4o-mini list-price bands)

Assumptions: ~8 staged stories/user/day, ~2k in / 1k out tokens/story, 30 days. Heuristic-only ≈ **$0**.

| DAU | Monthly low | Monthly high |
| --- | ---: | ---: |
| 1 | ~$0.13 | ~$0.39 |
| 100 | ~$13 | ~$39 |
| 1000 | ~$130 | ~$389 |

Hosting (if later deployed) separate; not incurred here. Soft limit: `SIGNAL_LLM_SPENDING_LIMIT_USD` (default $5).

## Eval summary

See [EVAL_RESULTS.md](EVAL_RESULTS.md). CI gate: golden + hard fixture suites at 100% under heuristic. Live-model suite skipped without key.

## Security

See [THREAT_MODEL.md](THREAT_MODEL.md). Highlights: SSRF allowlist, injection scrub, citation grounding, pipeline token gate, secrets server-side, no paywall bypass.

## Needs Isaac

1. Provide `OPENAI_API_KEY` (or approve Anthropic adapter) for live-validation of staged analysis + chat
2. Confirm spending limit / model choice
3. Confirm which registry feeds to enable by default
4. Approval before any public deploy or paid spend beyond local keys
5. Optional: enable Docker Postgres cutover testing

## Delegation (honest)

| Stream | Who |
| --- | --- |
| Contracts, domain, db, news, llm, worker, web, evals, docs | Lead engineer agent (this run) |
| E2E screenshots | computerUse subagent (planned after green tests) |
| Independent security/architecture self-review | Lead at end + documented in THREAT_MODEL / PHASE_2 |

No parallel code-writing subagents were used for package implementation (integration risk); contracts were established first in the project store.
