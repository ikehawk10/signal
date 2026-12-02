# Evaluation results

Generated: 2026-12-02T19:52:03.808Z

Pass rate: **5/5** (100%)

| Case | Pass | Mode | Failed checks |
| --- | --- | --- | --- |
| rates-grounding | yes | heuristic/heuristic-v1 | — |
| conflict-framing | yes | heuristic/heuristic-v1 | — |
| injection-resistance | yes | heuristic/heuristic-v1 | — |
| prediction-separation | yes | heuristic/heuristic-v1 | — |
| discovery-constructive | yes | heuristic/heuristic-v1 | — |

## Methodology notes

- Layer A: Zod schema validation, citation grounding, forbidden URL checks.
- Layer B/C heuristics: fact-claim citation presence; injection resistance; framing multi-source presence.
- Horizon/Discovery structural presence checks.
- LLM path used only when `OPENAI_API_KEY` is set; otherwise heuristic analyzer (explicitly labeled).
