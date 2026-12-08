/**
 * Redaction + payload capping before any LangSmith export.
 * Never send API keys/secrets; respect source-content permissions.
 *
 * Source-content restrictions apply even when model I/O export is enabled —
 * nested excerpts/bodies inside prompts are still omitted unless explicitly
 * allowed via LANGSMITH_ALLOW_SOURCE_CONTENT.
 *
 * When model I/O export is disabled, no raw prompt/completion previews are
 * included — only an omit marker + char count.
 */

const SECRET_KEY_RE =
  /^(.*?)(api[_-]?key|secret|token|password|authorization|cookie|credential|private[_-]?key)(.*)$/i;

const SECRET_VALUE_RE =
  /\b((?:sk|rk|pk|lsv|tvly|exa)-[A-Za-z0-9_\-]{8,}|Bearer\s+[A-Za-z0-9\-._~+/]+=*)\b/gi;

/** Long quoted / fenced blocks in error strings often carry pasted source. */
const ERROR_SOURCE_BLOCK_RE =
  /```[\s\S]*?```|"(?:[^"\\]|\\.){120,}"|'(?:[^'\\]|\\.){120,}'/g;

const DEFAULT_MAX_STRING = 4_000;
const DEFAULT_MAX_ERROR = 1_000;
const DEFAULT_MAX_DEPTH = 8;
const DEFAULT_MAX_ARRAY = 40;
const DEFAULT_MAX_OBJECT_KEYS = 80;

export type RedactOptions = {
  maxPayloadChars?: number;
  maxStringChars?: number;
  maxDepth?: number;
  maxArrayLength?: number;
  maxObjectKeys?: number;
  /** When false, strip source body / excerpt fields (default false). */
  allowSourceContent?: boolean;
  /** When false, omit model prompt/completion fields with no preview (default false). */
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
  "sourcebody",
  "retrievedbody",
  "pagecontent",
  "rawcontent",
  "rawcontentpreview",
  "redactedcontent",
  "redactedcontentpreview",
  // Lab V2 evidence-aware director context / host state text fields.
  "rawsnippet",
  "extractedbody",
  "supportingevidence",
]);

/** Prompt / completion shaped keys — not span envelope keys like inputs/outputs. */
const MODEL_IO_KEYS = new Set([
  "system",
  "user",
  "prompt",
  "messages",
  "completion",
  "rawcontent",
  "rawcontentpreview",
  "redactedcontent",
  "redactedcontentpreview",
  "modelinput",
  "modeloutput",
  "assistant",
  "chatmessages",
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z]/g, "");
}

export function redactString(value: string, maxChars: number): string {
  const scrubbed = value.replace(SECRET_VALUE_RE, "[REDACTED_SECRET]");
  if (scrubbed.length <= maxChars) return scrubbed;
  return `${scrubbed.slice(0, maxChars)}…[truncated:${scrubbed.length}]`;
}

/**
 * Always scrub + cap error strings before export.
 * When source content is not allowed, strip long quoted/fenced blocks that
 * commonly embed retrieved bodies inside failure messages.
 */
export function redactErrorMessage(
  error: string | undefined,
  maxChars: number = DEFAULT_MAX_ERROR,
  opts?: { allowSourceContent?: boolean },
): string | undefined {
  if (error === undefined) return undefined;
  let s = String(error).replace(SECRET_VALUE_RE, "[REDACTED_SECRET]");
  if (!(opts?.allowSourceContent ?? false)) {
    s = s.replace(ERROR_SOURCE_BLOCK_RE, "[source_content_omitted]");
  }
  return redactString(s, maxChars);
}

function isSourceContentKey(key: string): boolean {
  return SOURCE_CONTENT_KEYS.has(normalizeKey(key));
}

function isModelIoKey(key: string): boolean {
  return MODEL_IO_KEYS.has(normalizeKey(key));
}

function omittedModelIo(child: unknown): Record<string, unknown> {
  if (typeof child === "string") {
    return {
      omitted: true,
      reason: "model_io_export_disabled",
      chars: child.length,
    };
  }
  if (Array.isArray(child)) {
    return {
      omitted: true,
      reason: "model_io_export_disabled",
      items: child.length,
    };
  }
  return { omitted: true, reason: "model_io_export_disabled" };
}

/**
 * Deep-redact a value for LangSmith export.
 * - Secrets always stripped
 * - Source bodies omitted unless allowSourceContent (even inside model prompts)
 * - Model I/O omitted with NO raw preview unless allowModelIo
 * - Entire payload capped by maxPayloadChars (no content preview on truncate
 *   when source export is disabled)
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

  const walk = (node: unknown, depth: number): unknown => {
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
        message: redactErrorMessage(node.message, maxStringChars, {
          allowSourceContent,
        }),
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

      // Source content always wins over model-I/O allow — never nest bodies into prompts.
      if (!allowSourceContent && isSourceContentKey(key)) {
        out[key] = "[source_content_omitted]";
        continue;
      }

      if (isModelIoKey(key)) {
        if (!allowModelIo) {
          out[key] = omittedModelIo(node[key]);
          continue;
        }
        // Model I/O allowed — still walk so nested source keys are stripped.
        out[key] = walk(node[key], depth + 1);
        continue;
      }

      out[key] = walk(node[key], depth + 1);
    }
    if (Object.keys(node).length > maxObjectKeys) {
      out.__truncated_keys = Object.keys(node).length - maxObjectKeys;
    }
    return out;
  };

  let redacted = walk(value, 0);
  try {
    const json = JSON.stringify(redacted);
    if (json.length > maxPayloadChars) {
      // Never attach a content preview of the truncated blob when source is gated —
      // the preview itself could reintroduce omitted bodies / prompts.
      redacted = allowSourceContent
        ? {
            truncated: true,
            originalChars: json.length,
            preview: redactString(json.slice(0, maxPayloadChars), maxPayloadChars),
          }
        : {
            truncated: true,
            originalChars: json.length,
            reason: "payload_capped_content_omitted",
          };
    }
  } catch {
    redacted = { error: "redact_serialize_failed" };
  }
  return redacted;
}

/**
 * Safe summary of a Zod-rejected value for diagnosis without dumping secrets
 * or source/prompt bodies. Never includes raw string previews.
 */
export function summarizeRejectedValue(
  value: unknown,
  opts?: { maxChars?: number; allowSourceContent?: boolean },
): unknown {
  void opts?.maxChars;
  const allowSourceContent = opts?.allowSourceContent ?? false;
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    return {
      type: "string",
      chars: value.length,
      // No preview — rejected payloads often embed prompts / source excerpts.
      content: "omitted",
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
    if (!allowSourceContent && isSourceContentKey(key)) {
      shape[key] = "source_content_omitted";
      continue;
    }
    if (isModelIoKey(key)) {
      shape[key] = "model_io_omitted";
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
    message: redactErrorMessage(issue.message, 400) ?? "",
  }));
}
