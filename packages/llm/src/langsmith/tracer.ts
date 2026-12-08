/**
 * Hierarchical Signal tracer (edition > story > investigative agent run).
 *
 * Fail-open: transport errors are swallowed. Delivery is bounded and
 * asynchronous — startSpan/end return without waiting on LangSmith I/O.
 * Callers that need delivery confirmation (tests, process exit) use flush()
 * with a hard timeout so outages cannot consume the agent execution budget.
 */

import { randomUUID } from "node:crypto";
import {
  describeLangSmithConfig,
  getLangSmithConfig,
  type LangSmithRuntimeConfig,
} from "./config.js";
import { buildSdkDottedOrder } from "./dotted-order.js";
import { redactErrorMessage, redactForLangSmith } from "./redact.js";
import { buildTraceMetadata, type SignalTraceMetadata } from "./metadata.js";
import {
  createLangSmithTransport,
  type LangSmithRunEvent,
  type LangSmithRunType,
  type LangSmithTransport,
  MockLangSmithTransport,
  NoopLangSmithTransport,
} from "./transport.js";

/** Soft cap on in-flight/queued emits — overflow drops (fail-open). */
const DEFAULT_MAX_QUEUED = 64;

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
  /** LangSmith SDK dotted_order (undefined on noop spans). */
  readonly dottedOrder?: string;
  end(input?: EndSpanInput): Promise<void>;
  child(input: StartSpanInput): Promise<SignalSpan>;
  event(name: string, payload?: Record<string, unknown>): Promise<void>;
};

export type SignalTracer = {
  readonly enabled: boolean;
  readonly config: LangSmithRuntimeConfig;
  readonly transport: LangSmithTransport;
  startSpan(input: StartSpanInput): Promise<SignalSpan>;
  /**
   * Wait for queued delivery up to timeoutMs (default: config.timeoutMs).
   * Never throws; returns when drained or deadline hits.
   */
  flush(timeoutMs?: number): Promise<void>;
  /** Transport send failures observed (for tests / diagnostics). */
  readonly transportErrors: string[];
  /** Queued emits not yet completed (tests / diagnostics). */
  readonly pendingEmits: number;
};

class LiveSpan implements SignalSpan {
  readonly id: string;
  readonly name: string;
  readonly traceId: string;
  readonly parentId?: string;
  readonly dottedOrder: string;
  /** Mirrors RunTree.child_execution_order for sibling ordering. */
  childExecutionOrder = 1;
  private ended = false;
  private readonly startTime: string;
  private readonly startTimeMs: number;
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
      dottedOrder: string;
      runType: LangSmithRunType;
      tags: string[];
      metadata: Record<string, unknown>;
      startTime: string;
      startTimeMs: number;
    },
  ) {
    this.id = init.id;
    this.name = init.name;
    this.traceId = init.traceId;
    this.parentId = init.parentId;
    this.dottedOrder = init.dottedOrder;
    this.runType = init.runType;
    this.tags = init.tags;
    this.metadata = init.metadata;
    this.startTime = init.startTime;
    this.startTimeMs = init.startTimeMs;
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
    // Schedule only — do not await LangSmith delivery on the agent path.
    this.tracer.scheduleEmit({
      id: this.id,
      name: this.name,
      run_type: this.runType,
      trace_id: this.traceId,
      parent_run_id: this.parentId,
      dotted_order: this.dottedOrder,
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
  private sendQueue: Promise<void> = Promise.resolve();
  private queued = 0;
  private readonly maxQueued: number;

  constructor(input: {
    config: LangSmithRuntimeConfig;
    transport: LangSmithTransport;
    enabled: boolean;
    maxQueued?: number;
  }) {
    this.config = input.config;
    this.transport = input.transport;
    this.enabled = input.enabled;
    this.maxQueued = input.maxQueued ?? DEFAULT_MAX_QUEUED;
  }

  get pendingEmits(): number {
    return this.queued;
  }

  safePayload(value: unknown): unknown {
    return redactForLangSmith(value, {
      maxPayloadChars: this.config.maxPayloadChars,
      allowSourceContent: this.config.allowSourceContentExport,
      allowModelIo: this.config.allowModelIoExport,
    });
  }

  /** Prepare every exported field (inputs/outputs/error/extra/metadata). */
  prepareEvent(event: LangSmithRunEvent): LangSmithRunEvent {
    const redactedExtra = event.extra
      ? (this.safePayload(event.extra) as Record<string, unknown>)
      : undefined;
    return {
      ...event,
      inputs: event.inputs
        ? (this.safePayload(event.inputs) as Record<string, unknown>)
        : event.inputs,
      outputs: event.outputs
        ? (this.safePayload(event.outputs) as Record<string, unknown>)
        : event.outputs,
      error: redactErrorMessage(event.error, undefined, {
        allowSourceContent: this.config.allowSourceContentExport,
      }),
      extra: redactedExtra,
    };
  }

  /**
   * Enqueue a send without awaiting it. Ordering is preserved per tracer.
   * Overflow drops the event (fail-open) so a stuck backend cannot grow memory.
   */
  scheduleEmit(event: LangSmithRunEvent): void {
    if (!this.enabled) return;
    if (this.queued >= this.maxQueued) {
      this.transportErrors.push("langsmith_queue_overflow_dropped");
      return;
    }
    const prepared = this.prepareEvent(event);
    this.queued += 1;
    this.sendQueue = this.sendQueue
      .then(async () => {
        try {
          const result = await this.transport.send(prepared);
          if (!result.ok && result.error) {
            this.transportErrors.push(result.error);
          }
        } catch (err) {
          this.transportErrors.push(
            err instanceof Error ? err.message : String(err),
          );
        }
      })
      .catch((err) => {
        this.transportErrors.push(
          err instanceof Error ? err.message : String(err),
        );
      })
      .finally(() => {
        this.queued = Math.max(0, this.queued - 1);
      });
  }

  async startSpan(input: StartSpanInput): Promise<SignalSpan> {
    const id = randomUUID();
    const parent = input.parent ?? null;
    const parentLive = parent instanceof LiveSpan ? parent : null;
    const traceId = parent?.traceId ?? id;
    const startTimeMs = Date.now();
    const startTime = new Date(startTimeMs).toISOString();
    // Match RunTree.createChild: bump parent's child_execution_order, use as
    // this span's execution_order for convertToDottedOrderFormat.
    let executionOrder = 1;
    if (parentLive) {
      parentLive.childExecutionOrder += 1;
      executionOrder = parentLive.childExecutionOrder;
    }
    const dotted = buildSdkDottedOrder({
      startTime: startTimeMs,
      runId: id,
      executionOrder,
      parentDottedOrder: parentLive?.dottedOrder ?? parent?.dottedOrder,
    });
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
      dottedOrder: dotted,
      runType: input.runType ?? "chain",
      tags,
      metadata,
      startTime,
      startTimeMs,
    });

    if (this.enabled) {
      this.scheduleEmit({
        id,
        name: input.name,
        run_type: input.runType ?? "chain",
        trace_id: traceId,
        parent_run_id: parent?.id,
        dotted_order: dotted,
        start_time: startTime,
        inputs: (input.inputs ?? {}) as Record<string, unknown>,
        extra: { metadata },
        tags,
        session_name: this.config.projectName,
        op: "post",
      });
    }
    return span;
  }

  async flush(timeoutMs?: number): Promise<void> {
    const budget = Math.max(
      1,
      timeoutMs ?? this.config.timeoutMs ?? 2_500,
    );
    const drained = this.sendQueue
      .then(async () => {
        try {
          await this.transport.flush();
        } catch {
          // fail-open
        }
      })
      .catch(() => undefined);

    await Promise.race([
      drained,
      new Promise<void>((resolve) => {
        setTimeout(resolve, budget);
      }),
    ]);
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
  readonly pendingEmits = 0;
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
  /** Override queue depth (tests). */
  maxQueued?: number;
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
      maxQueued: opts.maxQueued,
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
  return new LiveTracer({
    config,
    transport,
    enabled: true,
    maxQueued: opts?.maxQueued,
  });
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
    pendingEmits: tracer.pendingEmits,
  };
}

export { MockLangSmithTransport, NoopLangSmithTransport };
