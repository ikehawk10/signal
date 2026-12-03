# Threat model — Signal Phase 2

## Assets

- User preferences / followed narratives (local single-user)
- Edition history and analyses
- API keys (`OPENAI_API_KEY`, pipeline token)
- Outbound network (RSS / LLM)

## Trust boundaries

| Boundary | Trust |
| --- | --- |
| Publisher RSS / snippets | **Untrusted** |
| Fixture corpus | Trusted demo data, labeled |
| LLM responses | Untrusted until Zod + citation grounding |
| Browser client | Must not receive secrets |

## Threats & mitigations

| Threat | Mitigation | Status |
| --- | --- | --- |
| Prompt injection via article text | `sanitizeUntrustedText`, UNTRUSTED wrappers, eval case | verified |
| Fabricated citations | Allowlist filter; fact→unknown downgrade | verified |
| SSRF via feed URL | Registry allowlist + `assertSafeOutboundUrl` (localhost, RFC1918, link-local, metadata) | verified |
| XSS from snippets | React text escaping; no `dangerouslySetInnerHTML` on publisher text | verified |
| Secrets in client bundle | Keys only in worker/server routes; `.env.example` documents | verified |
| Ungated pipeline in prod | `SIGNAL_PIPELINE_TOKEN` required when not development | verified |
| Paywall / full-text abuse | Coverage forced to excerpt/headline; never scrape full body | verified |
| LLM cost abuse | Soft spending limit + pre-dispatch reservation; persistent usage ledger; fail-closed on corrupt ledger; explicit `SIGNAL_LLM_PROVIDER=openai` required (key alone insufficient); test resets gated out of production CLIs. Local JSON is **not** a multi-process hard cap. | verified (mocked) |
| Chat jailbreak | Same grounding rules; answers from stored analysis + sources | verified (heuristic path) |
| Push spam | No push infra; abstraction records deferred intents only | n/a |

## Phase 4 extensions

See [phase-4/security-threat-model.md](phase-4/security-threat-model.md) for research retrieval, staged budgets, unbounded-loop caps, and retrieved-content hard rules. Inference $10 experiment budget preserved; paid search is a separate opt-in envelope.

## Residual risks

- RSS redirect SSRF is best-effort (checks `res.url`); DNS rebinding not fully solved without a resolver pin
- Single-user local auth is not multi-tenant isolation
- Heuristic analysis can over-confidently paraphrase snippets — labeled DEGRADED
- Concurrent research jobs can race the soft JSON inference ledger (unchanged Phase 3.1 limitation)

## Review note

Independent self-review performed by Phase 2 lead after implementation. No paid red-team. Public deploy remains blocked.
