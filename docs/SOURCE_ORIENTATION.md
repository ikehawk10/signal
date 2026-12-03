# Source orientation (editorial lean)

**Policy:** Political lean is **not** a proxy for factual reliability. Signal only attaches a lean when documentation exists in code (`lookupSourceLean` → `documented: true`). Otherwise lean is **`unknown`**.

## How lean is applied

| Case | Result |
| --- | --- |
| Publisher matches a documented entry | `lean` set + `documented: true` + short evidence note |
| Insufficient / contested evidence (e.g. Al Jazeera) | `lean=unknown`, `documented: false`, empty evidence |
| Unknown / new outlet | `lean=unknown`, `documented: false` |

Implementation: `packages/domain/src/media-intelligence.ts`  
Registry publisher labels: `packages/news/src/registry.ts` (`publisher` field)

## Documented entries (Phase 3)

Approximate, contestable chart-style classifications used for orientation diversity — **not** truth scores:

| Publisher | Lean |
| --- | --- |
| Reuters | center *(feed currently disabled — see ADR 003)* |
| Associated Press | center |
| NPR | center_left |
| BBC | center |
| The Guardian | center_left |
| New York Times | center_left |
| Washington Post | center_left |
| Wall Street Journal | center_right |
| Fox News | center_right |
| Sky News | center |
| Bloomberg | center |
| Ars Technica | center_left |
| TechCrunch | center |
| NASA | center |
| Al Jazeera | **unknown** (intentionally undocumented) |
| Federal Reserve, WHO, NASA, MIT News, OpenAI, Google, ScienceDaily, Good News Network | **unknown** unless/until documented |

Primary/vendor sources are especially kept `unknown` when the question is political lean rather than institutional role.

## Product rules

1. Never fabricate a lean to “balance” an edition.
2. Evals require `lean === unknown || documented` (`packages/evals`).
3. Consumer UI may show lean indicators; reliability copy must stay visible.
4. Live outlet quality is founder-validated; agent environments do not claim live RSS success rates.
