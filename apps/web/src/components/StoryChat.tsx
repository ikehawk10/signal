"use client";

import { useEffect, useState, useTransition } from "react";

type Msg = {
  id: string;
  role: string;
  text: string;
  citations?: Array<{ url: string; publisher: string }>;
};

export function StoryChat({ clusterId }: { clusterId: string }) {
  const [messages, setMessages] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/chat?clusterId=${encodeURIComponent(clusterId)}`);
        if (!res.ok) return;
        const data = (await res.json()) as { messages: Msg[] };
        if (!cancelled) setMessages(data.messages ?? []);
      } catch {
        /* ignore */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [clusterId]);

  function send() {
    const trimmed = text.trim();
    if (!trimmed) return;
    setError(null);
    startTransition(async () => {
      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ clusterId, text: trimmed }),
        });
        if (!res.ok) {
          setError("Chat failed — try again.");
          return;
        }
        const data = (await res.json()) as { user: Msg; assistant: Msg };
        setMessages((prev) => [...prev, data.user, data.assistant]);
        setText("");
      } catch {
        setError("Chat unavailable.");
      }
    });
  }

  return (
    <section className="story-section story-chat" aria-label="Story exploration chat">
      <h2 className="kicker">Explore this story</h2>
      <p className="muted" style={{ marginTop: 0, maxWidth: "40rem" }}>
        Grounded questions only — answers cite cluster sources. Conversation memory is
        capped (recent turns in the prompt; older turns pruned from storage) so chats
        stay focused. Voice-ready message schema; realtime voice deferred.
      </p>
      <div className="chat-log">
        {messages.length === 0 ? (
          <p className="muted" style={{ fontSize: "0.92rem" }}>
            Ask what is verified, what is interpretation, or how outlets differ.
          </p>
        ) : (
          messages.map((m) => (
            <div key={m.id} className={`chat-bubble ${m.role}`}>
              <div className="kicker" style={{ marginBottom: "0.25rem" }}>
                {m.role === "user" ? "You" : "Signal"}
              </div>
              <div style={{ whiteSpace: "pre-wrap" }}>{m.text}</div>
              {m.citations?.length ? (
                <ul style={{ margin: "0.4rem 0 0", paddingLeft: "1rem", fontSize: "0.88rem" }}>
                  {m.citations.map((c) => (
                    <li key={c.url}>
                      <a href={c.url} target="_blank" rel="noopener noreferrer">
                        {c.publisher}
                      </a>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ))
        )}
      </div>
      <div className="chat-compose">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
          placeholder="Ask a grounded question…"
          aria-label="Chat message"
          disabled={pending}
        />
        <button type="button" className="btn" onClick={send} disabled={pending}>
          {pending ? "…" : "Ask"}
        </button>
      </div>
      {error ? (
        <p className="muted" style={{ color: "var(--danger, #8b3a3a)" }}>
          {error}
        </p>
      ) : null}
    </section>
  );
}
