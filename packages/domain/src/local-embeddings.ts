/**
 * Free, deterministic local embeddings — no paid APIs / no network.
 * Hashed bag-of-words TF vectors act as a cheap semantic proxy until
 * measured clustering failures justify a local model (still unpaid).
 */

const EMBED_DIM = 128;

const STOP = new Set([
  "a",
  "an",
  "the",
  "and",
  "or",
  "of",
  "to",
  "in",
  "on",
  "for",
  "with",
  "at",
  "by",
  "from",
  "as",
  "is",
  "are",
  "was",
  "were",
  "be",
  "been",
  "that",
  "this",
  "it",
  "its",
  "says",
  "say",
  "said",
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 2 && !STOP.has(t));
}

function hashToken(token: string): number {
  let h = 2166136261;
  for (let i = 0; i < token.length; i++) {
    h ^= token.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** L2-normalized hashed TF embedding over title + snippet + entities. */
export function embedText(parts: string[], dim = EMBED_DIM): Float64Array {
  const vec = new Float64Array(dim);
  const tokens: string[] = [];
  for (const part of parts) {
    for (const t of tokenize(part)) tokens.push(t);
  }
  if (tokens.length === 0) return vec;
  const tf = new Map<string, number>();
  for (const t of tokens) tf.set(t, (tf.get(t) ?? 0) + 1);
  for (const [token, count] of tf) {
    const h = hashToken(token);
    const idx = h % dim;
    const sign = (h & 1) === 0 ? 1 : -1;
    vec[idx]! += sign * (1 + Math.log(count));
  }
  let norm = 0;
  for (let i = 0; i < dim; i++) norm += vec[i]! * vec[i]!;
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < dim; i++) vec[i]! /= norm;
  return vec;
}

/** Cosine similarity of two L2-normalized vectors, clamped to [0, 1]. */
export function cosineSimilarity(a: Float64Array, b: Float64Array): number {
  const n = Math.min(a.length, b.length);
  let dot = 0;
  for (let i = 0; i < n; i++) dot += a[i]! * b[i]!;
  return Math.max(0, Math.min(1, dot));
}

export function embeddingSimilarity(
  left: { title: string; snippet?: string; entities?: string[] },
  right: { title: string; snippet?: string; entities?: string[] },
): number {
  const a = embedText([
    left.title,
    left.snippet ?? "",
    ...(left.entities ?? []),
  ]);
  const b = embedText([
    right.title,
    right.snippet ?? "",
    ...(right.entities ?? []),
  ]);
  return cosineSimilarity(a, b);
}
