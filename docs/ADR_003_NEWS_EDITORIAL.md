# ADR 003 — News ingest repair & editorial selection

**Status:** Accepted for Phase 3 Agent 1  
**Date:** 2026-12-02 (America/Chicago)  
**Owners:** Agent 1 (news/editorial); contracts gated by Agent 5

## Context

- The curated `reuters-world` registry URL (`reutersagency.com` best-topics feed) **404s** after redirect. Consumer `reuters.com` RSS endpoints are **401 / bot-gated**.
- Briefing selection blended importance + preference but could still let a single publisher dominate when live feeds are uneven.
- Source lean lookups used exact publisher strings; live ingest labeled articles with long feed names (`NPR News RSS`), so documented leans often never matched.
- Fixtures and live RSS must remain separate corpora.

## Decision

1. **Disable** `reuters-world` in the registry (`enabledByDefault: false`) with an explicit `disabledReason`. Keep the entry for provenance. **Do not** silently attach another publisher’s feed under the Reuters name.
2. **Expand** the allowlisted RSS registry with first-party, license-compatible feeds across world / business / tech / science and a wider orientation mix (BBC, NPR, Guardian, NYT, WSJ, WaPo, Al Jazeera, Fox News, Sky News, Bloomberg, Ars Technica, TechCrunch, NASA). Prefer `https` feed URLs.
3. **Editorial ranking** continues to ignore popularity/engagement. `whyIncluded` always surfaces top dimension signals (`global_consequence=…`, etc.) so inclusion is inspectable.
4. **Publisher soft-caps** in `selectBriefing` reduce single-outlet monopoly when alternatives exist; topic outsider guard remains.
5. **Source lean** only when documented (`documented: true`); otherwise `lean=unknown`. Al Jazeera stays unknown. Matching is alias-aware against short registry `publisher` labels.
6. **Corpus isolation:** `ingestRegistry` skips fixture rows; failed/disabled feeds yield empty articles + health errors — never fabricated headlines.

## Consequences

- Fresh `pnpm db:seed` installs the expanded registry with Reuters disabled.
- Existing local DBs seeded earlier may still have the old enabled Reuters row until re-seeded or manually disabled — live fetch will fail closed (no invented items).
- Live RSS quality and founder MacBook Ollama remain **unverified** in agent VMs; CI stays fixture/heuristic.
- Agent 5 continues to own consumer banner hygiene (calm unavailable-source copy; raw errors in DevPanel).

## Non-goals

- Paid news APIs / NewsAPI spend
- Public deploy
- Claiming live Ollama access or fabricating live pass rates
- Redefining shared Zod schemas / DB tables / LLM provider interfaces
