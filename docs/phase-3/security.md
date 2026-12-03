# Phase 3 — Security review

Builds on [../THREAT_MODEL.md](../THREAT_MODEL.md). Status as of Agent 5 review (2026-12-02).

| Risk | Control | Status |
| --- | --- | --- |
| SSRF in source fetching | Registry allowlist + `assertSafeOutboundUrl` | Verified |
| Redirect validation | Check `res.url` after fetch | Partial — no DNS pin |
| Untrusted article content | `sanitizeUntrustedText` / `wrapUntrustedContext` | Verified |
| Prompt injection | Filters + eval cases + untrusted fences | Verified (fixture) |
| XSS | React text nodes; no `dangerouslySetInnerHTML` on publisher text | Verified |
| Secret handling | Server/worker env only; `.env.example` | Verified |
| Authorization | Solo local; pipeline token required outside dev | Partial for multi-user |
| Personal information | Local prefs/history; no analytics SDK | Partial |
| External model minimization | Snippets/titles only; no full scrape | Verified |
| Accidental paid inference | Explicit `SIGNAL_LLM_PROVIDER=openai` + key | Verified |
| Local Ollama exposure | Docs forbid public bind; agents cannot reach founder localhost | Blocked for remote validation |

## Rules of engagement

1. Treat every publisher string as hostile input.
2. Keep the product private — no public deploy without approval.
3. Never claim remote CI validates founder Ollama.
4. Do not store or ship API keys in the client bundle.

## Residual

- DNS rebinding / TOCTOU on redirects
- Single-user auth is not tenant isolation
- Heuristic path can over-paraphrase — must stay labeled DEGRADED
