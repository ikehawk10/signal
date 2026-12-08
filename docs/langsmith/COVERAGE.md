# Instrumentation coverage summary

## Covered (this PR)

| Stage | Span / event | Notes |
| --- | --- | --- |
| Edition root | `edition` | Lab `runBriefingLab` |
| Story selection / prioritization | `story_selection_prioritization` | After slate resolve |
| Story | `story` | V2 path per slate item |
| Investigative agent run | `investigative_agent_run` | Hierarchy parent for tools |
| Research question generation | `research_question_generation` | `propose_questions` tool |
| Director decisions + tool args | `director_decision` | Inputs include tool args (redacted) |
| Structured-output validation failures | `structured_output_validation` | Zod paths + safe rejected value |
| Recovery / null director | `recovery_attempt` | Retry vs HOLD |
| Tavily search | `tavily_search` | Custom metric `tavilySearchCostUsd` |
| Tavily extract | `tavily_extract` | Custom metric `tavilyExtractCostUsd` |
| Primary-source discovery | `primary_source_discovery` | `discover_primary` |
| Evidence evaluation / iterations | `evidence_evaluation` + state transitions | Per evaluate tool + turn transitions |
| Narrative generation | `narrative_generation` | `write_narrative` |
| Semantic claim verification | `semantic_claim_verification` | Tool + coverage pass |
| Editorial review | `editorial_review` | Edition review stage |
| Publish / HOLD | `publish_hold_decision` | Final gate |
| Budget exhaustion | `budget_exhaustion` | Observational; ledger still authoritative |
| Model / provider / tokens / latency | metadata on LLM spans | When available from call results |
| Edition / story / experiment / prompt / schema / git | metadata | On roots + agent |

## Remaining gaps / follow-ups

| Gap | Why | Follow-up |
| --- | --- | --- |
| Deeper director bounded-recovery spans | Stacked on [#34](https://github.com/ikehawk10/signal/pull/34); hooks on `onValidationEvent` (recovered + optional tool / attemptedTool) | Keep stack after #34 merges |
| V1 research orchestrator tool-level spans | This PR prioritizes V2 hierarchy; V1 still under edition | Optional thin wraps in `briefing-lab-research.ts` |
| Full model I/O by default | Privacy — off unless `LANGSMITH_ALLOW_MODEL_IO` | Founder opt-in per environment |
| Live LangSmith dataset sync | Export forbidden until founder authorizes | Keep fixtures local |
| Production Briefing/Horizon/Following | Lab-first scope | Out of scope for this PR |
| Automatic judge scoring in CI | Explicitly disallowed | Keep judge dual-flag gated |

## Hard limits respected

- No paid inference / search / evaluations / live experiments in this work
- Tests use mocked transport only
- No real Signal data sent to LangSmith from CI or default config
