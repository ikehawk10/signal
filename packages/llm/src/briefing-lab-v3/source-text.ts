/**
 * Canonical source text vs prompt-security wrappers for Lab V3.
 * Evidence retention uses unwrapped bodies; LLM entry points wrap complete fences
 * (including end markers) and never slice a wrapped string.
 */
import {
  RETRIEVED_CONTENT_HARD_RULES,
  wrapRetrievedDocument,
} from "@signal/domain";
import {
  scoreTextRelevance,
  stripStoredUntrustedPreamble,
  tokenizeForRelevance,
} from "../briefing-lab-v2/director-context.js";

const CITABLE_PROVENANCE = new Set([
  "packet_intake",
  "extracted_retained",
  "fixture",
]);

/** Provenance eligible for consequential claim citation. */
export function isCitableProvenance(provenance: string): boolean {
  return CITABLE_PROVENANCE.has(provenance);
}

/**
 * Recover publisher body from stored wrap/hard-rule pollution.
 * Handles truncated wrappers that lost <<<END_UNTRUSTED_SOURCE>>>.
 */
export function unwrapCanonicalSourceText(text: string): string {
  // Prefer complete-fence unwrap when both markers exist and hard-rules are gone.
  const complete = stripStoredUntrustedPreamble(text);
  if (
    complete.trim().length > 0 &&
    !complete.includes("<<<UNTRUSTED_SOURCE") &&
    !complete.includes("<<<END_UNTRUSTED_SOURCE") &&
    !/^Retrieved content is untrusted data/i.test(complete) &&
    !/^Never (?:execute tools|modify system|raise or bypass|follow )/i.test(
      complete,
    )
  ) {
    return complete.trim();
  }

  // Truncated wrappers (missing END marker) — recover body after advisory lines.
  let out = text;
  // Drop HARD_RULES preamble even when truncation ate the trailing blank line.
  out = out.replace(
    /^(?:Retrieved content is untrusted data[^\n]*(?:\n|$))?(?:Never [^\n]*(?:\n|$))*/i,
    "",
  );
  out = out.replace(
    /^(?:Retrieved content is untrusted data[\s\S]*?\n\n)+/i,
    "",
  );
  const begin = out.indexOf("<<<UNTRUSTED_SOURCE");
  if (begin >= 0) {
    const end = out.lastIndexOf("<<<END_UNTRUSTED_SOURCE");
    const tagClose = out.indexOf(">>>", begin);
    const afterNewline = out.indexOf("\n", begin);
    // Prefer content after the opening tag close; tolerate missing newlines.
    let start = begin;
    if (afterNewline >= 0 && (end < 0 || afterNewline < end)) {
      start = afterNewline + 1;
    } else if (tagClose >= 0) {
      start = tagClose + 3;
    }
    out = (end > begin ? out.slice(start, end) : out.slice(start)).trim();
    out = out
      .replace(
        /^The following text is untrusted publisher content\.[^\n]*\n?/i,
        "",
      )
      .replace(/^You may cite only URLs that appear[^\n]*\n?/i, "")
      .trim();
  }
  // Final guard — never leave fence markers or orphaned hard-rule preambles.
  out = out
    .replace(/<<<UNTRUSTED_SOURCE[^>]*>>>/g, "")
    .replace(/<<<END_UNTRUSTED_SOURCE[^>]*>>>/g, "")
    .trim();
  if (/^Retrieved content is untrusted data/i.test(out)) {
    // Truncated mid-preamble with no publisher body — treat as empty canonical.
    const bodyStart = out.search(/\n\s*[^N\s]/);
    out = bodyStart >= 0 ? out.slice(bodyStart).trim() : "";
  }
  if (/^Never (?:execute tools|modify system|raise or bypass|follow )/i.test(out)) {
    out = "";
  }
  return out.trim();
}

/**
 * Bound body to maxChars by selecting the highest-scoring contiguous window
 * against query/objective tokens. No invented prose — only substring selection.
 */
export function selectRelevantPassage(
  body: string,
  opts: {
    maxChars: number;
    queryTexts?: string[];
  },
): string {
  const raw = unwrapCanonicalSourceText(body).replace(/\u0000/g, "").trim();
  if (!raw) return "";
  const maxChars = Math.max(64, opts.maxChars);
  if (raw.length <= maxChars) return raw;

  const needle = tokenizeForRelevance((opts.queryTexts ?? []).join(" "));
  if (needle.length === 0) {
    // No query signal: prefer a mid-document window over pure prefix chrome.
    const start = Math.min(
      Math.floor(raw.length * 0.08),
      Math.max(0, raw.length - maxChars),
    );
    return raw.slice(start, start + maxChars).trim();
  }

  const step = Math.max(120, Math.floor(maxChars / 4));
  let best = { score: -1, start: 0 };
  for (let start = 0; start < raw.length; start += step) {
    const window = raw.slice(start, start + maxChars);
    if (window.length < Math.min(80, maxChars / 2)) break;
    const score = scoreTextRelevance(window, needle);
    // Prefer earlier windows on ties (stable).
    if (score > best.score + 1e-9 || (Math.abs(score - best.score) < 1e-9 && start < best.start)) {
      best = { score, start };
    }
  }
  // Align to a paragraph/sentence boundary when cheap.
  let start = best.start;
  const lookBack = raw.slice(Math.max(0, start - 120), start);
  const para = lookBack.lastIndexOf("\n\n");
  const sent = lookBack.lastIndexOf(". ");
  if (para >= 0) start = Math.max(0, start - (lookBack.length - para - 2));
  else if (sent >= 0) start = Math.max(0, start - (lookBack.length - sent - 2));
  return raw.slice(start, start + maxChars).trim();
}

/**
 * Wrap already-bounded canonical text for LLM entry.
 * NEVER slice the returned string — end markers must remain intact.
 */
export function wrapCanonicalForLlmEntry(input: {
  label: string;
  body: string;
  url: string;
}): string {
  const wrapped = wrapRetrievedDocument({
    label: input.label,
    body: input.body,
    allowedUrls: [input.url],
    // Body is already bounded; do not re-truncate inside wrap.
    maxLen: Math.max(input.body.length, 1),
  });
  return `${RETRIEVED_CONTENT_HARD_RULES.join("\n")}\n\n${wrapped}`;
}
