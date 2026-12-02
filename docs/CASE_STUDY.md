# Case study — Signal Phase 2

## Problem

People drown in feeds optimized for engagement. Signal aims for **informedness** with less time, anxiety, and manipulation — not another summarizer aggregator.

## Approach

A single-user modular monolith that turns curated sources into a finite daily edition:

1. Acquire (registry, bounds, health, excerpt-only)  
2. Cluster with explicit relation semantics  
3. Rank for significance with inspectable reasons  
4. Analyze in stages with epistemic labels + citation grounding  
5. Present calmly (editorial UI) with diagnostics only in a developer panel  

## Evidence

- Fixture pipeline produces a versioned briefing with lead story, Horizon layers, Discovery, Following  
- Eval harness: golden + hard/adversarial suites at 100% under heuristic path  
- Security controls for injection, SSRF, fabricated citations  
- Live LLM path implemented but **not live-validated** without credentials  

## Tradeoffs

- Depth of intelligence over feature sprawl  
- Heuristic DEGRADED mode over fake “AI success”  
- No vector DB until measured need  
- Edition history shells retained; item rows refresh when clusters rebuild  

## Portfolio takeaway

Shows end-to-end product judgment: provenance, evals, threat model, cost bands, and honest labeling of what was and was not live-validated.
