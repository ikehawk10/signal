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
9. **verification** — citation grounding + evidence integrity  
10. **editorial_review** — anti-sensational check; mode labeling  

## Outputs

Zod `StoryAnalysis` with epistemic claims, `evidenceIntegrity`, `analysisPass`, `stages` (checklist), optional `ranking` / `horizonNotes` / `discoveryAngle`.

## Providers

| Provider | When | Label |
| --- | --- | --- |
| OpenAI JSON chat | `OPENAI_API_KEY` set | `openai:<model>` + single-pass note |
| Anthropic | key present but adapter reserved | degraded message |
| Heuristic | default / fallback | `heuristic-v2-single-pass` + **DEGRADED** on consumer UI |

## Prompt / model versioning

- Prompt text in `packages/llm/src/analyze.ts` and `chat.ts`  
- Model via `OPENAI_MODEL` (default `gpt-4o-mini`)  
- `modelInfo` persisted on analyses and editions  

## Chat

`POST /api/chat` — grounded Q&A; messages persisted; `modality` / `audioUrl` reserved (no realtime voice). Same single-user soft-auth as other local routes — must stay token-gated if ever publicly deployed (see pipeline token pattern).
