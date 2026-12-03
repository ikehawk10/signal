# Phase 3 — AI reasoning & inference quality (Agent 2)

## Status

| Item | State |
| --- | --- |
| Truncation hygiene / story-specific why & implications | Implemented (agent tests) |
| Semantic quoteSpan⊆snippet + narrative overlap checks | Implemented (agent tests) |
| Adaptive single-pass depth (`short` / `standard` / `deep`) | Implemented |
| Zod + one repair + validate-then-cache | Inherited from #8; retained |
| Truncated Ollama outputs (`done_reason=length`) rejected | Implemented |
| Default Ollama budgets aligned to one founder success | Implemented (env-overridable) |
| `pnpm llm:compare` harness | Implemented |
| Live Qwen3 4B quality/latency on founder MacBook | **Unverified** in agent VMs |

## Quality baseline — where shallowness comes from

| Limitation | Origin | Mitigation in this PR |
| --- | --- | --- |
| RSS titles/snippets only | Insufficient source material | Explicit `INSUFFICIENT_EVIDENCE` / thin sufficiency; no invented context |
| Generic why/implications | Weak prompts + heuristic templates | Anti-filler rules; focal-phrase stakes; monitor-next language |
| Large analysis JSON | Schema complexity vs 4B | Keep compact schema; coerce array→string; one repair |
| Mid-cut `…` in prose | Context truncation + sanitize ellipsis | `cleanNarrativeProse` / `summarizeFromSources` |
| URL treated as truth | Missing semantic verification | Strip ungrounded quoteSpans; narrative overlap warnings |
| Multi-stage ambition | Model/cost/latency | **Deterministic evidence pack** + adaptive depth; still **one** model call (+ optional repair) |
| Historical context gaps | Not in excerpts | Abstain — do not invent backdrop |

Prompt engineering alone does not fix 4B capability or missing full text.

## Reasoning architecture

```
sources → evidence pack (deterministic)
       → depth selection (short|standard|deep)
       → single JSON completion (schema-constrained)
       → Zod coerce/validate
       → optional one repair
       → semantic quote + narrative checks
       → publish OR labeled AI failure (never silent heuristic)
```

Deep stories get a richer prompt and higher `num_predict` floor — not five sequential LLM stages.

## Founder Ollama baseline (observed once)

Successful local smoke used approximately:

- `OLLAMA_NUM_PREDICT=2048`
- `OLLAMA_NUM_CTX=8192`
- `OLLAMA_TIMEOUT_MS=600000`
- ~147s wall; one schema repair

Defaults in `getLlmConfig()` now align to that **single observation**. It is not a multi-run benchmark and must not be cited as guaranteed performance.

## Comparison harness

```bash
pnpm llm:compare                          # heuristic only (CI-safe)
SIGNAL_COMPARE_OLLAMA=true pnpm llm:compare
SIGNAL_COMPARE_OPENAI=true SIGNAL_LLM_PROVIDER=openai OPENAI_API_KEY=... pnpm llm:compare
```

Scores identical fixture evidence for filler, quote grounding, narrative overlap, and latency. Live rows are skipped (not fabricated) when providers are unavailable.

## Model strategy (evidence-based recommendation)

Until founder runs `llm:compare` + `llm:smoke` on the MacBook:

1. Keep **Ollama Qwen3 4B** as default local provider.
2. Keep **heuristic** as labeled offline baseline.
3. Treat **paid OpenAI** as opt-in comparison / escalation only with explicit authorization.
4. Prefer **hybrid**: local for daily volume; authorized stronger model only for high-depth conflicts if measured gains justify cost — **not claimed here**.

## Coordination

- Domain trust / `trustNotes` / eval harness ownership: Agent 5
- Chat history persistence: Agent 4
- This package owns providers, prompts, inference, repair, cache, grounded chat generation

## ADR

See **D17** in `docs/DECISIONS.md`.
