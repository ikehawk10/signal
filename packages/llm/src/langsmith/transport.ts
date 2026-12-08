/**
 * LangSmith transport abstraction.
 *
 * Production uses the official `langsmith` Client (no LangChain).
 * Tests inject MockLangSmithTransport or a recording SDK client —
 * never hits the network. All I/O is fail-open with bounded timeouts.
 */

import type { LangSmithRuntimeConfig } from "./config.js";

export type LangSmithRunType = "chain" | "llm" | "tool" | "retriever" | "prompt";

export type LangSmithRunEvent = {
  id: string;
  name: string;
  run_type: LangSmithRunType;
  /** Root / parent linkage for hierarchical traces. */
  trace_id: string;
  parent_run_id?: string;
  dotted_order?: string;
  start_time: string;
  end_time?: string;
  inputs?: Record<string, unknown>;
  outputs?: Record<string, unknown>;
  error?: string;
  extra?: Record<string, unknown>;
  tags?: string[];
  session_name?: string;
  /** Create vs patch. */
  op: "post" | "patch";
};

export interface LangSmithTransport {
  readonly kind: "sdk" | "mock" | "noop";
  send(event: LangSmithRunEvent): Promise<{ ok: boolean; error?: string }>;
  flush(): Promise<void>;
}

/** Minimal Client surface used by SdkLangSmithTransport (injectable for tests). */
export type LangSmithSdkClient = {
  createRun: (run: Record<string, unknown>) => Promise<unknown>;
  updateRun: (id: string, run: Record<string, unknown>) => Promise<unknown>;
};

export class NoopLangSmithTransport implements LangSmithTransport {
  readonly kind = "noop" as const;
  async send(): Promise<{ ok: boolean }> {
    return { ok: true };
  }
  async flush(): Promise<void> {}
}

export class MockLangSmithTransport implements LangSmithTransport {
  readonly kind = "mock" as const;
  readonly events: LangSmithRunEvent[] = [];
  /** Simulate outages for fail-open tests. */
  failNext = 0;
  failAlways = false;
  /** Artificial delay (ms) to prove callers do not await delivery. */
  delayMs = 0;
  lastError?: string;

  async send(event: LangSmithRunEvent): Promise<{ ok: boolean; error?: string }> {
    if (this.delayMs > 0) {
      await new Promise((r) => setTimeout(r, this.delayMs));
    }
    if (this.failAlways || this.failNext > 0) {
      if (this.failNext > 0) this.failNext -= 1;
      this.lastError = "mock_transport_forced_failure";
      return { ok: false, error: this.lastError };
    }
    this.events.push(structuredClone(event));
    return { ok: true };
  }

  async flush(): Promise<void> {}

  clear(): void {
    this.events.length = 0;
    this.failNext = 0;
    this.failAlways = false;
    this.delayMs = 0;
    this.lastError = undefined;
  }

  /** Hierarchical tree of posted runs (create ops only). */
  tree(): Array<{
    id: string;
    name: string;
    parent_run_id?: string;
    children: string[];
  }> {
    const posts = this.events.filter((e) => e.op === "post");
    return posts.map((p) => ({
      id: p.id,
      name: p.name,
      parent_run_id: p.parent_run_id,
      children: posts
        .filter((c) => c.parent_run_id === p.id)
        .map((c) => c.name),
    }));
  }

  findByName(name: string): LangSmithRunEvent[] {
    return this.events.filter((e) => e.name === name);
  }
}

/**
 * Official SDK transport — wraps langsmith Client.createRun / updateRun.
 * Never throws to callers; errors are swallowed and returned.
 *
 * Inject `client` for offline SDK-level tests that assert createRun/updateRun
 * payloads without network I/O.
 */
export class SdkLangSmithTransport implements LangSmithTransport {
  readonly kind = "sdk" as const;
  private client: LangSmithSdkClient | null = null;
  private initError?: string;
  private readonly timeoutMs: number;
  private readonly projectName: string;
  private queue: Promise<void> = Promise.resolve();

  constructor(
    cfg: LangSmithRuntimeConfig & { apiKey: string },
    options?: { client?: LangSmithSdkClient },
  ) {
    this.timeoutMs = cfg.timeoutMs;
    this.projectName = cfg.projectName;
    if (options?.client) {
      this.client = options.client;
    } else {
      // Lazy dynamic import so offline tests that never construct this stay light.
      void this.init(cfg);
    }
  }

  private async init(
    cfg: LangSmithRuntimeConfig & { apiKey: string },
  ): Promise<void> {
    try {
      const mod = await import("langsmith");
      const Client = mod.Client;
      this.client = new Client({
        apiKey: cfg.apiKey,
        apiUrl: cfg.endpoint,
        timeout_ms: cfg.timeoutMs,
        autoBatchTracing: false,
      }) as unknown as LangSmithSdkClient;
    } catch (err) {
      this.initError = err instanceof Error ? err.message : String(err);
      this.client = null;
    }
  }

  private withTimeout<T>(promise: Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`langsmith_timeout_${this.timeoutMs}ms`));
      }, this.timeoutMs);
      promise.then(
        (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        (err) => {
          clearTimeout(timer);
          reject(err);
        },
      );
    });
  }

  /** Map a Signal event to the createRun / updateRun payload shape. */
  static toCreateRunPayload(
    event: LangSmithRunEvent,
    projectName: string,
  ): Record<string, unknown> {
    const payload: Record<string, unknown> = {
      id: event.id,
      name: event.name,
      run_type: event.run_type,
      start_time: event.start_time,
      inputs: event.inputs ?? {},
      session_name: event.session_name ?? projectName,
      extra: event.extra,
      tags: event.tags,
      trace_id: event.trace_id,
      dotted_order: event.dotted_order,
    };
    if (event.parent_run_id) payload.parent_run_id = event.parent_run_id;
    if (event.end_time) payload.end_time = event.end_time;
    if (event.outputs) payload.outputs = event.outputs;
    if (event.error) payload.error = event.error;
    return payload;
  }

  static toUpdateRunPayload(event: LangSmithRunEvent): Record<string, unknown> {
    const patch: Record<string, unknown> = {};
    if (event.end_time) patch.end_time = event.end_time;
    if (event.outputs) patch.outputs = event.outputs;
    if (event.error) patch.error = event.error;
    if (event.extra) patch.extra = event.extra;
    if (event.tags) patch.tags = event.tags;
    // Multipart ingest requires trace_id + dotted_order on updates as well.
    if (event.trace_id) patch.trace_id = event.trace_id;
    if (event.dotted_order) patch.dotted_order = event.dotted_order;
    return patch;
  }

  async send(event: LangSmithRunEvent): Promise<{ ok: boolean; error?: string }> {
    // Serialize sends so create completes before patch for the same run.
    const result = await new Promise<{ ok: boolean; error?: string }>((resolve) => {
      this.queue = this.queue
        .then(async () => {
          try {
            if (!this.client) {
              // Give lazy init one chance.
              await new Promise((r) => setTimeout(r, 10));
            }
            if (!this.client) {
              resolve({
                ok: false,
                error: this.initError ?? "langsmith_client_unavailable",
              });
              return;
            }
            if (event.op === "post") {
              const payload = SdkLangSmithTransport.toCreateRunPayload(
                event,
                this.projectName,
              );
              await this.withTimeout(this.client.createRun(payload));
            } else {
              const patch = SdkLangSmithTransport.toUpdateRunPayload(event);
              await this.withTimeout(this.client.updateRun(event.id, patch));
            }
            resolve({ ok: true });
          } catch (err) {
            resolve({
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            });
          }
        })
        .catch((err) => {
          resolve({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          });
        });
    });
    return result;
  }

  async flush(): Promise<void> {
    await this.queue.catch(() => undefined);
  }
}

export function createLangSmithTransport(input: {
  cfg: LangSmithRuntimeConfig;
  /** Injected for tests. */
  transport?: LangSmithTransport;
  /** Required when constructing Sdk transport without injection. */
  apiKey?: string;
}): LangSmithTransport {
  if (input.transport) return input.transport;
  if (!input.cfg.tracingEnabled) return new NoopLangSmithTransport();
  const apiKey = (input.apiKey ?? process.env.LANGSMITH_API_KEY ?? "").trim();
  if (!apiKey) return new NoopLangSmithTransport();
  return new SdkLangSmithTransport({ ...input.cfg, apiKey });
}
