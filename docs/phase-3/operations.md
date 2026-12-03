# Phase 3 — Operational reliability audit

| Area | Finding | Status |
| --- | --- | --- |
| Durable jobs | DB `jobs` table + pipeline run records; single-user local trigger via `/api/pipeline` | Partial — no distributed queue |
| Pipeline idempotency | Edition keyed by user/date/mode; version increments; prior current archived | Verified (fixture) |
| Partial failure recovery | Per-feed health; AI failure labeled; no silent fill | Verified (unit + fixture) |
| Concurrent edition generation | Soft guard via token; not multi-writer safe for multi-user | Deferred (solo product) |
| Migration ordering | Phase 2 fix (#7): columns before indexes; idempotent SQL | Verified |
| Edition versioning | `version` + `is_current`; item snapshots on rebuild | Verified |
| Narrative integrity | Tables exist; Agent 4 adds memory logic | Partial pending merge |
| Cache behavior | LLM cache fingerprints provider/model/prompt/sources; validate-then-cache | Verified (unit) |
| Source outages | Empty RSS → health fail; consumer paraphrase | Verified (unit; Reuters 404 live-probed) |
| Model outages | Failed AI → labeled; no silent heuristic unless explicit env | Verified (unit) |
| Timeout / retry | RSS retries/backoff; Ollama timeouts/retries in config | Verified (code) |
| Cost controls | Soft ledger + OpenAI auth gate; Ollama default local | Verified |
| Logging / diagnostics | DevPanel + progress API; not consumer banner | Verified |

## PGlite vs production Postgres

| | PGlite (default) | Managed Postgres |
| --- | --- | --- |
| Fit | Zero-config solo demo | Multi-device / backup / prod |
| Schema | Same Drizzle definitions | Same |
| Cutover | Set `DATABASE_URL` / Postgres client path when introduced | **Deferred** until multi-device or durability needs |
| Risk of reset | Avoid; migrations idempotent | Use forward migrations only |

**Recommendation:** Keep PGlite for single-user development. Do not introduce Redis/Kafka/vector DB. Production path = same schema on managed Postgres + worker process; no rewrite.

## Residual ops risks

- No distributed lock around concurrent `POST /api/pipeline`
- DNS rebinding SSRF residual (see security doc)
- Live Reuters replacement still Agent 1
