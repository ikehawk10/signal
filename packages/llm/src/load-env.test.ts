import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadRootEnv } from "./load-env.js";

describe("loadRootEnv", () => {
  const prev = { ...process.env };
  let tmp: string;

  afterEach(() => {
    process.env = { ...prev };
    if (tmp && fs.existsSync(tmp)) {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("loads .env without overriding existing vars", () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "signal-env-"));
    fs.writeFileSync(
      path.join(tmp, ".env"),
      [
        "# comment",
        "SIGNAL_LLM_PROVIDER=ollama",
        "OLLAMA_MODEL=qwen3:4b",
        "ALREADY_SET=from-file",
      ].join("\n"),
    );
    process.env.ALREADY_SET = "from-shell";
    delete process.env.SIGNAL_LLM_PROVIDER;
    delete process.env.OLLAMA_MODEL;

    loadRootEnv({ root: tmp });
    expect(process.env.SIGNAL_LLM_PROVIDER).toBe("ollama");
    expect(process.env.OLLAMA_MODEL).toBe("qwen3:4b");
    expect(process.env.ALREADY_SET).toBe("from-shell");
  });
});
