import { describe, expect, it } from "vitest";
import { assessArticleQuality } from "./quality.js";

describe("assessArticleQuality", () => {
  it("flags headline-only and insufficient snippets", () => {
    const thin = assessArticleQuality({
      title: "Update",
      snippet: "",
    });
    expect(thin.rejected).toBe(true);
    expect(thin.completeness.level).toBe("insufficient");

    const headline = assessArticleQuality({
      title: "Central banks hold policy rates amid cooling inflation pressure",
      snippet: "",
    });
    expect(headline.coverageMode).toBe("headline");
    expect(headline.completeness.level).toBe("headline");
  });

  it("never upgrades truncated excerpt to full", () => {
    const q = assessArticleQuality({
      title: "Chipmakers expand AI fabrication capacity across Asia",
      snippet:
        "Manufacturers announced new lines in three countries. Continue reading…",
      coverageMode: "full",
    });
    expect(q.completeness.truncationSuspected).toBe(true);
    expect(q.coverageMode).toBe("excerpt");
    expect(q.completeness.level).toBe("excerpt");
    expect(q.completeness.notes.some((n) => /never as complete/i.test(n))).toBe(
      true,
    );
  });

  it("marks stale items without fabricating content", () => {
    const old = new Date(Date.now() - 20 * 24 * 3600 * 1000).toISOString();
    const q = assessArticleQuality({
      title: "Researchers publish long-horizon climate corridor findings",
      snippet:
        "A multi-year study describes adaptive infrastructure funding options for coastal cities facing sea-level rise.",
      publishedAt: old,
      staleAfterHours: 168,
    });
    expect(q.completeness.stale).toBe(true);
    expect(q.rejected).toBe(false);
    expect(q.qualityScore).toBeLessThan(0.72);
  });
});
