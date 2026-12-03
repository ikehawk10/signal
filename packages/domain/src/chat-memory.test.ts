import { describe, expect, it } from "vitest";
import {
  CHAT_MEMORY_MAX_PERSISTED,
  CHAT_MEMORY_MAX_PROMPT_MESSAGES,
  formatChatHistoryForPrompt,
  windowChatHistory,
} from "./chat-memory.js";

describe("chat-memory", () => {
  const messages = Array.from({ length: 50 }, (_, i) => ({
    id: `m${i}`,
    role: i % 2 === 0 ? "user" : "assistant",
    text: `turn ${i} ${"x".repeat(20)}`,
    citations: [],
    createdAt: new Date(2026, 0, 1, 0, i).toISOString(),
    modality: "text" as const,
  }));

  it("windows prompt and persistence to configured caps", () => {
    const windowed = windowChatHistory(messages);
    expect(windowed.forPersistence.length).toBe(CHAT_MEMORY_MAX_PERSISTED);
    expect(windowed.forPrompt.length).toBeLessThanOrEqual(
      CHAT_MEMORY_MAX_PROMPT_MESSAGES,
    );
    expect(windowed.truncatedFromPersistence).toBe(10);
    expect(windowed.forPrompt.at(-1)?.text).toContain("turn 49");
  });

  it("respects char budget by dropping older turns", () => {
    const long = Array.from({ length: 8 }, (_, i) => ({
      role: i % 2 === 0 ? "user" : "assistant",
      text: "y".repeat(900),
    }));
    const windowed = windowChatHistory(long, {
      maxPromptMessages: 8,
      maxPromptChars: 1500,
      perMessageChars: 400,
    });
    expect(windowed.forPrompt.length).toBeLessThan(8);
    expect(windowed.promptChars).toBeLessThanOrEqual(1500);
  });

  it("formats prompt history without inventing turns and tags speculation", () => {
    const block = formatChatHistoryForPrompt([
      { role: "user", text: "What is verified?" },
      { role: "assistant", text: "Only sourced claims." },
      { role: "assistant", text: "It might escalate next week." },
    ]);
    expect(block).toContain("user: What is verified?");
    expect(block).toContain("assistant: Only sourced claims.");
    expect(block).toContain("not established fact");
  });
});
