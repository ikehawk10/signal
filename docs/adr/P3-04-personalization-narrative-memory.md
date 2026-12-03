# ADR P3-04 — Visible personalization, narrative memory, chat limits

- **Status:** Accepted (Phase 3 Agent 4)
- **Date:** 2026-12-02 (America/Chicago)
- **Owner:** Agent 4 / SIG-20
- **Branch:** `cursor/phase-3-agent4-personalization`

## Context

Signal already blended interest weights with a global-consequence floor, but “why for you” was easy to miss, Following material-update detection was a coarse live/fixture heuristic, and story chat used an ad-hoc last-N slice without persistence caps.

Phase 3 requires personalization that is **visible and inspectable**, does **not** create filter bubbles, remembers what the user already knows on followed narratives, and bounds conversational memory.

## Decision

1. **Inspectable personalization** lives in `@signal/domain` (`explainPersonalRelevance`, `annotateRankingWithPersonalization`). UI surfaces a “Why for you” line from the `personal_relevance` ranking dimension — explicit interest matches, never opaque engagement prediction.
2. **Anti-filter-bubble** remains algorithmic: consequential floor (`CONSEQUENTIAL_FLOOR = 0.72`), outsider swap in `selectBriefing`, Discovery outsider slots, plus `auditAntiFilterBubble` during edition build.
3. **Narrative memory** (`narrative-memory.ts`) builds a knowledge set from prior `narrative_events`, matches clusters via title/topic continuity, and classifies `material_update` vs `previously_reported` from novel tokens / material cue phrases — not from “live RSS ran.” Duplicate restatements skip persistence and do not notify.
4. **Chat memory limits** (`chat-memory.ts`): prompt window ≤ 8 messages / ~3200 chars; persisted transcript pruned to 40 messages per story chat. Web `/api/chat` windows before `chatAboutStory`; LLM path re-windows as a backstop.
5. **No schema break** — RankingExplanation / Preferences / StoryAnalysis shapes unchanged (additive usage only). No vector DB.
6. **Live Ollama** remains founder-side only. This PR does not claim MacBook Ollama access or live pass rates.

## Consequences

- Fixture re-runs stay honest: restated clusters are “already known,” not spammy material updates.
- Preferences copy documents the anti-bubble contract for the user.
- Agent 5 integration may stack on this PR; Agent 1 ranking ownership respected (helpers annotate after `explainInclusion`).

## Alternatives considered

| Option | Why rejected |
| --- | --- |
| Behavioral engagement ranker | Violates product vision; opaque “For You” |
| Vector semantic memory | Premature; contracts forbid vector DB without Agent 5 ADR |
| Unbounded chat history | Cost, distraction, injection surface |
| Material = any new cluster id | False positives on restated coverage |
