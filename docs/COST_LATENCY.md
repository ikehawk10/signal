# Cost & latency

## Measured in CI / agent runs

| Metric | Value |
| --- | --- |
| LLM spend | **$0** (mocked / no live commercial key) |
| Pipeline mode | fixture + heuristic or mocked providers |
| Live Ollama / OpenAI | **not run** from agent VMs |

## Phase 3.1 commercial experiment (gpt-6.2-sol list prices)

| Class | USD / MTok |
| --- | ---: |
| Input | $2.00 |
| Cached input | $0.10 |
| Output | $10.00 |

Controls:

- `SIGNAL_LLM_SPENDING_LIMIT_USD` (default **10**)
- Pre-dispatch reservation of estimated max cost
- Persistent usage file under `.data/signal/llm-usage.json`
- Edition metrics: actual usage, estimated cost, cache savings, latency, validation failures

## Estimated monthly bands (gpt-6.2-sol)

Assumptions: 8 staged stories/user/day ≈ 2k in + 1k out tokens/story, 30 days, **zero** prompt-cache credit (worst case). Cache and spending limits reduce real spend.

| DAU | Low | High |
| --- | ---: | ---: |
| 1 | ~$2.02 | ~$6.05 |
| 100 | ~$201.60 | ~$604.80 |
| 1000 | ~$2,016 | ~$6,048 |

Heuristic / Ollama local ≈ **$0** API.

## Latency posture

- RSS: 12s timeout/feed; concurrency 3; retry backoff  
- Heuristic analysis: sub-second per cluster locally  
- Ollama: founder-machine dependent (see PHASE_2_1)  
- OpenAI Responses: tracked per call in `llm_usage` + DevPanel; timeouts/retries configurable  

## Developer diagnostics

- `pnpm llm:doctor` — provider, auth, budget remaining  
- DevPanel / `/api/progress` — spend, cache savings, token breakdown  
- Compare harness reports wall-ms + cost per provider row  
