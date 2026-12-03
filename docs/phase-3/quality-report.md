# Phase 3 — Before / after product quality

## Before (Phase 2.1 baseline on `main`)

- Strong provenance spine and fixture briefings.
- Ollama provider path exists; live quality **unverified** remotely.
- Edition banner could surface raw pipeline/RSS warning strings.
- Heuristic summaries capped aggressively (~500 chars) → felt truncated.
- Evidence integrity lacked explicit citation≠correctness trust notes.
- Empty RSS responses could look “healthy” with zero articles.
- Eval corpus: golden + hard only (11 cases).
- Reuters agency feed **404** in registry.

## After (Agent 5 + sibling PRs in flight)

| Improvement | Evidence | Classification |
| --- | --- | --- |
| Shared contracts + ownership matrix | `docs/phase-3/architecture-contracts.md` | Verified |
| Consumer/DevPanel warning split | EditionBanner + partitionWarnings + media | Verified |
| Trust notes on evidence | `trustNotes` + story UI | Verified |
| Empty-feed failure handling | ingest unit test + Reuters ops note | Verified |
| Publisher normalization for lean | `publishers.ts` + media-intelligence | Verified |
| Claim verification layer | `evidence-verify.ts` | Implemented (not live-validated on Ollama) |
| Expanded evals (16 fixture cases) | `pnpm eval` 16/16 | Verified |
| Horizon distinctness (Agent 3) | PR #11 | Implemented — pending merge |
| AI depth / truncation hygiene (Agent 2) | PR #9 | Implemented — pending merge; live Ollama Blocked |
| Personalization / narratives (Agent 4) | PR #10 | Implemented — pending merge |
| Reuters working feed | Agent 1 | Blocked / in progress |
| Live editorial quality on MacBook | Founder script | Blocked for agents |

## What we are not claiming

- That fixture evals equal live intelligence quality.
- That citation grounding equals truth.
- That parallel agents finished a single merged product yet — integration reconcile remains Agent 5’s job after sibling merges.
