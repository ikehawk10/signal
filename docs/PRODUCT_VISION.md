# Product Vision — Signal

> Phase 1 in progress / shipped locally. Labels below mark what is **CONFIRMED**, what is an **ASSUMPTION**, and what is a **RECOMMENDATION**.

**Phase 1 product brief supersedes proposal D1–D3:** single-user first; RSS/permitted feeds first; bias/framing indicators required. Four experiences ship in Phase 1: Briefing, Horizon, Following, Discovery.

---

## 1. Confirmed vision

**CONFIRMED** — Signal maximizes informedness while minimizing time, sensationalism, anxiety, and media manipulation. It is deliberately *not* engagement-optimized.

Signal should help a user answer four questions quickly:

1. **What is happening?**
2. **Why does it matter?**
3. **How does it affect me?** (given stated interests and context)
4. **Where is uncertainty / competing perspective?**

### Confirmed long-term capability themes

These are product-owner goals, not MVP commitments:

| Theme | Intent |
| --- | --- |
| Personalized daily briefings | A reliable “catch me up” ritual |
| Configurable interests & depth | User controls topic set and verbosity |
| Multi-source ingestion | Reduce single-outlet bias and blind spots |
| Clustering / deduplication | One story, many reports — not a flood |
| Factual summaries with citations | Claims tied to sources |
| Cross-source comparison / framing | Surface how outlets frame the same event |
| Facts vs interpretations vs speculation | Epistemic honesty in presentation |
| Personalized relevance | Rank and filter by user context |
| Conversational exploration | Ask follow-ups about a story or briefing |
| Audio / voice | Hands-free consumption later |
| Persistent prefs & history | Continuity across days |
| Automated AI quality evals | Guardrails against hallucinated “news” |

### Confirmed engineering posture

- Ship a **real daily-use product** that also works as a **portfolio** piece
- Prioritize simplicity, maintainability, reliability, testability, security, cost efficiency
- Avoid premature scaling; introduce architectural patterns when justified
- Preferred stack start: TypeScript, React, Next.js, Node.js, PostgreSQL (alternatives OK when justified)

---

## 2. Problem framing

### What broken looks like today

Mainstream news products optimize for attention: headline conflict, infinite scroll, opaque ranking, and weak provenance. Aggregators reduce time but often increase noise and emotional load. Chatbots can summarize, but without disciplined sourcing they invent confidence.

### What “success” feels like for Signal

A user opens Signal once (or a few times) per day, spends **minutes not hours**, leaves with a clearer model of the world relevant to them, and does **not** feel baited into outrage. Uncertainty is visible. Sources are checkable. The product earns trust by being boring about process and careful about claims.

---

## 3. Assumptions (challenge these)

| ID | Assumption | Why it might be wrong | Implication if wrong |
| --- | --- | --- | --- |
| A1 | A **single primary user** (product owner) is enough to validate daily usefulness before multi-user productization | Portfolio demos may need a guest/read-only path earlier | Add lightweight auth + demo seed sooner |
| A2 | **English-language** coverage is sufficient for MVP | Misses important non-EN framing | Plan i18n ingestion later; keep schema language-aware |
| A3 | Users will **configure interests explicitly** rather than needing behavioral personalization | Explicit config may feel like work | Start with explicit interests + light feedback (“more / less like this”) |
| A4 | **Snippet + link + AI synthesis** is legally and ethically enough without full-text republication | Some stories need paywalled depth | Prefer licensed APIs / publisher terms; never scrape recklessly; cite + link out |
| A5 | Daily batch briefings beat realtime alerts for anxiety reduction | Breaking news users may feel “behind” | Offer optional “major update” digests later, not push spam |
| A6 | Trust is won more by **citations + framing labels** than by flashy UI | Users may still judge by visual polish | Keep UI calm and clear; invest first in content integrity |

---

## 4. Recommended MVP — smallest genuinely useful product

**RECOMMENDATION** — Optimize for one daily habit: a trustworthy, personalized morning briefing with inspectable sources.

### MVP in scope

| Capability | What “done” means |
| --- | --- |
| Interest profile | User sets topics, entities, and depth (short / standard) |
| Multi-source ingest | Curated RSS set + one commercial/metadata provider adapter (see Architecture) |
| Story clustering | Near-duplicate articles collapse into a **story cluster** |
| Cited briefing | Daily briefing of N clusters: what happened, why it matters, relevance to interests, citations |
| Epistemic labels | Each claim/section tagged as **fact / interpretation / speculation** (model-assisted, UI-visible) |
| Framing note | Short “how sources differ” blurb when ≥2 sources disagree in emphasis |
| Source drill-down | Open cluster → list of articles with publisher, title, link, published time |
| History | Past briefings retained and browsable |
| Quality harness | Offline eval suite for citation integrity + summary faithfulness (even if small) |

### Explicitly out of MVP

- Audio / voice narration or conversational voice UI
- Free-form chat agent over the corpus (defer; expensive + hard to evaluate)
- Social features, comments, sharing virality loops
- Realtime push alerts / breaking-news addiction loops
- Full-text article hosting or paywall circumvention
- Multi-tenant SaaS billing, teams, admin consoles
- ML-trained ranking models; vector “semantic memory” as a hard dependency
- Global-scale crawling, CDN edge fan-out, multi-region

### MVP user journey (happy path)

1. Configure 5–15 interests (topics + a few entities).
2. Overnight (or on demand) pipeline ingests, clusters, summarizes.
3. Morning: open **Today’s Briefing** — ~8–15 story cards, calm layout, time-to-read estimate.
4. Expand a story → summary with citations + framing note + source list.
5. Mark “important to me” / “less of this” (signals for later ranking; optional in v1 if time-boxed).

---

## 5. Non-goals (product principles)

**RECOMMENDATION** — Treat these as design constraints, not slogans:

- No infinite scroll of undifferentiated headlines
- No dark-pattern urgency (fake “breaking” badges, countdown guilt)
- No opaque “For You” without inspectable reasons
- No synthesis that cannot point to at least one supporting source URL for factual claims
- Prefer “we’re uncertain” over false precision

---

## 6. Success metrics for MVP (measurable, modest)

**RECOMMENDATION**

| Metric | Target (solo / early use) |
| --- | --- |
| Briefing produced | ≥95% of scheduled days succeed without manual intervention |
| Time to skim briefing | ≤10 minutes for standard depth |
| Citation integrity (eval set) | ≥90% of sampled factual sentences have a supporting cited source |
| Faithfulness (eval set) | ≤5% severe hallucination rate on golden set |
| User judgment | Product owner would miss it if offline for a week |

Engagement metrics (time-on-site, clicks, sessions) are **secondary** and must not drive ranking toward sensationalism.

---

## 7. Open product questions for sign-off

See [DECISIONS.md](DECISIONS.md). Highest leverage:

1. MVP briefing audience: **solo daily-driver** vs **demo-ready multi-user**?
2. Primary ingest strategy: **curated RSS-first** vs **paid aggregator-first**?
3. Depth of epistemic labeling in v1: **section-level** vs **claim-level**?

---

*This document is a proposal. Confirmed vision stands; MVP boundaries and assumptions are open to revision before implementation.*
