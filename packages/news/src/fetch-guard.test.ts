import { describe, expect, it, vi } from "vitest";
import {
  guardedFetch,
  resolveAndValidateRedirect,
  DEFAULT_MAX_RESPONSE_BYTES,
} from "./fetch-guard.js";

describe("fetch-guard", () => {
  it("blocks redirect to private network", () => {
    const r = resolveAndValidateRedirect(
      "https://example.com/feed",
      "http://127.0.0.1/secret",
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/Unsafe redirect|private|Blocked/i);
  });

  it("allows redirect to another public https host", () => {
    const r = resolveAndValidateRedirect(
      "https://example.com/feed",
      "https://cdn.example.com/feed.xml",
    );
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.url).toBe("https://cdn.example.com/feed.xml");
  });

  it("rejects oversized responses via content-length", async () => {
    const fetchImpl = vi.fn(async () => {
      return new Response("x".repeat(100), {
        status: 200,
        headers: {
          "content-length": String(DEFAULT_MAX_RESPONSE_BYTES + 1),
        },
      });
    }) as unknown as typeof fetch;

    const res = await guardedFetch("https://example.com/big.xml", {
      fetchImpl,
      maxResponseBytes: 1024,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatch(/exceeds max/i);
  });

  it("rejects oversized bodies without content-length", async () => {
    const fetchImpl = vi.fn(async () => {
      return new Response("abcdefghij", {
        status: 200,
        headers: {},
      });
    }) as unknown as typeof fetch;

    const res = await guardedFetch("https://example.com/big.xml", {
      fetchImpl,
      maxResponseBytes: 4,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatch(/exceeds max/i);
  });

  it("follows one safe redirect then returns body", async () => {
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("start")) {
        return new Response(null, {
          status: 302,
          headers: { location: "https://example.com/final.xml" },
        });
      }
      return new Response("<rss><channel></channel></rss>", {
        status: 200,
        headers: { "content-type": "application/rss+xml" },
      });
    }) as unknown as typeof fetch;

    const res = await guardedFetch("https://example.com/start", { fetchImpl });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.redirectCount).toBe(1);
      expect(res.url).toContain("final.xml");
      expect(res.body).toContain("<rss>");
    }
  });

  it("refuses unsafe redirect hop", async () => {
    const fetchImpl = vi.fn(async () => {
      return new Response(null, {
        status: 302,
        headers: { location: "http://169.254.169.254/latest/meta-data" },
      });
    }) as unknown as typeof fetch;

    const res = await guardedFetch("https://example.com/start", { fetchImpl });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatch(/Unsafe redirect|Blocked|private|169/i);
  });
});
