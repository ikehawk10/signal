import { describe, expect, it } from "vitest";
import {
  acquireFromFeedFields,
  stripHtmlBoilerplate,
  tierCeiling,
} from "./acquisition.js";

describe("content acquisition tiers", () => {
  it("maps permissions to ceilings without upgrading unknown to full", () => {
    expect(tierCeiling("unknown")).toBe("rss_excerpt");
    expect(tierCeiling("headline_only")).toBe("headline_only");
    expect(tierCeiling("prohibited")).toBe("headline_only");
    expect(tierCeiling("permitted_full_article")).toBe("permitted_full_article");
  });

  it("strips script/nav boilerplate from feed HTML", () => {
    const { text, cleaned } = stripHtmlBoilerplate(
      "<nav>menu</nav><p>Central banks held rates amid cooling inflation.</p><script>x()</script>",
    );
    expect(cleaned).toBe(true);
    expect(text).toMatch(/Central banks held rates/);
    expect(text).not.toMatch(/script|menu/i);
  });

  it("never retains body when retrieval is prohibited", () => {
    const acquired = acquireFromFeedFields({
      title: "Rates held across major economies this week",
      snippetOrHtml: "<p>Long excerpt that must not be stored.</p>",
      canonicalUrl: "https://example.com/a",
      retrievalPermission: "prohibited",
    });
    expect(acquired.tier).toBe("headline_only");
    expect(acquired.body).toBe("");
    expect(acquired.coverageMode).toBe("headline");
  });

  it("caps unknown permission to rss excerpt fields only", () => {
    const acquired = acquireFromFeedFields({
      title: "Vaccine trial reports encouraging early results for candidates",
      snippetOrHtml: "x".repeat(5_000),
      canonicalUrl: "https://example.com/b",
      retrievalPermission: "unknown",
    });
    expect(acquired.tier).toBe("rss_excerpt");
    expect(acquired.body.length).toBeLessThanOrEqual(600);
    expect(acquired.warnings.some((w) => /unknown/i.test(w))).toBe(true);
  });
});
