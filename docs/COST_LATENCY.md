# Cost & latency — Phase 2

## Measured this run (fixture / heuristic)

| Metric | Value |
| --- | --- |
| LLM spend | **$0** (no API key) |
| Pipeline mode | fixture + heuristic-v2-staged |
| Clusters analyzed | 10 |
| Eval live suite | skipped |

## Estimated LLM monthly bands (gpt-4o-mini list prices)

Assumptions: 8 staged stories/user/day ≈ 2k in + 1k out tokens/story, 30 days. Cache and spending limits reduce real spend.

| DAU | Low | High |
| --- | ---: | ---: |
| 1 | $0.13 | $0.39 |
| 100 | $12.96 | $38.88 |
| 1000 | $129.60 | $388.80 |

Heuristic-only path remains **~$0** LLM.

## Latency posture

- RSS: 12s timeout/feed; concurrency 3; retry backoff  
- Heuristic analysis: sub-second per cluster locally  
- OpenAI path: tracked per call in `llm_usage` + DevPanel  

## Controls

- `SIGNAL_LLM_SPENDING_LIMIT_USD` (default 5)  
- Fingerprint cache in `packages/llm/src/provider.ts`  
- DevPanel surfaces estimated cost / calls / cache hits  
