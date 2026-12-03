# Privacy — personalization & memory (Phase 3 Agent 4)

## What is retained (local by default)

| Data | Where | Why | How to remove |
| --- | --- | --- | --- |
| Explicit preferences (categories, depth, geo, professional, muted, balance, discovery, follows) | `users.settings_json` | Shape briefing/Following without engagement hacks | Edit Preferences; clear fields and save |
| Inferred interests from feedback | `users.settings_json.inferredInterests` | Soft, inspectable hints from “more/less like this” | Remove one or **Clear all inferred interests** |
| Feedback ledger | `preference_feedback` | Audit trail of preference updates | DB row delete / future clear control |
| Durable narratives + timeline | `narratives`, `narrative_events` | Continuity across cluster rebuilds | Unfollow; delete narrative rows |
| Story chats | `story_chats`, `chat_messages` | Grounded exploration history bound to narrative/stable key | **Clear conversation history** on story page |
| In-app notifications | `notifications` | Meaningful-update history | Mark read; delete rows |

## What is never inferred

Signal does **not** infer or store sensitive personal characteristics (race, ethnicity, religion, sexuality, health diagnoses, precise home address, government IDs, etc.). Feedback labels matching a sensitive pattern are refused.

## External model providers

- Profile fields are **not** sent to external providers unless `privacy.sendProfileToExternalModels` is explicitly enabled.
- Publisher snippets remain untrusted context (existing scrubbing) and are separate from the user profile.
- Local Ollama paths do not require sharing a personal profile.

## Engagement non-goals

Personalization does **not** optimize for clicks, outrage, time-on-site, or infinite scroll. Globally consequential news remains eligible via the consequence floor.

## Migrations

Phase 3 personalization columns/tables are additive and idempotent (`phase3_personalization` migration step). Existing user data is preserved; founder databases are not reset by this work.
