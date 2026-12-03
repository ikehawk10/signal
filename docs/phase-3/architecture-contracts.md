# Phase 3 — Architecture contracts

> Status classification legend: **Verified** · **Implemented (not live-validated)** · **Partial** · **Deferred** · **Blocked**

Canonical store copy: Project `internal/phase-3/contracts.md`. Repo overview: [../PHASE_3_CONTRACTS.md](../PHASE_3_CONTRACTS.md).

## Unchanged from Phase 2 / 2.1 (keep)

| Contract | Location | Status |
| --- | --- | --- |
| Zod `StoryAnalysis` core shape | `packages/domain/src/schemas.ts` | Verified |
| Coverage modes `headline\|excerpt\|full` | domain schemas | Verified |
| `RelationKind` clustering | domain clustering | Verified |
| `ModelProvider` / no silent heuristic fallback | `packages/llm` | Verified |
| PGlite default + Postgres-shaped Drizzle schema | `packages/db` | Verified |
| SSRF allowlist + untrusted wrappers | domain security | Verified |
| Edition versioning `version` + `is_current` | db + worker | Verified |

## Article & source

- `NormalizedArticle` is the ingest contract (canonical URL, coverageMode, isFixture, provenance).
- `SOURCE_REGISTRY` entries owned by **Agent 1**; additive `operationalNotes` allowed.
- Publisher display names normalize via `canonicalPublisherName` / `publisherLookupKeys` before lean lookup.
- Failed feeds → health failure; **never fabricate articles**.

**Status:** Implemented (not live-validated for replacement Reuters URL).

## Evidence & citation

- Citation URL must be ⊆ allowlisted cluster URLs (`citationsAreGrounded`).
- `quoteSpan` should be verbatim in provided excerpts (`evidence-verify`).
- Lexical support ∈ {supports, partial, irrelevant, contradicts, insufficient}.
- **Citation ≠ correctness** (`trustNotes`).
- Verification is relative to provided excerpts — not open-world truth.

**Status:** Implemented (not live-validated on live LLM output).

## Durable identities

| Kind | Helper | Prefix |
| --- | --- | --- |
| Event / cluster | `durableEventId` | `evt_` |
| Narrative | `durableNarrativeId` | `nar_` |
| Trend | `durableTrendId` | `trd_` |
| Forecast | `durableForecastId` | `fc_` |
| Source | `durableSourceId` | `src_` |

DB still uses UUIDs; stable keys bridge editions. Agent 3/4 may persist these additively.

**Status:** Implemented (Partial — not yet wired into all worker persist paths).

## Story analysis

- Single-pass analysis + retrospective checklist (`analysisPass`).
- Epistemic labels required; unknown when unsure.
- Additive fields only on `StoryAnalysis` / `horizonNotes` / `evidenceIntegrity`.

**Status:** Verified (heuristic); Implemented not live-validated (Ollama).

## Editorial scoring & personalization

- `scoreSignificance` / `rankForBriefing` / `selectBriefing` / `selectDiscovery` — Agent 1+4.
- Prefs via `PreferencesSchema`; anti-filter-bubble floor retained.
- Agent 4 owns narrative memory modules.

**Status:** Partial until Agent 1/4 merges.

## Provider & inference

- `SIGNAL_LLM_PROVIDER=ollama|openai|heuristic`
- Paid OpenAI only with explicit provider + key
- No silent heuristic fallback unless `SIGNAL_ALLOW_HEURISTIC_FALLBACK=true`
- Agent 2 owns prompts/provider/depth/prose

**Status:** Verified in CI mocks; **Blocked** for founder MacBook live claims.

## Database migrations

- **Owner:** Agent 5 reviews cross-cutting; additive only.
- Idempotent `IF NOT EXISTS` steps in `packages/db/src/migrate.ts`.
- No forced DB resets.
- Eventual production path: same Drizzle schema → managed Postgres (document only).

**Status:** Verified for current migrations; production cutover **Deferred**.

## Error & degraded conventions

| Condition | Consumer | DevPanel |
| --- | --- | --- |
| Heuristic / no AI | DEGRADED badge + calm note | model/provider detail |
| AI inference failed | Labeled unavailable | raw error |
| Feed 404/empty | “Some sources unavailable” paraphrase | HTTP/RSS strings |
| Fixture corpus | Fixture badge | corpus mode |

`partitionWarnings` enforces the split.

**Status:** Verified (fixture path).

## Evaluation interfaces

- Suites: `golden` / `hard` / `phase3` under `packages/evals/cases/`
- Layers: deterministic · mocked · fixture · live Ollama · live OpenAI · human
- CI gate: fixture suites 100%; live never fabricated

**Status:** Verified (fixture); live **Blocked** for agents.

## Ownership & dependency matrix

| Agent | Depends on | Must not rewrite |
| --- | --- | --- |
| 1 News | contracts, domain ranking hooks | llm prompts, eval harness, banner policy |
| 2 AI | contracts, domain trust/evidence APIs | registry URLs, eval ownership |
| 3 Horizon | contracts, additive horizon fields | briefing selection core, prefs schema |
| 4 Personalization | contracts, prefs/narrative modules | StoryAnalysis breaking changes, ingest |
| 5 Trust/integration | all | — coordinates merges |

```
contracts (Agent 5)
   ├─→ Agent 1 (news/registry)
   ├─→ Agent 2 (llm) ──→ uses evidence/trust
   ├─→ Agent 3 (horizon) ──→ additive schemas
   └─→ Agent 4 (personalization)
         └─→ Agent 5 integration reconcile
```

**Stacking order:** Agent 5 contracts → Agent 2 → Agent 3 → Agent 4 → Agent 1 (or 1 parallel after contracts) → Agent 5 integration PR.
