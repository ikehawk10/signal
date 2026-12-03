# Evidence packet specification

Schema: `EvidencePacketSchema` in `packages/domain/src/phase4/evidence-packet.ts`.

## Required conceptual fields

| Field | Purpose |
| --- | --- |
| `eventId` / optional `durableEventKey` | Stable event identity |
| `researchObjectives` | What the orchestrator sought |
| `queriesExecuted` | Audit trail of searches |
| `documents` | Source docs with class + independence |
| `excerpts` | Quoted spans with source + location |
| Supporting / conflicting evidence | Explicit separation |
| `historicalContext` / `statistics` | Context + as-of dating |
| `unresolvedQuestions` | Honest gaps |
| `sufficiency` | sufficient · partial · insufficient · degraded |
| `coverageLabel` | fully_researched · partial_research · discovery_only · fixture |
| Cost + latency + cacheHit | Research economics |

## Rules

- Every excerpt retains `sourceDocumentId` (+ location when available)
- Analysis models consume packets, not headline dumps
- Empty/degraded packets use `emptyEvidencePacket()` — never invent evidence
- Persistence: `evidence_packets` table (additive)

## Population (Agent 2)

`buildEvidencePacket()` in `packages/llm/src/research/packet.ts`:

- Maps search results → documents + excerpts (source id + `location` when available)
- Classifies primary vs secondary (gov hosts / fixture metadata)
- Flags syndicate fingerprints (not independent corroboration)
- **Conflict requires textual disagreement markers** — counterevidence query intent alone is not enough (objectives still recorded in `queriesExecuted`)
- Conservative sufficiency: retrieval alone never yields `sufficient` / `fully_researched` (coverage ≠ verification)
- `fixture` coverage label for explicit CI corpus only
- Never invents evidence; empty path uses `emptyEvidencePacket()` semantics

Persistence: `EvidencePacketStore` (memory for tests; DB `evidence_packets` ready — Agent 5 tip wires Drizzle).

## Owner notes

- Agent 2: populate + cache — **done** in this PR
- Agent 4: consume for synthesis / primary interpretation
- Agent 5: schema + verification against packet
