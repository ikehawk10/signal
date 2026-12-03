# P4-03 — Claim verification classes

| | |
| --- | --- |
| **Status** | Accepted (Phase 4 Agent 5) |
| **Date** | 2026-12-03 |
| **Context** | Citation URLs and keyword overlap were being over-read as truth. |
| **Decision** | Classify claims as directly_supported, attributed_statement, disputed, analytical_interpretation, forecast, or unsupported. Deterministic verification first; semantic review only for material/high-risk. Automated verification is not a truth guarantee. Material unsupported claims must be removed, rewritten with uncertainty, or flagged. |
| **Consequences** | Stricter editorial honesty; more flagged/degraded copy when evidence is thin. |
