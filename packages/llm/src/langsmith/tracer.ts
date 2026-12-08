/**
 * Hierarchical Signal tracer (edition > story > investigative agent run).
 *
 * Fail-open: transport errors are swallowed; execution never awaits on
 * LangSmith health. Disabled tracers send nothing.
 */

import { randomUUID } from "node:crypto";
import {
  describeLangSmithConfig,
  getLangSmithConfig,
  type LangSmithRuntimeConfig,
} from "./config.js";
import { redactForLangSmith } from "./redact.js";
import { buildTraceMetadata, type SignalTraceMetadata } from "./metadata.js";
import {
  createLangSmithTransport,
  type LangSmithRunEvent,
  type LangSmithRunType,
  type LangSmithTransport,
  MockLangSmithTransport,
  NoopLangSmithTransport,
} from "./transport.js";

export type SpanStatus = "ok" | "error" | "hold";

export type StartSpanInput = {
  name: string;
  runType?: LangSmithRunType;
  inputs?: Record<string, unknown>;
  metadata?: SignalTraceMetadata;
  tags?: string[];
  parent?: SignalSpan | null;
};

export type EndSpanInput = {
  outputs?: Record<string, unknown>;
  error?: string;
  status?: SpanStatus;
  metadata?: SignalTraceMetadata;
};

export type SignalSpan = {
  readonly id: string;
  readonly name: string;
  readonly traceId: string;
  readonly parentId?: string;
  end(input?: EndSpanInput): Promise<void>;
  child(input: StartSpanInput): Promise<SignalSpan>;
  event(name: string, payload?: Record<string, unknown>): Promise<void>;
};

export type SignalTracer = {
  readonly enabled: boolean;
  readonly config: LangSmithRuntimeConfig;
  readonly transport: LangSmithTransport;
  startSpan(input: StartSpanInput): Promise<SignalSpan>;
  flush(): Promise<void>;
  /** Transport send failures observed (for tests / diagnostics). */
  readonly transportErrors: string[];
};

class LiveSpan implements SignalSpan {
  readonly id: string;
  readonly name: string;
  readonly traceId: string;
  readonly parentId?: string;
  private ended = false;
  private readonly startTime: string;
  private readonly runType: LangSmithRunType;
  private readonly tags: string[];
  private metadata: Record<string, unknown>;

  constructor(
    private readonly tracer: LiveTracer,
    init: {
      id: string;
      name: string;
      traceId: string;
      parentId?: string;
      runType: LangSmithRunType;
      tags: string[];
      metadata: Record<string, unknown>;
      startTime: string;
    },
  ) {
    this.id = init.id;
    this.name = init.name;
    this.traceId = init.traceId;
    this.parentId = init.parentId;
    this.runType = init.runType;
    this.tags = init.tags;
    this.metadata = init.metadata;
    this.startTime = init.startTime;
  }

  async child(input: StartSpanInput): Promise<SignalSpan> {
    return this.tracer.startSpan({ ...input, parent: this });
  }

  async event(
    name: string,
    payload?: Record<string, unknown>,
  ): Promise<void> {
    const child = await this.child({
      name,
      runType: "chain",
      inputs: payload,
      tags: ["signal-event"],
    });
    await child.end({ outputs: { recorded: true } });
  }

  async end(input?: EndSpanInput): Promise<void> {
    if (this.ended) return;
    this.ended = true;
    if (input?.metadata) {
      this.metadata = {
        ...this.metadata,
        ...buildTraceMetadata(input.metadata),
      };
    }
    const outputs = this.tracer.safePayload(input?.outputs ?? {});
    await this.tracer.emit({
      id: this.id,
      name: this.name,
      run_type: this.runType,
      trace_id: this.traceId,
      parent_run_id: this.parentId,
      start_time: this.startTime,
      end_time: new Date().toISOString(),
      outputs: outputs as Record<string, unknown>,
      error: input?.error,
      extra: {
        metadata: this.metadata,
        status: input?.status ?? (input?.error ? "error" : "ok"),
      },
      tags: this.tags,
      session_name: this.tracer.config.projectName,
      op: "patch",
    });
  }
}

class LiveTracer implements SignalTracer {
  readonly enabled: boolean;
  readonly config: LangSmithRuntimeConfig;
  readonly transport: LangSmithTransport;
  readonly transportErrors: string[] = [];
  private seq = 0;

  constructor(input: {
    config: LangSmithRuntimeConfig;
    transport: LangSmithTransport;
    enabled: boolean;
  }) {
    this.config = input.config;
    this.transport = input.transport;
    this.enabled = input.enabled;
  }

  safePayload(value: unknown): unknown {
    return redactForLangSmith(value, {
      maxPayloadChars: this.config.maxPayloadChars,
      allowSourceContent: this.config.allowSourceContentExport,
      allowModelIo: this.config.allowModelIoExport,
    });
  }

  async emit(event: LangSmithRunEvent): Promise<void> {
    if (!this.enabled) return;
    try {
      const result = await this.transport.send(event);
      if (!result.ok && result.error) {
        this.transportErrors.push(result.error);
      }
    } catch (err) {
      // Absolute fail-open — never rethrow.
      this.transportErrors.push(
        err instanceof Error ? err.message : String(err),
      );
    }
  }

  async startSpan(input: StartSpanInput): Promise<SignalSpan> {
    const id = randomUUID();
    const parent = input.parent ?? null;
    const traceId = parent?.traceId ?? id;
    const startTime = new Date().toISOString();
    this.seq += 1;
    const dotted = parent
      ? `${parent.id}.${String(this.seq).padStart(6, "0")}`
      : `${String(this.seq).padStart(6, "0")}`;
    const metadata = buildTraceMetadata({
      gitCommit: this.config.gitCommit,
      deploymentEnv: this.config.deploymentEnv,
      ...(input.metadata ?? {}),
    });
    const tags = [
      "signal",
      `env:${this.config.deploymentEnv}`,
      ...(input.tags ?? []),
    ];
    const span = new LiveSpan(this, {
      id,
      name: input.name,
      traceId,
      parentId: parent?.id,
      runType: input.runType ?? "chain",
      tags,
      metadata,
      startTime,
    });

    if (this.enabled) {
      await this.emit({
        id,
        name: input.name,
        run_type: input.runType ?? "chain",
        trace_id: traceId,
        parent_run_id: parent?.id,
        dotted_order: dotted,
        start_time: startTime,
        inputs: this.safePayload(input.inputs ?? {}) as Record<string, unknown>,
        extra: { metadata },
        tags,
        session_name: this.config.projectName,
        op: "post",
      });
    }
    return span;
  }

  async flush(): Promise<void> {
    try {
      await this.transport.flush();
    } catch {
      // fail-open
    }
  }
}

class NoopSpan implements SignalSpan {
  readonly id: string;
  readonly name: string;
  readonly traceId: string;
  readonly parentId?: string;
  constructor(name: string, parent?: SignalSpan | null) {
    this.id = randomUUID();
    this.name = name;
    this.traceId = parent?.traceId ?? this.id;
    this.parentId = parent?.id;
  }
  async end(): Promise<void> {}
  async child(input: StartSpanInput): Promise<SignalSpan> {
    return new NoopSpan(input.name, this);
  }
  async event(): Promise<void> {}
}

class NoopTracer implements SignalTracer {
  readonly enabled = false;
  readonly transportErrors: string[] = [];
  constructor(
    readonly config: LangSmithRuntimeConfig,
    readonly transport: LangSmithTransport = new NoopLangSmithTransport(),
  ) {}
  async startSpan(input: StartSpanInput): Promise<SignalSpan> {
    return new NoopSpan(input.name, input.parent);
  }
  async flush(): Promise<void> {}
}

export type CreateSignalTracerOptions = {
  config?: LangSmithRuntimeConfig;
  /** Force-enable with injected transport (tests). */
  transport?: LangSmithTransport;
  /**
   * When true with a mock/injected transport, enable tracing even if env
   * has LANGSMITH_TRACING off — tests only. Never used for live export.
   */
  forceEnableForTest?: boolean;
  apiKey?: string;
};

/**
 * Create a Signal tracer. Default: disabled (noop). Live export requires
 * LANGSMITH_TRACING=true + LANGSMITH_API_KEY, or an injected test transport
 * with forceEnableForTest.
 */
export function createSignalTracer(
  opts?: CreateSignalTracerOptions,
): SignalTracer {
  const config = opts?.config ?? getLangSmithConfig();
  if (opts?.forceEnableForTest && opts.transport) {
    return new LiveTracer({
      config: { ...config, tracingEnabled: true },
      transport: opts.transport,
      enabled: true,
    });
  }
  if (!config.tracingEnabled && !opts?.forceEnableForTest) {
    return new NoopTracer(config, opts?.transport ?? new NoopLangSmithTransport());
  }
  const transport = createLangSmithTransport({
    cfg: config,
    transport: opts?.transport,
    apiKey: opts?.apiKey,
  });
  if (transport.kind === "noop") {
    return new NoopTracer(config, transport);
  }
  return new LiveTracer({ config, transport, enabled: true });
}

/** Resolve tracer from options or env; never throws. */
export function resolveSignalTracer(
  explicit?: SignalTracer | null,
): SignalTracer {
  if (explicit) return explicit;
  try {
    return createSignalTracer();
  } catch {
    return new NoopTracer(getLangSmithConfig());
  }
}

export function tracerStatus(tracer: SignalTracer): Record<string, unknown> {
  return {
    ...describeLangSmithConfig(tracer.config),
    transportKind: tracer.transport.kind,
    transportErrorCount: tracer.transportErrors.length,
  };
}

export { MockLangSmithTransport, NoopLangSmithTransport };
