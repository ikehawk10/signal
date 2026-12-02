# Roadmap — Signal

> Proposal for review. Phases are sequenced by **learning risk**, not by enterprise workstream theater. Each phase has **measurable acceptance criteria**. No calendar estimates — scope is defined by outcomes.

---

## Guiding rule

Do not start Phase N+1 until Phase N acceptance criteria are met **or** consciously waived in [DECISIONS.md](DECISIONS.md).

**Update (2026-12-02):** Phase 1 implementation PR delivers a runnable integrated app covering skeleton + ingest/cluster + summarization/labels + eval harness + personalization/history + framing indicators in one pass (compressing proposal Phases 1–6 learning goals into a demoable local product). Remaining Phase 3 “5 weekdays of daily use” and large human-scored golden sets still need Isaac.

---

## Phase 0 — Align on the proposal (this PR)

### Deliverables

- Product vision, architecture, evaluation strategy, decisions, roadmap docs
- Draft PR for product-owner review

### Acceptance criteria

- [ ] Isaac has reviewed docs and recorded sign-off / requested changes on the top open decisions
- [ ] MVP in/out list is agreed (or explicitly amended)
- [ ] Initial ingest approach chosen (RSS-first vs paid-first)
- [ ] Budget ceiling for news + LLM for next phase acknowledged

---

## Phase 1 — Skeleton & provenance spine

**Goal:** Runnable app shell + schema + empty pipeline that can store an article and show a stub briefing page.

### Scope

- Monorepo scaffold (`web`, `worker`, `db`, `domain`)
- Postgres schema migrations for users, feeds, articles, clusters, briefings
- Auth for single user
- Manual “seed article” path (fixture JSON → DB)
- Read-only Today page rendering seeded briefing items with citations UI

### Out of scope

- Live ingest, LLM calls, clustering intelligence

### Acceptance criteria

- [ ] `pnpm typecheck` and unit tests pass in CI
- [ ] Migrated DB rises from empty → seed → visible briefing in UI
- [ ] Citation links render and open source URLs
- [ ] Secrets not exposed to client bundle (smoke check)
- [ ] README documents local run steps

---

## Phase 2 — Ingest & clustering (no LLM yet)

**Goal:** Reliable multi-source intake and dedup/clustering that a human could brief from.

### Scope

- RSS adapter for curated allowlist (10–30 feeds)
- Optional GDELT discovery adapter behind feature flag
- Normalize + URL/content-hash dedup
- Title-similarity clustering + representative article selection
- Admin/debug view: raw articles, cluster membership

### Acceptance criteria

- [ ] Scheduled ingest runs successfully ≥3 consecutive days in a non-prod environment
- [ ] Duplicate URLs do not create duplicate `raw_articles`
- [ ] On a labeled sample of 50 article pairs, clustering precision for “same event” is qualitatively acceptable to Isaac (document the sample)
- [ ] Pipeline is idempotent (re-run does not duplicate clusters chaotically)
- [ ] License notes field filled for each enabled feed

---

## Phase 3 — Summarization MVP & epistemic labels

**Goal:** Generate a daily briefing that is useful and citable.

### Scope

- Interest profile CRUD (topics/entities/depth)
- Candidate filtering by interests
- LLM structured output → summary, why-it-matters, affect-me, framing, labels, citations
- Briefing generation job (scheduled + on-demand)
- Failure/partial coverage warnings in UI

### Acceptance criteria

- [ ] For a fixed fixture corpus, generation produces schema-valid output 100% of runs (n≥10)
- [ ] Layer A structural evals pass in CI
- [ ] Golden set (≥30 cases) mean faithfulness ≥1.7 under human or calibrated judge (see Evaluation Strategy)
- [ ] ≥90% of `fact` claims on golden set have supporting citations
- [ ] Isaac uses the briefing as primary morning news source for **5 consecutive weekdays** and records thumbs-up/down per day

---

## Phase 4 — Evaluation harness & regression discipline

**Goal:** Make quality improvements safe.

### Scope

- `packages/evals` with golden cases, scorers, CLI
- LLM-as-judge path calibrated against human scores
- Nightly sample of production items
- “Report incorrect” → creates eval case draft

### Acceptance criteria

- [ ] `pnpm eval` runs locally and in CI (Layer A always; Layer B on main/nightly)
- [ ] At least one historical failure reproduced as a fixture that fails without the fix and passes with it
- [ ] Calibration: judge agreement with human on faithfulness within agreed tolerance (document it)
- [ ] Cost of nightly eval run stays under agreed budget cap

---

## Phase 5 — Personalization v1 & history

**Goal:** Briefings feel like *yours* without engagement hacks.

### Scope

- Feedback signals (more / less / important)
- Simple re-ranking using explicit weights + feedback (no ML platform)
- Briefing history browser
- Depth short/standard behaviors validated

### Acceptance criteria

- [ ] Changing interests visibly changes next briefing composition (demonstrable A/B on fixture day)
- [ ] Feedback persists and affects subsequent ranking in a documented, inspectable way
- [ ] History shows past briefings without regeneration side effects
- [ ] No infinite-scroll feed introduced

---

## Phase 6 — Cross-source comparison hardening

**Goal:** Framing awareness becomes consistently useful.

### Scope

- Stronger multi-source prompts / templates
- UI treatment for agreement vs conflict
- Eval cases focused on conflicting sources

### Acceptance criteria

- [ ] Clusters with ≥2 independent publishers produce a framing note ≥90% of the time
- [ ] Conflicting-source golden cases score ≥1.5 mean on epistemic labeling
- [ ] Single-source clusters do not invent fake disagreement

---

## Phase 7+ — Deferred capability track (not scheduled)

Only after daily usefulness is proven:

| Capability | Prerequisite |
| --- | --- |
| Conversational exploration | Citation-grounded RAG over briefing+sources; separate eval suite |
| Audio / voice | Stable text briefings; script formatting; cost model |
| Multi-user / demo accounts | Auth hardening; isolation tests; ToS/privacy draft |
| Paid premium publishers | Budget + contracts |
| pgvector semantic retrieval | Keyword relevance proven insufficient |
| Mobile-native app | Web PWA usefulness first |

---

## Portfolio narrative (intentional)

Each phase should leave the repo in a **demoable** state:

1. Docs & decisions (now)
2. Provenance UI with fixtures
3. Live clustering
4. Cited AI briefing
5. Eval story (rare in portfolio apps — lean into it)

---

## Risk register (implementation)

| Risk | Mitigation |
| --- | --- |
| News licensing blocks republication | Snippets + links; adapter allowlists; legal review before commercialization |
| LLM cost creep | Caps per job; cheap model for labels; cache summaries by cluster fingerprint |
| Clustering garbage | Human-reviewed samples; conservative merge threshold |
| Over-building chat | Keep chat behind Phase 7 gate |
| Scope inflation | Out-of-MVP list enforced in PR reviews |

---

*Proposal — phase gates are meant to be debated, especially Phase 3’s “5 weekdays” bar.*
