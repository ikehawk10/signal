# LangSmith setup guide (Signal)

Tracing is **disabled by default**. Do **not** send real Signal edition/story content to LangSmith until the founder explicitly authorizes it.

## 1. Create a LangSmith account

1. Sign up at [smith.langchain.com](https://smith.langchain.com)
2. Verify email if prompted
3. Open **Settings → API Keys** and create a key
4. Store the key in your local secrets manager / `.env` — **never commit it**

## 2. Environment variables

Add to root `.env` / `.env.local` (see also `.env.example`):

```bash
# Required to enable (both):
LANGSMITH_TRACING=true
LANGSMITH_API_KEY=lsv-...

# Project base (env suffix is derived):
LANGSMITH_PROJECT=signal

# Deployment environment → project name
# lab         → signal-lab
# development → signal-development
# production  → signal-production
SIGNAL_ENV=lab

# Optional:
# LANGSMITH_ENDPOINT=https://api.smith.langchain.com
# LANGSMITH_TIMEOUT_MS=2500
# LANGSMITH_MAX_PAYLOAD_CHARS=24000
# LANGSMITH_ALLOW_MODEL_IO=true          # redacted prompts/completions
# LANGSMITH_ALLOW_SOURCE_CONTENT=false   # keep source bodies off
# SIGNAL_GIT_COMMIT=$(git rev-parse HEAD)
```

### Rules

| Variable | Default | Notes |
| --- | --- | --- |
| `LANGSMITH_TRACING` | off | Must be `true` to enable |
| `LANGSMITH_API_KEY` | unset | Required when tracing is on |
| `LANGSMITH_PROJECT` | `signal` | Base name; env suffix appended |
| `SIGNAL_ENV` | `lab` | Separates Lab / dev / prod projects |

Presence of an API key alone **does not** enable tracing.

## 3. Install

```bash
pnpm install
# langsmith is a dependency of @signal/llm
```

## 4. Verify offline (no live export)

```bash
pnpm exec vitest run packages/llm/src/langsmith packages/evals/src/langsmith
pnpm typecheck
```

These suites use a **mocked transport** and must never call LangSmith’s API.

### Synthetic LangSmith smoke (no OpenAI / Tavily / live export)

Exact command from the repo root:

```bash
pnpm --filter @signal/llm langsmith:smoke
```

Equivalent:

```bash
pnpm exec tsx packages/llm/src/cli-langsmith-smoke.ts
```

This builds a hierarchical `edition > story > agent > tool` trace against an in-process mock transport. It does **not** call OpenAI, Tavily, or the LangSmith API. Exit `0` + `Synthetic LangSmith smoke OK` means the offline path is healthy.

## 5. Founder-authorized synthetic LIVE smoke (fabricated data only)

Exports **only fabricated** hierarchy data to LangSmith. **No OpenAI. No Tavily.** Cloud agents / CI must not run this with authorization enabled.

Exact command:

```bash
pnpm --filter @signal/llm langsmith:smoke:live
```

Required env (all three — otherwise the command **refuses** with exit `2`):

```bash
export LANGSMITH_SMOKE_AUTHORIZED=true
export LANGSMITH_TRACING=true
export LANGSMITH_API_KEY=lsv-...   # local only — never commit
```

Project: **`signal-langsmith-smoke-lab`** (base `signal-langsmith-smoke` + env suffix). Confirm fabricated runs appear there in the LangSmith UI — not under production projects.

Refusal without `LANGSMITH_SMOKE_AUTHORIZED=true` is covered by offline unit tests; do not rely on CI to perform a live export.

## 6. LLM-as-judge evals (separate switch)

Judge evaluators are **off by default** and require **both**:

```bash
SIGNAL_LANGSMITH_JUDGE_EVALS=true
SIGNAL_LANGSMITH_JUDGE_AUTHORIZED=true
```

CI never sets these. Even when authorized, a runner must be injected — Signal will not auto-dispatch paid judge inference from env alone.
