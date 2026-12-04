"use client";

import { useEffect, useState } from "react";

interface LlmStatusPayload {
  provider: string;
  model: string;
  openaiAuthorized: boolean;
  openaiReasoningEffort?: string;
  allowHeuristicFallback: boolean;
  connectivity: {
    ok: boolean;
    modelAvailable?: boolean;
    error?: string;
    latencyMs?: number;
  };
  progress: {
    status: string;
    phase: string;
    message: string;
    current?: number;
    total?: number;
    provider?: string;
    model?: string;
    cacheHits?: number;
    validationFailures?: number;
    inferenceMs?: number;
    lastError?: string;
    updatedAt: string;
  } | null;
  usage?: {
    spentUsd: number;
    remainingUsd: number;
    limitUsd: number;
    inputTokens: number;
    cachedInputTokens: number;
    outputTokens: number;
    reasoningTokens: number;
    cacheSavingsUsd: number;
    validationFailures: number;
  };
}

export function LlmStatus() {
  const [data, setData] = useState<LlmStatusPayload | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const res = await fetch("/api/progress", { cache: "no-store" });
        if (!res.ok) return;
        const json = (await res.json()) as LlmStatusPayload;
        if (!cancelled) setData(json);
      } catch {
        /* ignore transient fetch errors */
      }
    }
    load();
    const id = setInterval(load, 2500);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, []);

  if (!data) {
    return (
      <div style={{ marginTop: "0.55rem" }}>
        <div className="kicker">LLM / progress</div>
        <code>loading…</code>
      </div>
    );
  }

  const p = data.progress;
  const running = p?.status === "running";
  const degraded =
    data.provider === "heuristic" ||
    (data.provider === "ollama" && !data.connectivity.ok) ||
    (data.provider === "ollama" && data.connectivity.modelAvailable === false);

  return (
    <div style={{ marginTop: "0.55rem" }}>
      <div className="kicker">LLM / progress</div>
      <ul style={{ margin: "0.35rem 0 0", paddingLeft: "1.1rem" }}>
        <li>
          Runtime now <code>{data.provider}</code> · model{" "}
          <code>{data.model}</code>
          {degraded ? " · DEGRADED connectivity" : ""}
          {" · "}
          <span className="muted">
            (may differ from the provider that generated the published edition)
          </span>
        </li>
        <li>
          Connectivity{" "}
          <code>
            {data.provider === "ollama"
              ? data.connectivity.ok && data.connectivity.modelAvailable
                ? `ok (${data.connectivity.latencyMs ?? "?"}ms)`
                : data.connectivity.error ?? "unavailable"
              : data.provider === "openai"
                ? data.openaiAuthorized
                  ? `authorized${data.openaiReasoningEffort ? ` · effort=${data.openaiReasoningEffort}` : ""}`
                  : "not authorized"
                : "heuristic (no model)"}
          </code>
        </li>
        {data.usage && data.provider === "openai" ? (
          <li>
            Spend ~$<code>{data.usage.spentUsd.toFixed(4)}</code> · remaining ~$
            <code>{data.usage.remainingUsd.toFixed(4)}</code> / $
            <code>{data.usage.limitUsd}</code>
            {data.usage.cacheSavingsUsd > 0 ? (
              <>
                {" "}
                · cache save ~$
                <code>{data.usage.cacheSavingsUsd.toFixed(4)}</code>
              </>
            ) : null}
          </li>
        ) : null}
        {p ? (
          <>
            <li>
              Progress <code>{p.status}</code> · <code>{p.phase}</code>
              {typeof p.current === "number" && typeof p.total === "number"
                ? ` · ${p.current}/${p.total}`
                : ""}
              {running ? " · generating (prior edition stays readable)" : ""}
            </li>
            <li>
              <code>{p.message}</code>
            </li>
            <li>
              Cache hits <code>{p.cacheHits ?? "—"}</code> · validation failures{" "}
              <code>{p.validationFailures ?? "—"}</code> · inference{" "}
              <code>{p.inferenceMs != null ? `${p.inferenceMs}ms` : "—"}</code>
            </li>
            {p.lastError ? (
              <li>
                Last error: <code>{p.lastError}</code>
              </li>
            ) : null}
          </>
        ) : (
          <li>
            Progress: <code>none yet — run pipeline</code>
          </li>
        )}
        <li>
          Heuristic fallback{" "}
          <code>{data.allowHeuristicFallback ? "allowed" : "disabled"}</code>
        </li>
      </ul>
    </div>
  );
}
