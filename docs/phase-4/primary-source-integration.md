# Primary-source integration (Agent 4)

Consume `EvidencePacket` documents with `sourceClass: primary`. Improve story exploration, Horizon, Following, Discovery with evidence-backed synthesis.

## Connector framework (§17)

Canonical module: `packages/domain/src/primary-sources.ts`.

| Connector | Domain | Endpoint class | CI mode |
| --- | --- | --- | --- |
| Federal Reserve press RSS | economics | Free public RSS | Fixture + optional live (`SIGNAL_PRIMARY_LIVE=1`) |
| SEC EDGAR Atom | business | Free public Atom | Fixture + optional live |
| arXiv API (cs.AI) | technology_ai | Free, no API key | Fixture + optional live |
| Congress.gov bills RSS | politics_policy | Free public RSS | Fixture + optional live |

**Hard rules**

- Prefer a few solid integrations over many stubs.
- Primary sources evidence what authors published/stated — **not** automatic proof of every claim.
- No paid APIs from agents. Adapters refuse `allowPaid: true`.
- Live fetches never invent fills; on failure, return empty + explicit `LIVE_*` / `CONNECTOR_FAILED` warnings — **no fixture substitute**.
- Live editions never attach fixture primary docs; fixture connectors run only on fixture/demo editions (or when explicitly requested).
- Implements `DiscoveryAdapter` with `kind: "primary_connector"` for Agent 1 coordination without rewriting ingest adapters.

```ts
import {
  discoverAllPrimary,
  createPrimaryConnectorAdapter,
  candidateToPrimaryDocument,
  interpretPrimaryDocument,
} from "@signal/domain";
```

## Layered story analysis (§18)

Additive `StoryAnalysis.layers` + `projectStoryLayers()` / `withProjectedLayers()` in `packages/domain/src/story-layers.ts`:

1. Development  
2. Significance  
3. Context  
4. Evidence  
5. Disagreement  
6. Implications  
7. What to watch  
8. Personal relevance (only when genuine preference/professional overlap)

Briefing stays concise (three top fields). Deeper layers use progressive disclosure on the story page.

Packet enrichment: `enrichAnalysisFromPacket()` in `packet-synthesis.ts` (wires `runClaimVerificationWorkflow` when a usable packet exists).

## Horizon (§19)

- Reuses eligibility / entry builders in `horizon.ts`.
- `filterFabricatedHorizonForecasts` + grounded forecast filtering in `buildHorizonEntry`.
- Expert attribution requires `sourceUrl` or `publisher` — never invent experts/forecasts/probabilities.
- **Empty Horizon > fabricated intelligence.**

## Following (§20)

`assessFollowingFromPacket()` combines durable narrative knowledge with packet support/conflict lines. Quiet repetitive coverage; preserve history.

## Discovery (§21)

`scoreDiscoveryWorldview()` + selection blend prefer constructive / scientific / overlooked items and demote alarming clickbait. Same evidence standards as other experiences.

## Conversational exploration (§22)

`planChatEvidenceAnswer()` + packet-aware `chatAboutStory`:

- Answer from packet when sufficient/partial.
- Else analysis-only, or bounded research under `chat` stage budget when `SIGNAL_CHAT_RESEARCH=1`.
- Paid chat/search remains disabled by default (`chatLimitUsd: 0`).
- Chat route loads latest `evidence_packets` row for the cluster when present.
- Preserve chat history via existing `windowChatHistory` caps.

## Media intelligence separation

`separateMediaIntelligence()` keeps distinct:

- documented publisher orientation  
- observable framing  
- factual disagreement  
- evidence quality  

Avoid inferring journalist intent. Orientation ≠ reliability ≠ framing.

## Status

**Implemented (Agent 4)** — connector framework + fixtures, layered projection, packet synthesis helpers, Horizon/Following/Discovery honesty gates, packet-aware chat planning, story UX progressive disclosure.

**Blocked / deferred**

- Live primary smoke against production network (founder opt-in `SIGNAL_PRIMARY_LIVE=1`)
- Rich packets depend on Agent 2 research population
- Tip integration may wire connectors into `pipeline.ts` (Agent 5)
