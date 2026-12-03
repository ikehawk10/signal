/**
 * Conversational memory limits for story exploration chat.
 * Keeps grounded Q&A bounded — no unbounded transcript growth into prompts or UI.
 * Distinguishes historical facts, prior AI interpretations, and new evidence.
 */

import type { ChatMessage } from "./schemas.js";

/** Max messages retained in DB per story chat (user + assistant combined). */
export const CHAT_MEMORY_MAX_PERSISTED = 40;

/** Max messages passed into the model prompt window. */
export const CHAT_MEMORY_MAX_PROMPT_MESSAGES = 8;

/** Soft char budget for concatenated history in the prompt. */
export const CHAT_MEMORY_MAX_PROMPT_CHARS = 3200;

/** Max chars per individual message when building the prompt window. */
export const CHAT_MEMORY_PER_MESSAGE_CHARS = 400;

export type ChatMemoryLane = "user_fact" | "ai_interpretation" | "evidence";

export interface LabeledChatTurn {
  role: string;
  text: string;
  lane: ChatMemoryLane;
  /** Speculative AI content must not be treated as established fact. */
  speculative: boolean;
}

export interface ChatMemoryWindow<T extends { role: string; text: string } = ChatMessage> {
  /** Messages to send to the model (most recent, within caps). */
  forPrompt: T[];
  /** Messages to keep persisted after prune (most recent). */
  forPersistence: T[];
  truncatedFromPrompt: number;
  truncatedFromPersistence: number;
  promptChars: number;
}

function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1))}…`;
}

/**
 * Window chat history for prompt + persistence.
 * Always prefers the most recent turns; never invents content.
 */
export function windowChatHistory<T extends { role: string; text: string }>(
  messages: T[],
  opts?: {
    maxPromptMessages?: number;
    maxPersisted?: number;
    maxPromptChars?: number;
    perMessageChars?: number;
  },
): ChatMemoryWindow<T> {
  const maxPrompt = opts?.maxPromptMessages ?? CHAT_MEMORY_MAX_PROMPT_MESSAGES;
  const maxPersisted = opts?.maxPersisted ?? CHAT_MEMORY_MAX_PERSISTED;
  const maxChars = opts?.maxPromptChars ?? CHAT_MEMORY_MAX_PROMPT_CHARS;
  const perMsg = opts?.perMessageChars ?? CHAT_MEMORY_PER_MESSAGE_CHARS;

  const forPersistence =
    messages.length <= maxPersisted
      ? messages
      : messages.slice(messages.length - maxPersisted);

  // Build prompt window from the end, respecting char budget.
  const promptSource =
    messages.length <= maxPrompt
      ? messages
      : messages.slice(messages.length - maxPrompt);

  const forPrompt: T[] = [];
  let promptChars = 0;
  for (let i = promptSource.length - 1; i >= 0; i--) {
    const m = promptSource[i]!;
    const clippedText = clip(m.text, perMsg);
    const nextChars = promptChars + clippedText.length;
    if (forPrompt.length > 0 && nextChars > maxChars) break;
    forPrompt.unshift({ ...m, text: clippedText });
    promptChars = nextChars;
  }

  return {
    forPrompt,
    forPersistence,
    truncatedFromPrompt: Math.max(0, messages.length - forPrompt.length),
    truncatedFromPersistence: Math.max(0, messages.length - forPersistence.length),
    promptChars,
  };
}

/** Format a prompt history block from a windowed message list. */
export function formatChatHistoryForPrompt(
  messages: Array<{ role: string; text: string }>,
): string {
  if (messages.length === 0) return "(no prior turns)";
  return labelChatTurns(messages)
    .map((m) => {
      const tag = m.speculative
        ? "[prior AI interpretation — not established fact]"
        : m.lane === "user_fact"
          ? "[user]"
          : "[prior]";
      return `${tag} ${m.role}: ${clip(m.text, CHAT_MEMORY_PER_MESSAGE_CHARS)}`;
    })
    .join("\n");
}

const SPECULATIVE =
  /\b(might|may|could|possibly|speculate|speculation|unlikely|forecast|predict)\b/i;

/**
 * Label turns so prompts don't promote prior AI speculation into factual memory.
 */
export function labelChatTurns(
  messages: Array<{ role: string; text: string }>,
): LabeledChatTurn[] {
  return messages.map((m) => {
    if (m.role === "user") {
      return { ...m, lane: "user_fact" as const, speculative: false };
    }
    const speculative = SPECULATIVE.test(m.text);
    return {
      ...m,
      lane: speculative ? ("ai_interpretation" as const) : ("evidence" as const),
      speculative,
    };
  });
}

/**
 * Bounded retrieval: recent window + optional durable narrative continuity note.
 * Never dumps entire history into the prompt.
 */
export function buildBoundedChatContext(input: {
  messages: Array<{ role: string; text: string }>;
  narrativeContinuity?: string;
  newEvidenceNotes?: string[];
}): { promptHistory: string; continuity: string; evidence: string } {
  const windowed = windowChatHistory(input.messages);
  return {
    promptHistory: formatChatHistoryForPrompt(windowed.forPrompt),
    continuity: input.narrativeContinuity
      ? `Durable narrative continuity (not a chat transcript): ${clip(input.narrativeContinuity, 400)}`
      : "",
    evidence: (input.newEvidenceNotes ?? [])
      .slice(0, 4)
      .map((n) => `New evidence: ${clip(n, 200)}`)
      .join("\n"),
  };
}
