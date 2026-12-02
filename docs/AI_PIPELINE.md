# AI pipeline — staged analysis

## Stages (ordered)

1. **evidence** — collect allowlisted snippets; record coverage mode  
2. **events** — event lines from titles/sources  
3. **comparison** — cross-outlet emphasis  
4. **significance** — why it matters (not popularity)  
5. **framing** — tone, emotional lexicon, coverage differences  
6. **implications** — concrete near/medium-term watchpoints  
7. **narrative_continuity** — link to Following timelines (worker)  
8. **summary** — what happened  
9. **verification** — citation grounding + evidence integrity  
10. **editorial_review** — anti-sensational check; mode labeling  

## Outputs

Zod `StoryAnalysis` with:

- Epistemic claims: fact | claim | interpretation | opinion | speculation | prediction | forecast | unknown  
- `evidenceIntegrity`, `stages`, optional `ranking`, `horizonNotes.forecasts`, `discoveryAngle`  

## Providers

| Provider | When | Label |
| --- | --- | --- |
| OpenAI JSON chat | `OPENAI_API_KEY` set | `openai:<model>` |
| Anthropic | key present but adapter reserved | degraded message |
| Heuristic staged | default / fallback | `heuristic-v2-staged` + DEGRADED warning |

## Prompt / model versioning

- Prompt text lives in `packages/llm/src/analyze.ts` and `chat.ts`  
- Model via `OPENAI_MODEL` (default `gpt-4o-mini`)  
- Analysis `modelInfo` persisted on `story_analyses` and editions  
- Cache key: content hash of title + source URLs + depth  

## Chat

`POST /api/chat` — grounded Q&A; messages persisted; `modality` / `audioUrl` reserved for voice (no realtime voice).
