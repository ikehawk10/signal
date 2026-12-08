/**
 * Redaction + payload capping before any LangSmith export.
 * Never send API keys/secrets; respect source-content permissions.
 */

const SECRET_KEY_RE =
  /^(.*?)(api[_-]?key|secret|token|password|authorization|cookie|credential|private[_-]?key)(.*)$/i;

const SECRET_VALUE_RE =
  /\b((?:sk|rk|pk|lsv|tvly|exa)-[A-Za-z0-9_\-]{8,}|Bearer\s+[A-Za-z0-9\-._~+/]+=*)\b/gi;

const DEFAULT_MAX_STRING = 4_000;
const DEFAULT_MAX_DEPTH = 8;
const DEFAULT_MAX_ARRAY = 40;
const DEFAULT_MAX_OBJECT_KEYS = 80;

export type RedactOptions = {
  maxPayloadChars?: number;
  maxStringChars?: number;
  maxDepth?: number;
  maxArrayLength?: number;
  maxObjectKeys?: number;
  /** When false, strip source body / excerpt fields. */
  allowSourceContent?: boolean;
  /** When false, strip model prompt/completion fields. */
  allowModelIo?: boolean;
};

const SOURCE_CONTENT_KEYS = new Set([
  "body",
  "excerpt",
  "snippet",
  "content",
  "wrappedbody",
  "rawhtml",
  "html",
  "text",
  "fulltext",
  "documentbody",
]);

const MODEL_IO_KEYS = new Set([
  "system",
  "user",
  "prompt",
  "messages",
  "completion",
  "rawcontent",
  "modelinput",
  "modeloutput",
  "inputs",
  "outputs",
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function redactString(value: string, maxChars: number): string {
  const scrubbed = value.replace(SECRET_VALUE_RE, "[REDACTED_SECRET]");
  if (scrubbed.length <= maxChars) return scrubbed;
  return `${scrubbed.slice(0, maxChars)}…[truncated:${scrubbed.length}]`;
}

function shouldStripContent(
  key: string,
  opts: Required<
    Pick<RedactOptions, "allowSourceContent" | "allowModelIo">
  >,
): "source" | "model" | null {
  const lower = key.toLowerCase().replace(/[^a-z]/g, "");
  if (!opts.allowSourceContent && SOURCE_CONTENT_KEYS.has(lower)) return "source";
  if (!opts.allowModelIo && MODEL_IO_KEYS.has(lower)) return "model";
  return null;
}

/**
 * Deep-redact a value for LangSmith export. Always strips secret-shaped keys
 * and values; optionally strips source bodies / model I/O.
 */
export function redactForLangSmith(
  value: unknown,
  opts?: RedactOptions,
): unknown {
  const maxPayloadChars = opts?.maxPayloadChars ?? 24_000;
  const maxStringChars = opts?.maxStringChars ?? DEFAULT_MAX_STRING;
  const maxDepth = opts?.maxDepth ?? DEFAULT_MAX_DEPTH;
  const maxArrayLength = opts?.maxArrayLength ?? DEFAULT_MAX_ARRAY;
  const maxObjectKeys = opts?.maxObjectKeys ?? DEFAULT_MAX_OBJECT_KEYS;
  const allowSourceContent = opts?.allowSourceContent ?? false;
  const allowModelIo = opts?.allowModelIo ?? false;

  const walk = (node: unknown, depth: number, keyHint?: string): unknown => {
    if (node === null || node === undefined) return node;
    if (typeof node === "string") {
      return redactString(node, maxStringChars);
    }
    if (typeof node === "number" || typeof node === "boolean") return node;
    if (typeof node === "bigint") return Number(node);
    if (typeof node === "function") return "[function]";
    if (node instanceof Error) {
      return {
        name: node.name,
        message: redactString(node.message, maxStringChars),
      };
    }
    if (depth >= maxDepth) return "[max_depth]";

    if (Array.isArray(node)) {
      const sliced = node.slice(0, maxArrayLength).map((item) => walk(item, depth + 1));
      if (node.length > maxArrayLength) {
        sliced.push(`[truncated_array:${node.length - maxArrayLength}_more]`);
      }
      return sliced;
    }

    if (!isPlainObject(node)) {
      return redactString(String(node), maxStringChars);
    }

    const out: Record<string, unknown> = {};
    const keys = Object.keys(node).slice(0, maxObjectKeys);
    for (const key of keys) {
      if (SECRET_KEY_RE.test(key)) {
        out[key] = "[REDACTED]";
        continue;
      }
      const strip = shouldStripContent(key, {
        allowSourceContent,
        allowModelIo,
      });
      if (strip === "source") {
        out[key] = "[source_content_omitted]";
        continue;
      }
      if (strip === "model") {
        // Keep structural shape for diagnosis without full prompt dump.
        const child = node[key];
        if (typeof child === "string") {
          out[key] = {
            omitted: true,
            reason: "model_io_export_disabled",
            chars: child.length,
            preview: redactString(child.slice(0, 240), 240),
          };
        } else {
          out[key] = { omitted: true, reason: "model_io_export_disabled" };
        }
        continue;
      }
      out[key] = walk(node[key], depth + 1, key);
    }
    if (Object.keys(node).length > maxObjectKeys) {
      out.__truncated_keys = Object.keys(node).length - maxObjectKeys;
    }
    void keyHint;
    return out;
  };

  let redacted = walk(value, 0);
  try {
    let json = JSON.stringify(redacted);
    if (json.length > maxPayloadChars) {
      redacted = {
        truncated: true,
        originalChars: json.length,
        preview: redactString(json.slice(0, maxPayloadChars), maxPayloadChars),
      };
    }
  } catch {
    redacted = { error: "redact_serialize_failed" };
  }
  return redacted;
}

/**
 * Safe summary of a Zod-rejected value for diagnosis without dumping secrets.
 * Keeps issue paths + shallow type info of the rejected payload.
 */
export function summarizeRejectedValue(
  value: unknown,
  opts?: { maxChars?: number },
): unknown {
  const maxChars = opts?.maxChars ?? 1_500;
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    return {
      type: "string",
      chars: value.length,
      preview: redactString(value.slice(0, maxChars), maxChars),
    };
  }
  if (typeof value !== "object") {
    return { type: typeof value, value };
  }
  if (Array.isArray(value)) {
    return {
      type: "array",
      length: value.length,
      itemTypes: value.slice(0, 12).map((v) =>
        v === null ? "null" : Array.isArray(v) ? "array" : typeof v,
      ),
    };
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj);
  const shape: Record<string, string> = {};
  for (const key of keys.slice(0, 40)) {
    if (SECRET_KEY_RE.test(key)) {
      shape[key] = "redacted";
      continue;
    }
    const child = obj[key];
    shape[key] =
      child === null
        ? "null"
        : Array.isArray(child)
          ? `array(${child.length})`
          : typeof child === "object"
            ? "object"
            : typeof child === "string"
              ? `string(${child.length})`
              : typeof child;
  }
  return {
    type: "object",
    keys: keys.slice(0, 40),
    shape,
    truncatedKeys: Math.max(0, keys.length - 40),
  };
}

export function zodIssuesSafe(
  issues: Array<{ path: PropertyKey[]; code: string; message: string }>,
): Array<{ path: string; code: string; message: string }> {
  return issues.map((issue) => ({
    path: issue.path.map(String).join(".") || "(root)",
    code: issue.code,
    message: redactString(issue.message, 400),
  }));
}
