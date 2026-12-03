# Phase 3 — Trust, quality, and integration

## Goal

Measurable improvements in editorial relevance, diversity, grounding, depth, personalization, Horizon distinctness, narrative continuity, reliability, and consumer UX — with shared contracts so Agents 1–4 can work in parallel.

## Contracts

See [PHASE_3_CONTRACTS.md](./PHASE_3_CONTRACTS.md) (mirrored from Project store `internal/phase-3/contracts.md`).

## What Agent 5 shipped in this PR

| Area | Change |
| --- | --- |
| Trust helpers | `@signal/domain` `trust.ts` — citation≠correctness, warning partition, epistemic smuggle checks, horizon distinctness, truncation helpers |
| Evidence | `EvidenceIntegrity.trustNotes` additive field |
| Consumer UX | Edition banner shows calm trust notes only; raw RSS/HTTP/provider strings stay in DevPanel |
| Summaries | Heuristic standard-depth keeps full title+snippet (no 500-char pathological cut) |
| Reuters | Registry operational note (404 verified); ingest treats empty RSS as health **failure** without fabricating articles |
| Evals | `cases/phase3.json` + expanded scorers; CI gate includes phase3-quality |
| ADRs | D13–D16 in [DECISIONS.md](./DECISIONS.md) |

## Verified (agent environment)

- Reuters agency registry URL returns **HTTP 404** (2026-12-02).
- Empty RSS responses mark `SourceHealth.ok=false`; zero fabricated headlines.
- `partitionWarnings` routes feed/HTTP diagnostics out of consumer banner.
- Fixture/heuristic evals including phase3 suite (see [EVAL_RESULTS.md](./EVAL_RESULTS.md) after `pnpm eval`).
- Unit tests + typecheck for touched packages.

## Unverified / blocked for agents

| Item | State |
| --- | --- |
| Live Ollama on founder MacBook | **Blocked** — agents must not claim access or invent metrics |
| Live news quality after Reuters URL replacement | Unverified until Agent 1 lands a working feed |
| Paid OpenAI / public deploy | **Blocked** without founder approval |
| Subjective editorial quality of live briefings | Founder rubric only |

## Integration

Branch: `cursor/phase-3-agent5-trust-integration`.  
Agents 1–4 should rebase onto this branch or `main` after merge. Agent 5 maintains an integration PR if stacking conflicts appear.

## Founder checklist

```bash
pnpm install && pnpm typecheck && pnpm test && pnpm eval
# Optional live (local only):
pnpm llm:doctor && pnpm eval:ollama
pnpm pipeline:live   # after Agent 1 fixes Reuters / accepts thinner coverage
```
