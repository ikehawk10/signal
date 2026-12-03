# AI pipeline — single-pass analysis + checklist

## Execution model (honest)

Signal does **not** run ten separate model calls. Analyzer execution is:

| `analysisPass` | Meaning |
| --- | --- |
| `single_pass_heuristic` | One local heuristic function; checklist filled retrospectively |
| `single_pass_llm` | One JSON chat completion; checklist mapped from that output |
| `multi_stage` | Reserved — not used in Phase 2 |

Each checklist row has `execution: "single_pass_checklist"` so UI/telemetry cannot imply separate stage calls.

## Checklist dimensions (ordered)

1. **evidence** — allowlisted snippets; coverage mode  
2. **events** — event lines from titles/sources  
3. **comparison** — cross-outlet emphasis  
4. **significance** — why it matters (not popularity)  
5. **framing** — tone, emotional lexicon, coverage differences  
6. **implications** — concrete near/medium-term watchpoints  
7. **narrative_continuity** — Following linkage (worker)  
8. **summary** — what happened  
9. **verification** — citation grounding + evidence integrity + semantic quoteSpan checks  
10. **editorial_review** — anti-sensational check; mode labeling  

## Outputs

Zod `StoryAnalysis` with epistemic claims, `evidenceIntegrity`, `analysisPass`, `stages` (checklist), optional `ranking` / `horizonNotes` / `discoveryAngle`.

Reader-facing `whatHappened` / `whyItMatters` / `implications` are scrubbed for truncation artifacts (no leaking `…` from RSS caps). `quoteSpan` must appear in provided snippets; allowlisted URLs alone do not prove claim text.

## Providers

| Provider | When | Label |
| --- | --- | --- |
| Ollama (default local) | `SIGNAL_LLM_PROVIDER=ollama` | `ollama:<model>` + schema format; live MacBook runs **unverified** in agent VMs |
| OpenAI Responses API | explicit `SIGNAL_LLM_PROVIDER=openai` + key | `openai:gpt-6.2-sol` + strict `json_schema` + `reasoning.effort`; founder-paid only |
| Heuristic | `heuristic` provider (or explicit fallback flag after AI failure) | `heuristic-v2-single-pass` + **DEGRADED** — never silent when AI selected |

## Prompt / model versioning

- Prompt text in `packages/llm/src/prompts.ts` (`ANALYZE_PROMPT_VERSION`)  
- Model via `OLLAMA_MODEL` / `OPENAI_MODEL`  
- `modelInfo` persisted on analyses and editions  
- Persistent cache only after Zod validation (`commitValidatedCache`) 

## Chat

`POST /api/chat` — grounded Q&A; messages persisted; `modality` / `audioUrl` reserved (no realtime voice). Same single-user soft-auth as other local routes — must stay token-gated if ever publicly deployed (see pipeline token pattern).
