# Phase 3 — Evaluation platform

**Framework version:** `signal-evals-v3` (2026-12-02)

## Layers (separated)

| Layer | Command / location | CI | Status |
| --- | --- | --- | --- |
| Deterministic unit | `pnpm test` | Required | Verified |
| Mocked provider | `packages/llm/**/*.test.ts` | Required | Verified |
| Fixture evaluations | `pnpm eval` (heuristic) | Required 100% | Verified |
| Local model (Ollama) | `pnpm eval:ollama` | Optional founder | Blocked for agents |
| Commercial model | `SIGNAL_EVAL_LIVE=true` + OpenAI | Optional | Blocked without approval |
| Human editorial | Rubric below | Offline | Deferred sample growth |

## Corpus files

| File | Covers |
| --- | --- |
| `packages/evals/cases/golden.json` | Grounding, framing, injection, prediction, discovery |
| `packages/evals/cases/hard.json` | Syndicate, contradiction, paywall injection, forecast≠fact |
| `packages/evals/cases/phase3.json` | Trust notes, horizon distinctness, depth, UX hygiene, diversity |

Additional unit coverage: clustering, personalization, evidence-verify, publishers, trust partition, ingest empty-feed.

## Thresholds

- Fixture suites: **100%** pass under heuristic provider.
- Live suites: informational until founder calibrates; **never fabricated**.
- Faithfulness heuristic (0–2): regression aid only — not a truth oracle.

## Methodology limitations

- Lexical overlap ≠ semantic entailment.
- LLM-as-judge is **not** the sole gate (and not required in CI).
- Sample size is still small (~16 fixture cases + units); expand as failures appear.
- Blind comparative eval with humans is **Deferred**.

## Human editorial rubric (0–2 each)

1. Grounding  2. Epistemic hygiene  3. Why-it-matters depth  4. Implications specificity  
5. Media framing honesty  6. Horizon distinctness  7. Personal relevance without bubble  
8. Consumer calmness (no tech dumps)

Acceptance (founder): majority ≥1 on 1–3; zero invented quotes.
