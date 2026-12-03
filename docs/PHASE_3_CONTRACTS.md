# Phase 3 — Shared contracts

> Canonical ownership and schema rules for parallel Agents 1–5. Internal copy with provenance: Project store `internal/phase-3/contracts.md`. Keep both in sync.

**Status:** READY for Agents 1–4.  
**Base:** `main`. Ollama default local; paid models need explicit auth. No silent heuristic fallback. No public deploy/paid spend without approval. Agents must **not** claim founder MacBook Ollama access.

---

## File ownership

| Agent | Scope | Primary paths |
| --- | --- | --- |
| **1** News & editorial | Ingest, Reuters/feed health, diversity, Briefing selection/ranking | `packages/news/**`, `packages/domain/src/ranking.ts` |
| **2** AI reasoning | Deeper analysis, grounding in LLM path, truncate-summary fixes, local inference | `packages/llm/**` |
| **3** Horizon | Distinct Horizon product (trends/forecasts/scenarios) | `apps/web/.../horizon/**`, horizon usage of `horizonNotes` / forecasts |
| **4** Personalization & narratives | Prefs, Following memory, material-change, chat memory | `packages/domain/src/personalization.ts`, Following/prefs UI |
| **5** Trust & integration | Contracts, evals, evidence/security, consumer UX hygiene, ADRs, merge coordination | `packages/evals/**`, `packages/domain/src/evidence.ts`, `security.ts`, `EditionBanner`/`DevPanel`, docs |

**Do not redefine:** Zod schemas in `packages/domain/src/schemas.ts`, DB schema (additive only), LLM provider auth gates, news `SOURCE_REGISTRY` entries (Agent 1), eval harness ownership (Agent 5).

**Conflict rule:** Additive domain fields preferred; Agent 5 resolves multi-agent file conflicts on the integration branch.

---

## Shared schemas / interfaces

### Domain

- Epistemic labels: `fact | claim | interpretation | opinion | speculation | prediction | forecast | unknown`
- `StoryAnalysis`, `NormalizedArticle`, `Preferences`, `PipelineMetrics`, `ChatMessage`, `EvidenceIntegrity`
- Trust helpers: `sanitizeUntrustedText`, `wrapUntrustedContext`, `citationsAreGrounded`, `validateClaimCitations`, `buildEvidenceIntegrity`
- **Citation URL ≠ correctness.** Grounding proves allowlisted provenance, not world truth.

### News

- `SOURCE_REGISTRY` + `ingestRegistry` — failed feeds return health failures; never fabricate articles.
- Fixtures always `isFixture: true`.

### LLM

- `SIGNAL_LLM_PROVIDER=ollama|openai|heuristic`
- OpenAI only when `openai` + `OPENAI_API_KEY`
- No silent heuristic substitute unless `SIGNAL_ALLOW_HEURISTIC_FALLBACK=true`

### Reuters (Agent 1 owns URL fix)

Current registry URL `reutersagency.com/feed/?taxonomy=best-topics&post_type=best` **returns 404** (verified). Agent 1 replaces/disables with license-compatible feed. Consumer UI must not show raw HTTP errors (Agent 5 DevPanel policy).

---

## Integration / PR stacking

```
main
 └─ Agent 5 trust/evals/UX (cursor/phase-3-agent5-trust-integration)
      ├─ Agent 1 news/editorial
      ├─ Agent 2 AI reasoning
      ├─ Agent 3 Horizon
      └─ Agent 4 personalization
           └─ Agent 5 integration reconcile
```

CI gates: `pnpm typecheck`, `pnpm test`, `pnpm eval` (fixture/heuristic only). Live RSS / live Ollama are founder-side optional.

---

## Eval criteria

| Suite | Environment | CI |
| --- | --- | --- |
| Fixture / heuristic golden + hard | Agent & CI | **Required 100%** |
| Mocked Ollama/OpenAI unit tests | Agent & CI | Required where present |
| Live news RSS | Founder / explicit allow | Not CI-blocking |
| Live Ollama (`pnpm eval:ollama`) | Founder MacBook only | **Never fabricated by agents** |

Phase 3 dimensions (fixture checks + founder rubric): editorial relevance, diversity, grounding, depth, personalization, Horizon distinctness, narrative continuity, reliability, consumer UX.

---

## Trust rules

1. Never fabricate sources, quotes, lean, or live success.
2. Citation ≠ correctness.
3. Publisher content is untrusted (injection scrub).
4. Separate facts / claims / interpretation / speculation / prediction.
5. Excerpt/headline coverage honesty.
6. Lean stays `unknown` unless `documented: true`.
