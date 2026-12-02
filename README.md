# Signal

**Personalized AI news intelligence** — maximize informedness while minimizing time, sensationalism, anxiety, and media manipulation.

Signal is not an engagement-optimized feed. It helps you understand what is happening, why it matters, how it affects you, and where uncertainty or competing perspectives exist.

> **Status:** Architecture and product proposal only. No application features have been implemented yet. See the open draft PR for review.

## Documents (proposal for review)

| Doc | Purpose |
| --- | --- |
| [docs/PRODUCT_VISION.md](docs/PRODUCT_VISION.md) | Vision, principles, MVP scope (in/out) |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Stack, system design, data model, pipeline, providers & costs |
| [docs/EVALUATION_STRATEGY.md](docs/EVALUATION_STRATEGY.md) | Factual accuracy, citation integrity, summary quality |
| [docs/ROADMAP.md](docs/ROADMAP.md) | Phased implementation plan with acceptance criteria |
| [docs/DECISIONS.md](docs/DECISIONS.md) | Open decisions, deferred choices, assumption challenges |

## Confirmed product intent (from product owner)

- Informedness over engagement
- Personalized briefings with configurable interests and depth
- Multi-source ingestion, clustering/dedup, cited summaries
- Cross-source comparison and framing awareness
- Explicit separation of facts vs interpretations vs speculation
- Long-term: conversational exploration, audio/voice, persistent prefs/history, automated quality evals

## Recommended starting stack

**TypeScript · React · Next.js · Node.js · PostgreSQL**

Rationale and alternatives are in [ARCHITECTURE.md](docs/ARCHITECTURE.md). Patterns are introduced only when justified by a concrete need.

## Engineering priorities

Simplicity, maintainability, reliability, testability, security, and cost efficiency. Real daily-use product *and* portfolio artifact. Avoid premature scaling.

## How to review this proposal

1. Read Product Vision → Architecture → Roadmap.
2. Check Evaluation Strategy against the quality bar you care about.
3. Sign off (or revise) the open items in Decisions before any implementation.

---

*Proposal draft — intended for collaborative review, not a locked plan.*
