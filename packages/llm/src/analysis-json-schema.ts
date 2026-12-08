/**
 * Explicit JSON Schema for Ollama `format` — model-facing subset of StoryAnalysis.
 * Server fills stages / evidenceIntegrity / analysisPass after validation.
 */
export const STORY_ANALYSIS_OLLAMA_FORMAT = {
  type: "object",
  additionalProperties: false,
  required: [
    "headline",
    "whatHappened",
    "whyItMatters",
    "implications",
    "claims",
    "framing",
  ],
  properties: {
    headline: {
      type: "string",
      minLength: 1,
      description:
        "Original Signal headline naming the central development (not a publisher headline copy)",
    },
    whatHappened: {
      type: "string",
      minLength: 1,
      description: "1-2 sentences from sources only",
    },
    whyItMatters: {
      type: "string",
      minLength: 1,
      description: "1-2 concrete sentences",
    },
    implications: {
      type: "string",
      minLength: 1,
      description:
        "Single string with 1-2 concrete watchpoints (NOT a JSON array)",
    },
    claims: {
      type: "array",
      minItems: 1,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "text", "label", "citations"],
        properties: {
          id: { type: "string", minLength: 1 },
          text: { type: "string", minLength: 1 },
          label: {
            type: "string",
            enum: [
              "fact",
              "claim",
              "interpretation",
              "opinion",
              "speculation",
              "prediction",
              "forecast",
              "unknown",
            ],
          },
          citations: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["articleId", "url", "publisher"],
              properties: {
                articleId: { type: "string", minLength: 1 },
                url: { type: "string", minLength: 1 },
                publisher: { type: "string", minLength: 1 },
                quoteSpan: { type: "string" },
                title: { type: "string" },
              },
            },
          },
          uncertaintyNote: { type: "string" },
          contradictedBy: { type: "array", items: { type: "string" } },
        },
      },
    },
    framing: {
      type: "object",
      additionalProperties: false,
      required: ["tone", "summary"],
      properties: {
        tone: {
          type: "string",
          enum: [
            "neutral",
            "alarmist",
            "optimistic",
            "adversarial",
            "sympathetic",
            "unknown",
          ],
        },
        emotionalLanguage: { type: "array", items: { type: "string" } },
        selectiveEmphasis: { type: "array", items: { type: "string" } },
        coverageDifferences: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["publisher", "emphasis"],
            properties: {
              publisher: { type: "string" },
              emphasis: { type: "string" },
            },
          },
        },
        summary: { type: "string" },
        confidence: {
          type: "string",
          enum: ["low", "medium", "high", "unknown"],
        },
        evidence: { type: "array", items: { type: "string" } },
      },
    },
    sourceLeans: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["publisher", "lean"],
        properties: {
          publisher: { type: "string" },
          lean: {
            type: "string",
            enum: [
              "left",
              "center_left",
              "center",
              "center_right",
              "right",
              "unknown",
            ],
          },
          reliabilityNote: { type: "string" },
          evidence: { type: "array", items: { type: "string" } },
          documented: { type: "boolean" },
        },
      },
    },
    events: { type: "array", items: { type: "string" } },
    comparisonNotes: { type: "array", items: { type: "string" } },
    horizonNotes: {
      type: "object",
      additionalProperties: false,
      properties: {
        facts: { type: "array", items: { type: "string" } },
        expertPredictions: { type: "array", items: { type: "string" } },
        aiAnalysis: { type: "array", items: { type: "string" } },
        competingPerspectives: { type: "array", items: { type: "string" } },
        uncertainty: { type: "array", items: { type: "string" } },
        forecasts: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["id", "text"],
            properties: {
              id: { type: "string" },
              text: { type: "string" },
              horizon: { type: "string" },
              status: {
                type: "string",
                enum: ["open", "revisited", "confirmed", "falsified", "expired"],
              },
            },
          },
        },
      },
    },
    discoveryAngle: {
      type: "object",
      additionalProperties: false,
      required: ["whyOverlooked", "curiosityHook"],
      properties: {
        whyOverlooked: { type: "string" },
        curiosityHook: { type: "string" },
        positiveOrConstructive: { type: "boolean" },
        worldviewExpansion: { type: "string" },
      },
    },
    warnings: { type: "array", items: { type: "string" } },
  },
} as const;

export const CHAT_REPLY_OLLAMA_FORMAT = {
  type: "object",
  additionalProperties: false,
  required: ["text", "citationUrls"],
  properties: {
    text: { type: "string", minLength: 1 },
    citationUrls: { type: "array", items: { type: "string" } },
  },
} as const;

/**
 * OpenAI Structured Outputs (strict:true) requires every `properties` key
 * to appear in `required`, and `additionalProperties: false` on all objects.
 * Optional Signal fields become required empty strings/arrays instead of omitted.
 * Nested `anyOf` / `oneOf` branches are strictified recursively (root must stay
 * an object — OpenAI rejects top-level anyOf).
 */
export function toOpenAiStrictSchema(
  schema: Record<string, unknown>,
): Record<string, unknown> {
  return strictify(structuredClone(schema)) as Record<string, unknown>;
}

function strictify(node: unknown): unknown {
  if (!node || typeof node !== "object" || Array.isArray(node)) return node;
  const obj = node as Record<string, unknown>;
  if (Array.isArray(obj.anyOf)) {
    obj.anyOf = obj.anyOf.map((branch) => strictify(branch));
  }
  if (Array.isArray(obj.oneOf)) {
    obj.oneOf = obj.oneOf.map((branch) => strictify(branch));
  }
  if (obj.type === "object") {
    if (!obj.properties || typeof obj.properties !== "object") {
      obj.properties = {};
    }
    const props = obj.properties as Record<string, unknown>;
    for (const key of Object.keys(props)) {
      props[key] = strictify(props[key]);
    }
    obj.additionalProperties = false;
    obj.required = Object.keys(props);
  }
  if (obj.type === "array" && obj.items) {
    obj.items = strictify(obj.items);
  }
  return obj;
}

/**
 * Offline assertion of OpenAI strict structured-output rules.
 * Does not call the network — use in unit tests and fail-closed preflight.
 */
export function assertOpenAiStrictCompatible(
  schema: unknown,
  path = "$",
): void {
  if (schema == null || typeof schema !== "object") {
    throw new Error(`OpenAI strict: ${path} must be an object schema`);
  }
  if (Array.isArray(schema)) {
    throw new Error(`OpenAI strict: ${path} must not be a bare array`);
  }
  const obj = schema as Record<string, unknown>;

  if (path === "$") {
    if (obj.type !== "object") {
      throw new Error(
        `OpenAI strict: root schema must have type:"object" (not anyOf/oneOf)`,
      );
    }
    if (obj.anyOf != null || obj.oneOf != null) {
      throw new Error(
        `OpenAI strict: root schema must not be anyOf/oneOf — nest unions under a property`,
      );
    }
  }

  if (Array.isArray(obj.anyOf)) {
    obj.anyOf.forEach((branch, i) =>
      assertOpenAiStrictCompatible(branch, `${path}.anyOf[${i}]`),
    );
  }
  if (Array.isArray(obj.oneOf)) {
    obj.oneOf.forEach((branch, i) =>
      assertOpenAiStrictCompatible(branch, `${path}.oneOf[${i}]`),
    );
  }

  const isObjectSchema =
    obj.type === "object" ||
    (obj.properties != null && typeof obj.properties === "object");
  if (isObjectSchema) {
    if (obj.additionalProperties !== false) {
      throw new Error(
        `OpenAI strict: ${path} must set additionalProperties:false (got ${JSON.stringify(obj.additionalProperties)})`,
      );
    }
    const props =
      obj.properties && typeof obj.properties === "object"
        ? (obj.properties as Record<string, unknown>)
        : {};
    const required = new Set(
      Array.isArray(obj.required) ? (obj.required as string[]) : [],
    );
    for (const key of Object.keys(props)) {
      if (!required.has(key)) {
        throw new Error(
          `OpenAI strict: ${path}.properties.${key} must be listed in required`,
        );
      }
      assertOpenAiStrictCompatible(props[key], `${path}.${key}`);
    }
  }

  if (obj.type === "array" && obj.items != null) {
    assertOpenAiStrictCompatible(obj.items, `${path}.items`);
  }
}

/** Strict schema for Responses API story analysis. */
export const STORY_ANALYSIS_OPENAI_FORMAT = toOpenAiStrictSchema(
  STORY_ANALYSIS_OLLAMA_FORMAT as unknown as Record<string, unknown>,
);

export const CHAT_REPLY_OPENAI_FORMAT = toOpenAiStrictSchema(
  CHAT_REPLY_OLLAMA_FORMAT as unknown as Record<string, unknown>,
);

/** Join string-or-string[] into one string (Qwen3 often returns arrays). */
export function joinStringField(value: unknown): string | undefined {
  if (typeof value === "string") {
    const t = value.trim();
    return t.length ? t : undefined;
  }
  if (Array.isArray(value)) {
    const parts = value
      .map((v) => {
        if (typeof v === "string") return v.trim();
        if (v && typeof v === "object" && "text" in (v as object)) {
          return String((v as { text: unknown }).text ?? "").trim();
        }
        return "";
      })
      .filter(Boolean);
    if (!parts.length) return undefined;
    return parts.join(" ");
  }
  if (value == null) return undefined;
  const s = String(value).trim();
  return s.length ? s : undefined;
}

export function asStringArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .map((v) => (typeof v === "string" ? v.trim() : joinStringField(v) ?? ""))
      .filter(Boolean);
  }
  if (typeof value === "string" && value.trim()) return [value.trim()];
  return [];
}
