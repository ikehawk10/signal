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
| D13 | 2026-12-02 | **AI reasoning depth:** narrative truncation hygiene (no ellipsis leakage); story-specific why/implications; semantic quoteSpan⊆snippet grounding (URL ≠ truth); validate-then-cache + one repair retained; live Ollama founder-only / unverified in agents | Phase 3 Agent 2 |

---

## D13 — AI reasoning quality (Phase 3 Agent 2)

| | |
| --- | --- |
| **Context** | Briefings looked shallow: generic why/implications, RSS truncation (`…`) leaking into summaries, citations treated as true because URLs were allowlisted. Ollama structured output / Zod / repair / cache integrity already landed in #8. |
| **Decision** | (1) Clean reader-facing prose at sentence/word boundaries without ellipsis artifacts. (2) Prompt + heuristic copy must name story-specific stakes/watchpoints. (3) Drop `quoteSpan` values not found in provided title/snippet before evidence integrity — URL allowlist ≠ semantic truth. (4) Keep no silent heuristic fallback; cache only Zod-validated content. (5) Never claim founder MacBook Ollama results from agent VMs. |
| **Ownership** | `packages/llm/**` (Agent 2). Domain `evidence.ts` / schemas remain Agent 5 — LLM path calls existing validators and adds semantic quote checks locally. |
| **Status** | Accepted for Phase 3 PR |
| **Live verification** | **Unverified** on founder Ollama — agent environments cannot reach localhost:11434 |

---

*Collaborative proposal. Please annotate disagreements directly in PR review.*
