# Phase 1 — Implementation report

## What works

- End-to-end local app: migrate → seed → pipeline → read edition in UI
- Four experiences: Briefing, Horizon, Following, Discovery
- Media intelligence badges: documented source lean (or `unknown`), framing tone, multi-source variance, facts vs interpretation
- Personalization settings: categories/weights, briefing length/depth, followed narratives, in-app notification prefs
- Pipeline: fixture ingest + optional live RSS → normalize/dedupe → cluster → analyze (LLM or heuristic) → persist edition
- Zod-validated analysis; citation grounding; prompt-injection scrubbing
- Automated Vitest suite + `pnpm eval` golden harness
- Embedded Postgres-compatible DB via PGlite (zero local Postgres required)

## Incomplete / deferred

- Real Postgres production wiring (`DATABASE_URL` reserved; schema compatible)
- Auth beyond single seeded local user
- External push notifications (pref flag only)
- Live LLM quality without an API key (heuristic fallback is labeled)
- Human-scored faithfulness calibration on a large golden set (heuristics + structural gates only)
- GDELT / paid aggregator adapters (interfaces ready via feed `kind`)
- Conversational exploration, audio/voice (explicitly out)
- Public deploy (blocked): pipeline API must stay token-gated / not exposed

## Review follow-ups (addressed)

- LLM prompt wrapping now allowlists legitimate source URLs for citation grounding
- Insufficient-evidence publisher leans (e.g. Al Jazeera) stay `unknown`
- `POST /api/pipeline` refuses production without `SIGNAL_PIPELINE_TOKEN`
- Following rebuilds no longer invent “material update” from a synthetic baseline
- Preferences `depth` influences analyze verbosity

## Agent delegation notes

Phase 1 was implemented as an integrated modular monolith in one PR by the lead Phase 1 agent: domain → db → news/llm → worker → web → evals → docs/screenshots. Architecture proposal docs from PR #1 were retained and updated in-tree.

## Estimated operating costs (solo)

| Mode | Monthly band |
| --- | --- |
| Fixture + heuristic only | **~$0** infra beyond your machine |
| Live RSS + heuristic | **~$0** news APIs; hosting if deployed later **~$5–$20** |
| Live RSS + OpenAI mini summaries | **~$2–$20** LLM depending on volume |
| Comfortable paid news API (not required) | **+$25–$200** |

No paid services are required to run or demo Phase 1.

## Security & reliability

- Untrusted source wrapping + injection filters
- Citation URL allowlisting / fabricated citation rejection
- Partial ingest warnings surface in the edition banner
- Fixture content always labeled in UI
- CI: install, migrate, seed, fixture pipeline, test, eval, typecheck

## Needs Isaac input

1. Confirm default interest weights / briefing length for daily use
2. Whether to enable live RSS by default in local setup or keep fixture-first
3. Preferred LLM vendor/model once a key is available (OpenAI adapter is present)
4. Which followed narratives to seed beyond the border-conflict example
5. Approval before any public deploy or paid provider spend

## Screenshots

See [docs/screenshots/](screenshots/) and project media at `/cursor/stores/self/media/phase-1/`.
