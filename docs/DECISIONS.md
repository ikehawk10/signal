# Decisions — Signal

> Working decision log for the proposal stage. This is **not** a fait accompli. Items marked **NEEDS SIGN-OFF** block confident implementation. Items marked **DEFERRED** should not be debated to death before MVP learning.

Format inspired by lightweight ADRs without the ceremony.

---

## How to use this doc

1. Challenge **ASSUMPTIONS**.
2. Accept, amend, or reject **RECOMMENDATIONS**.
3. Record the outcome under each item (`Status`, `Decision`, `Date`, `Notes`).
4. Prefer reversing a decision with new evidence over premature permanence.

---

## Top decisions needing Isaac’s sign-off

### D1 — MVP audience & auth scope

**NEEDS SIGN-OFF**

| | |
| --- | --- |
| **Context** | Architecture differs for solo daily-driver vs demo-ready multi-user. |
| **Options** | (A) Single-user first, invite-only later · (B) Multi-user from Phase 1 · (C) Public read-only demo + private briefings |
| **Recommendation** | **(A)** Solo-first with auth stub that can expand. Fastest path to real daily use and honest quality learning. |
| **Tradeoff** | Weaker immediate portfolio “SaaS” story vs stronger authenticity and lower security surface. |
| **Status** | Proposed |
| **Decision** | _TBD_ |

### D2 — Primary news ingest strategy

**NEEDS SIGN-OFF**

| | |
| --- | --- |
| **Context** | Data quality, cost, and legal posture hinge on ingest. |
| **Options** | (A) Curated RSS-first + optional GDELT · (B) Paid aggregator-first (mediastack/NewsData) · (C) NewsAPI.org Business immediately · (D) Hybrid A+B |
| **Recommendation** | **(A)** then **(D)** if coverage gaps hurt. Avoid NewsAPI’s **~$449/mo** production floor until justified. |
| **Tradeoff** | RSS needs curation labor and uneven snippets; paid APIs cost money and still don’t grant full-text rights. |
| **Assumption challenged** | “We need a premium news API to build anything useful.” Often false for personal MVP. |
| **Status** | Proposed |
| **Decision** | _TBD_ |

### D3 — Epistemic labeling granularity in v1

**NEEDS SIGN-OFF**

| | |
| --- | --- |
| **Context** | Claim-level labels are the product differentiator but hard to get right. |
| **Options** | (A) Section-level labels only · (B) Claim-level labels with citations · (C) Defer labels entirely until summaries stabilize |
| **Recommendation** | **(B)** with structured output, but allow soft failure → section-level fallback. Aligns with confirmed vision; evals target claim support. |
| **Tradeoff** | Higher prompt/eval complexity vs weaker product differentiation if deferred. |
| **Status** | Proposed |
| **Decision** | _TBD_ |

---

## Additional open decisions

### D4 — LLM vendor for MVP summarization

| | |
| --- | --- |
| **Options** | OpenAI · Anthropic · interchangeable via adapter (choose default) |
| **Recommendation** | Adapter interface + one default cheap/mid model pair (e.g. Haiku-class for extract/label, stronger model for final prose only if needed). Pin model IDs. |
| **Status** | Proposed default: **adapter + Anthropic or OpenAI based on existing keys/budget** |
| **Decision** | _TBD_ |

### D5 — Hosting topology

| | |
| --- | --- |
| **Options** | Vercel + Railway/Fly · all-in on Fly/Railway · single VPS |
| **Recommendation** | Web on Vercel **or** single platform for web+worker to reduce moving parts. Prefer **one platform** if Isaac wants minimal ops. |
| **Status** | Proposed |
| **Decision** | _TBD_ |

### D6 — Feedback signals in MVP

| | |
| --- | --- |
| **Options** | Include more/less/important in Phase 3 · Delay to Phase 5 |
| **Recommendation** | Minimal thumbs in Phase 3 if cheap; ranking impact can wait for Phase 5. |
| **Status** | Proposed |
| **Decision** | _TBD_ |

### D7 — Commercialization posture

| | |
| --- | --- |
| **Context** | Licensing risk changes if this becomes a paid product. |
| **Recommendation** | Build as personal/portfolio first; before charging users, review publisher ToS + aggregator licenses with a human lawyer. |
| **Status** | Proposed |
| **Decision** | _TBD_ |

---

## Deferred architectural decisions (do not block MVP)

| ID | Decision | Why defer | Revisit when |
| --- | --- | --- | --- |
| X1 | Microservices split | Adds ops without benefit at solo scale | Deploy coupling or scaling pain is measured |
| X2 | Dedicated vector DB | Postgres + keywords may suffice | Interest matching fails qualitative bar |
| X3 | Realtime streaming ingest | Conflicts with calm daily ritual; cost | Explicit breaking-news mode requested |
| X4 | Multi-region / HA | Premature | Paying users or uptime SLAs exist |
| X5 | Custom trained ranker | Needs labeled data we don’t have | Months of feedback accumulated |
| X6 | Conversational agent architecture | Different eval + safety surface | Briefings trusted daily |
| X7 | Audio pipeline (TTS vendor, caching) | Pure enhancement | Text briefing stable |
| X8 | Mobile native clients | Web first | Daily web habit proven |
| X9 | Complex event-sourcing / CQRS | Unnecessary complexity | Audit/debug needs outgrow row history |
| X10 | Which paid premium publisher APIs | Contract-heavy | Budget + coverage gaps post-RSS |

---

## Assumption challenges (explicit)

| Assumption | Challenge | Prefer instead |
| --- | --- | --- |
| More sources ⇒ better informedness | Noise and contradiction can overwhelm | Curated diversity + clustering |
| Chat interface is required for “AI product” | Chat increases hallucination surface | Briefing-first; chat later with grounding |
| Engagement metrics validate success | They optimize anxiety | Informedness + trust + time-saved metrics |
| We should design for millions of users now | Speculative load → bad abstractions | Design for 1–50 users cleanly |
| Full-text scrapes are “necessary for quality” | Legal and ethical hazard | Better sources + honest uncertainty |

---

## Provisional recommendations summary

| Area | Provisional call |
| --- | --- |
| MVP | Personalized daily cited briefing with clustering + epistemic labels |
| Stack | TS / React / Next.js / Node worker / Postgres / Drizzle |
| Ingest | RSS-first, GDELT optional, paid API only if needed |
| Queue | DB-backed jobs first |
| Evals | Structural CI + golden faithfulness/citation suite |
| Defer | Chat, audio, microservices, vector DB, multi-region |

---

## Decision record (filled as sign-offs happen)

| ID | Date | Decision | Decided by |
| --- | --- | --- | --- |
| D1 | 2026-12-02 | **(A) Single-user first** — Phase 1 product brief supersedes open debate | Isaac (Phase 1 brief) |
| D2 | 2026-12-02 | **(A) RSS / permitted feeds first** (+ labeled fixtures); avoid NewsAPI floor | Isaac (Phase 1 brief) |
| D3 | 2026-12-02 | **Bias/framing indicators required**; claim-level labels with unknown/evidence; lean ≠ reliability | Isaac (Phase 1 brief) |
| D4 | 2026-12-02 | Adapter + OpenAI optional default; heuristic fallback when no key | Phase 1 implementation |
| D5 | 2026-12-02 | Local PGlite for zero-config; Postgres schema retained for cutover | Phase 1 implementation |
| D6 | 2026-12-02 | **No vector DB** for clustering — title/entity/time/topic heuristics suffice at corpus scale | Phase 2 lead |
| D7 | 2026-12-02 | **Versioned editions** (`version` + `is_current`) instead of destructive same-day overwrite | Phase 2 lead |
| D8 | 2026-12-02 | **Single-pass analysis** with retrospective checklist (not multi-call stages); `analysisPass` persisted | Phase 2 lead (clarified after external review) |
| D11 | 2026-12-02 | Edition archive keeps **item snapshots**; rebuild detaches `cluster_id` instead of deleting history rows | Phase 2 lead (review must-fix) |
| D12 | 2026-12-02 | Fixture vs live ingest never silently mixed in one pipeline run | Phase 2 lead (review should-fix) |
| D9 | 2026-12-02 | **Coverage modes** headline/excerpt only from RSS; refuse full/paywall bypass | Phase 2 lead |
| D10 | 2026-12-02 | Story chat grounded + voice-ready schema; **no realtime voice** | Phase 2 lead |
| D13 | 2026-12-02 | **Consumer vs DevPanel split** — raw RSS/HTTP/provider diagnostics never in edition banner; calm paraphrases only | Phase 3 Agent 5 |
| D14 | 2026-12-02 | **Citation ≠ correctness** — `EvidenceIntegrity.trustNotes` required; grounding proves allowlisted provenance only | Phase 3 Agent 5 |
| D15 | 2026-12-02 | **Empty RSS = health failure** — never fabricate articles to fill broken feeds (Reuters disabled, not silently swapped) | Phase 3 Agent 5 (+ Agent 1) |
| D16 | 2026-12-02 | **Eval layers separated** — fixture/heuristic CI gate; live Ollama founder-only; agents must not claim MacBook Ollama | Phase 3 Agent 5 |
| D17 | 2026-12-02 | **AI reasoning depth (Agent 2):** truncation hygiene; story-specific why/implications; semantic quoteSpan⊆snippet + narrative overlap checks; adaptive single-pass depth; founder Ollama budget baselines; compare harness; live Ollama unverified in agents | Phase 3 Agent 2 |
| D18 | 2026-12-02 | **Horizon ≠ Briefing** — eligibility-gated trends (not recycled headlines); durable `horizon_trends`; attributed forecasts + lifecycle; 3–5 entry UX. See `docs/PHASE_3_HORIZON.md` | Phase 3 Agent 3 |
| D19 | 2026-12-02 | **Durable personalization** — explicit vs inferred prefs, feedback→inspectable updates, durable narrative IDs, material-change taxonomy, bounded chat tied to narrative/stable keys, in-app notification dedupe, local-by-default privacy. See [adr/P3-04-personalization-narrative-memory.md](adr/P3-04-personalization-narrative-memory.md) + [PRIVACY_PERSONALIZATION.md](PRIVACY_PERSONALIZATION.md) | Phase 3 Agent 4 (renumbered from claimed D13) |
| D20 | 2026-12-02 | **Commercial intelligence (Phase 3.1):** GPT-6.2 Sol via OpenAI Responses API + strict structured outputs + configurable reasoning effort (default medium); Ollama retained; $10 experiment budget with pre-dispatch reservation; no silent heuristic/paid fallback; agents never initiate paid calls. See [PHASE_3_1.md](PHASE_3_1.md) | Phase 3.1 |
| D21 | 2026-12-03 | **Phase 4 shared contracts:** discovery/research/evidence/clustering/verification/cost/diagnostics in `packages/domain/src/phase4/**`; Agents 1–4 implement against them. See [phase-4/shared-contracts.md](phase-4/shared-contracts.md) · [adr/P4-01](adr/P4-01-research-pipeline-contracts.md) | Phase 4 Agent 5 |
| D22 | 2026-12-03 | **Staged cost accounting:** inference $10 preserved; search/research separate opt-in budgets (default off); append-only `cost_stage_ledger`; no usage history deletion; fix gpt-4o-mini cost label. See [adr/P4-02](adr/P4-02-staged-cost-accounting.md) | Phase 4 Agent 5 |
| D23 | 2026-12-03 | **Claim verification classes:** directly_supported / attributed / disputed / interpretation / forecast / unsupported; automated verify ≠ truth; material unsupported → remove/rewrite/flag. See [adr/P4-03](adr/P4-03-claim-verification-levels.md) | Phase 4 Agent 5 |

### D13 — Consumer diagnostics boundary

| | |
| --- | --- |
| **Context** | Pipeline warnings included raw `RSS fetch failed 404…` strings in the edition banner. |
| **Decision** | `partitionWarnings` routes technical diagnostics to DevPanel; banner keeps DEGRADED/fixture/source-unavailable paraphrases. |
| **Status** | Accepted (Phase 3) |

### D14 — Citation provenance vs truth

| | |
| --- | --- |
| **Context** | Users may treat a blue link as proof the claim is true. |
| **Decision** | Explicit trust note on every evidence integrity block: citation URL ≠ correctness. |
| **Status** | Accepted (Phase 3) |

### D15 — Broken feed handling

| | |
| --- | --- |
| **Context** | Reuters agency feed 404s; `fetchRssFeed` returns empty without throwing. |
| **Decision** | Disable `reuters-world` with explicit reason; keep name (no silent publisher swap). Empty RSS ⇒ health fail; no fabricated fill. |
| **Status** | Accepted (Phase 3) |

### D16 — Live Ollama claims

| | |
| --- | --- |
| **Context** | Remote agents cannot reach founder localhost:11434. |
| **Decision** | Never fabricate live Ollama metrics or pass rates; document unverified; founder runs `pnpm eval:ollama`. |
| **Status** | Accepted (Phase 3) |

### D17 — AI reasoning quality (Phase 3 Agent 2)

| | |
| --- | --- |
| **Context** | Local Qwen3 4B runs, but analysis was shallow/generic; RSS truncation leaked into prose; URL allowlisting was mistaken for semantic proof. #8 already landed schema format, Zod, one repair, validate-then-cache. Agent 5 owns D13–D16 (UX/trust/evals). |
| **Decision** | (1) Truncation hygiene without ellipsis artifacts. (2) Story-specific stakes/watchpoints; explicit uncertainty/insufficient-evidence abstention. (3) Semantic quoteSpan⊆snippet + light narrative↔source overlap checks in the LLM path (URL ≠ truth). (4) Adaptive depth (`short`/`standard`/`deep`) still **one** model call (+ optional repair) — deterministic evidence pack, not five stage calls. (5) Default Ollama budgets aligned to one observed founder success (`NUM_PREDICT=2048`, `NUM_CTX=8192`, `TIMEOUT_MS=600000`) — not a fabricated benchmark. (6) Reject truncated (`done_reason=length`) outputs as publishable analysis. (7) `pnpm llm:compare` harness for heuristic vs optional live providers. (8) Never claim founder MacBook Ollama metrics from agent VMs. |
| **Ownership** | `packages/llm/**` (Agent 2). Domain schemas/evidence/trust remain Agent 5 — call, don’t fork. |
| **Status** | Accepted for Phase 3 (merged to main via #9) |
| **Live verification** | **Unverified** on founder Ollama — agent environments cannot reach localhost:11434 |

### D18 — Horizon distinctness (Phase 3 Agent 3)

| | |
| --- | --- |
| **Context** | Horizon risked recycling Briefing headlines. |
| **Decision** | Eligibility-gated trends; durable horizon trends; attributed forecasts + lifecycle; distinct UX. |
| **Status** | Accepted (Phase 3) |

### D19 — Durable personalization (Phase 3 Agent 4)

| | |
| --- | --- |
| **Context** | Preferences and narratives must survive rebuilds without filter bubbles or opaque ranking. |
| **Decision** | Explicit vs inferred prefs; feedback→inspectable updates; durable narrative IDs; material-change taxonomy; bounded chat memory; in-app notification dedupe; local-by-default privacy (ADR P3-04). |
| **Status** | Accepted (Phase 3) — integrated as D19 (Agent 4 originally claimed D13) |

### D20 — Commercial intelligence engine (Phase 3.1)

| | |
| --- | --- |
| **Context** | Local Qwen3 4B is useful but limited; need a controlled commercial-model quality experiment without widening product scope. |
| **Decision** | (1) Primary commercial path = OpenAI Responses API + `gpt-6.2-sol` + strict JSON Schema structured outputs. (2) Reasoning effort configurable, default `medium`. (3) Ollama remains first-class local alternative. (4) Paid calls require explicit `SIGNAL_LLM_PROVIDER=openai` + API key — key alone never selects paid. (5) Never silently fall back to heuristics or another paid model. (6) Enforce cumulative $10 experiment budget with pre-dispatch reservation and persistent usage accounting; production CLIs must not reset the ledger; corrupt ledger fails closed. (7) Agents/CI must not initiate paid requests; founder runs live smoke/compare/edition locally. |
| **Status** | Accepted for Phase 3.1 implementation |
| **Live verification** | **Unverified** — requires founder `OPENAI_API_KEY` |

---

*Collaborative proposal. Please annotate disagreements directly in PR review.*
