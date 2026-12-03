# ADR P3-04 — Personalization, durable narratives, feedback, chat memory

- **Status:** Accepted (Phase 3 Agent 4) — expanded
- **Date:** 2026-12-02 (America/Chicago)
- **Owner:** Agent 4 / SIG-20
- **Branch:** `cursor/phase-3-agent4-personalization`

## Context

Signal must get more useful as the user builds a relationship with it — without filter bubbles, engagement hacks, or losing narrative/chat continuity when clusters rebuild.

## Decision

1. **Durable, inspectable preferences** — explicit categories, geographic/professional lenses, muted topics, global↔personal balance, discovery prefs, and removable inferred interests (`PreferencesSchema` additive fields). No sensitive-trait inference.
2. **Transparent scoring** — `explainPersonalRelevance` cites explicit/inferred/geo/professional/mute sources; UI shows “Why for you.”
3. **Feedback → inspectable updates** — more/less/already knew/useful/follow/unfollow/not relevant via `applyFeedback`; ledger in `preference_feedback`.
4. **Durable narrative identity** — `narratives.durable_key` + state fields survive cluster rebuilds; clusters link via `narrative_id`; event identity uses `stable_key` (Agent 1); trend identity kind coordinates with Agent 3.
5. **Material-change taxonomy** — factual development, outcome shift, corroboration, contradiction, timeline, escalation, resolution, repetitive coverage. Only meaningful updates notify; dedupe keys quiet spam.
6. **Durable chat** — `story_chats.narrative_id` / `stable_story_key`; cluster_id nullable; bounded retrieval labels speculative AI turns so they do not harden into fact.
7. **Notifications** — in-app with dedupe, materiality, read state, history; push abstracted via `buildPushIntent` (no external service required).
8. **Privacy** — local by default; `docs/PRIVACY_PERSONALIZATION.md`; clear inferred + clear chat controls.
9. **Migrations** — additive `phase3_personalization` step; tested from Phase 1 schema; no founder DB reset.
10. **Live Ollama** — founder-side only; not claimed by this PR.

## Consequences

- Preferences and Following UX expand without breaking existing settings JSON (Zod defaults).
- Agent 5 reviews cross-cutting migrations on integration; Agent 1/3 own event/trend semantics we link to, not redefine.
