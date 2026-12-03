# P4-02 — Staged cost accounting

| | |
| --- | --- |
| **Status** | Accepted (Phase 4 Agent 5) |
| **Date** | 2026-12-03 |
| **Context** | Inference $10 experiment must not be silently spent by search/research. Free tiers are not unlimited. |
| **Decision** | Track spend by stage: discovery, search, retrieval, embeddings, inference, verification, chat. Keep inference limit at $10 unless founder raises it. Search/research require explicit opt-in and separate limits (default $0 / disabled). Append-only `cost_stage_ledger`; never delete usage history. Fix misleading gpt-4o-mini cost labels. |
| **Consequences** | More env flags; clearer refuse paths for unauthorized paid calls. |
