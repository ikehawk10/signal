# Phase 4 — Security and threat model

Extends [../THREAT_MODEL.md](../THREAT_MODEL.md). All retrieved content is **untrusted data**.

## Controls

| Threat | Control | Status |
| --- | --- | --- |
| Prompt injection in docs | `sanitizeUntrustedText` / `wrapRetrievedDocument`; hard rules | Verified (unit) |
| SSRF / private network | `assertSafeOutboundUrl` + `gateRetrievalUrl` | Verified (unit) |
| Unsafe redirects | Policy `maxRedirects`; fetchers must enforce | Partial (contract) |
| Oversized responses | `maxResponseBytes` policy | Partial (contract) |
| Script injection | Strip scripts; never `dangerouslySetInnerHTML` from sources | Partial |
| Credential exposure | Server/worker env only; never commit keys | Verified (process) |
| Unbounded research loops | `ResearchBounds` + job iteration caps | Implemented (schema) |
| Unauthorized paid inference | Explicit `SIGNAL_LLM_PROVIDER=openai` + key + $10 ledger | Verified (Phase 3.1) |
| Unauthorized paid search | `searchEnabled` default false; separate budget | Implemented (contract) |
| Budget override via content | Hard rule: documents cannot raise limits | Verified (policy text + sanitize) |
| Prohibited retrieval | Registry `retrievalPermission=prohibited` refuse | Stub (Agent 1 wire) |

## Publisher permissions

Unknown permissions remain **unknown**. Do not assume public HTML ⇒ licensed for AI processing or redistribution. Document retention per source (`retention_policy`).

## Residual risks

- Concurrent multi-process ledger races (soft cap) — documented Phase 3.1
- Live redirect/size enforcement depends on Agent 1/2 fetchers
- Semantic injection that survives lexical filters — defense in depth + human review
