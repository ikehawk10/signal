"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

export function RegenerateButton() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);

  return (
    <div style={{ display: "grid", gap: "0.5rem", justifyItems: "start" }}>
      <button
        className="btn secondary"
        type="button"
        disabled={pending}
        onClick={() => {
          setMessage(null);
          startTransition(async () => {
            const res = await fetch("/api/pipeline", { method: "POST" });
            const data = (await res.json().catch(() => ({}))) as {
              ok?: boolean;
              error?: string;
            };
            if (!res.ok || !data.ok) {
              setMessage(data.error ?? "Pipeline failed");
              return;
            }
            setMessage("Edition regenerated.");
            router.refresh();
          });
        }}
      >
        {pending ? "Running pipeline…" : "Regenerate edition"}
      </button>
      {message ? <span className="muted">{message}</span> : null}
    </div>
  );
}
