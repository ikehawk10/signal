#!/usr/bin/env bash
# Founder-side Phase 3 validation (MacBook / local Ollama + optional live RSS).
# Remote CI does NOT prove local model quality. Run this on the founder machine only.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

echo "== Signal Phase 3 founder validation =="
echo "Host: $(uname -s) $(uname -m)"
echo "Time: $(date -u +%Y-%m-%dT%H:%M:%SZ) (machine UTC; convert to your zone)"

echo ""
echo "-- 1. Install / typecheck / unit / fixture evals --"
pnpm install
pnpm typecheck
pnpm test
pnpm eval

echo ""
echo "-- 2. Ollama doctor + smoke (requires local Ollama + qwen3:4b) --"
if ! curl -sf --max-time 2 "${OLLAMA_BASE_URL:-http://localhost:11434}/api/tags" >/dev/null; then
  echo "BLOCKED: Ollama not reachable at ${OLLAMA_BASE_URL:-http://localhost:11434}"
  echo "Start ollama serve and ensure qwen3:4b is pulled, then re-run."
  exit 2
fi

export SIGNAL_LLM_PROVIDER=ollama
pnpm llm:doctor
pnpm llm:smoke

echo ""
echo "-- 3. Optional live RSS + briefing (explicit allow) --"
read -r -p "Run live RSS pipeline? [y/N] " ans
if [[ "${ans:-}" =~ ^[Yy]$ ]]; then
  SIGNAL_ALLOW_LIVE_RSS=true SIGNAL_DATA_MODE=live pnpm pipeline
  echo "Open http://localhost:3000/briefing — confirm calm banner + DevPanel diagnostics."
fi

echo ""
echo "-- 4. Optional live Ollama eval suite --"
read -r -p "Run pnpm eval:ollama? [y/N] " ans2
if [[ "${ans2:-}" =~ ^[Yy]$ ]]; then
  pnpm eval:ollama
fi

echo ""
echo "-- 5. Human rubric (record scores offline) --"
echo "Use docs/PHASE_2_1.md + docs/phase-3/evaluation.md rubrics."
echo "Do not paste invented metrics into the repo."
echo "Done."
