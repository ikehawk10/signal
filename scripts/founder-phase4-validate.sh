#!/usr/bin/env bash
# Founder-side Phase 4 validation.
# Agents must NOT run paid sections. Remote CI does not prove live research quality.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

echo "== Signal Phase 4 founder validation =="
echo "Host: $(uname -s) $(uname -m)"
echo "Time: $(date -u +%Y-%m-%dT%H:%M:%SZ) (machine UTC; convert to America/Chicago)"

echo ""
echo "-- 1. Install / migrate / typecheck / unit / fixture evals --"
pnpm install
pnpm db:migrate
pnpm typecheck
pnpm test
pnpm eval

echo ""
echo "-- 2. Fixture pipeline (no paid APIs) --"
pnpm pipeline:fixture

echo ""
echo "-- 3. Optional Ollama (local, \$0 API) --"
if [[ "${SIGNAL_FOUNDER_OLLAMA:-}" == "1" ]]; then
  if ! curl -sf --max-time 2 "${OLLAMA_BASE_URL:-http://localhost:11434}/api/tags" >/dev/null; then
    echo "BLOCKED: Ollama not reachable"
    exit 2
  fi
  export SIGNAL_LLM_PROVIDER=ollama
  pnpm llm:doctor
  pnpm llm:smoke
else
  echo "Skipped (set SIGNAL_FOUNDER_OLLAMA=1 to enable)"
fi

echo ""
echo "-- 4. Optional OpenAI commercial (SPENDS inference budget) --"
if [[ "${SIGNAL_FOUNDER_OPENAI:-}" == "1" ]]; then
  pnpm llm:doctor -- --openai
  pnpm llm:smoke:openai
else
  echo "Skipped (set SIGNAL_FOUNDER_OPENAI=1 explicitly — agents must never set this)"
fi

echo ""
echo "-- 5. Optional paid search (SEPARATE budget; default disabled) --"
if [[ "${SIGNAL_FOUNDER_PAID_SEARCH:-}" == "1" ]]; then
  echo "Ensure SIGNAL_SEARCH_ENABLED=true and SIGNAL_SEARCH_SPENDING_LIMIT_USD are set."
  echo "Run Agent 2 research smoke once wired."
else
  echo "Skipped (paid search opt-in only)"
fi

echo ""
echo "-- 6. Human rubric --"
echo "Use docs/phase-4/evaluation-methodology.md + phase-3-1-vs-phase-4.md"
echo "Do not paste invented live metrics into the repo."
echo "Done."
