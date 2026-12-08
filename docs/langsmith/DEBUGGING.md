# Inspecting failed agent executions in LangSmith

## What a useful failure trace contains

For a V2 investigative failure you should see, under one `edition` → `story` → `investigative_agent_run`:

1. **`director_decision`** — turn, model/provider metadata, latency when model I/O export is allowed
2. **`structured_output_validation`** — Zod issue paths, safe rejected-value shape, schema/prompt versions
3. **`recovery_attempt`** — attempt count + outcome (`retry` / `held`)
4. **`publish_hold_decision`** — HOLD reason string (e.g. `llm_director_unavailable:…`)
5. Tool spans up to the failure point (`tavily_search`, `tavily_extract`, …) with observational costs

## Example: director schema rejection (live-3 class)

Symptom in Lab artifacts:

`held:llm_director_unavailable:OpenAI HTTP 400 … additionalProperties … args`

In LangSmith (once export is authorized):

1. Open project `signal-lab` (or your derived project)
2. Filter tags `investigative-agent` + `validation-failure`
3. Open the `structured_output_validation` child span
4. Read:
   - `inputs.zodIssues[].path` (e.g. `args`)
   - `inputs.rejectedValue.shape` (safe summary — not raw secrets)
   - `metadata.schemaVersion` / `promptVersion`
5. Confirm `recovery_attempt` → `held` and `publish_hold_decision` with the same reason

Goal: diagnose without another paid Lab run.

## When tracing is disabled

If `LANGSMITH_TRACING` is not `true`, Signal records a structural note (`langsmith:…`) and continues. Use Lab checkpoints / `lab-failure.json` as today.

## Redaction limits

- API keys / bearer tokens never leave the process
- Source bodies omitted unless `LANGSMITH_ALLOW_SOURCE_CONTENT=true`
- Model I/O omitted unless `LANGSMITH_ALLOW_MODEL_IO=true` (still redacted + capped)
- Payloads truncated at `LANGSMITH_MAX_PAYLOAD_CHARS`
