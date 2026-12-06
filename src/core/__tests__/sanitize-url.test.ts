import { describe, expect, it } from "vitest";

import {
  isExternalUrl,
  isSafeUrl,
  sanitizeMermaidSvg,
  sanitizeUrl,
} from "../sanitize-url";

describe("sanitizeUrl", () => {
  it("allows safe protocols and relative URLs", () => {
    expect(sanitizeUrl("https://example.com/docs?q=1#top")).toBe(
      "https://example.com/docs?q=1#top",
    );
    expect(sanitizeUrl("http://localhost:3000/test")).toBe(
      "http://localhost:3000/test",
    );
    expect(sanitizeUrl("mailto:hi@kitze.io")).toBe("mailto:hi@kitze.io");
    expect(sanitizeUrl("tel:+1-555-0100")).toBe("tel:+1-555-0100");
    expect(sanitizeUrl("/docs/getting-started")).toBe("/docs/getting-started");
    expect(sanitizeUrl("./guide.md")).toBe("./guide.md");
    expect(sanitizeUrl("../parent/page")).toBe("../parent/page");
    expect(sanitizeUrl("#section-2")).toBe("#section-2");
    expect(sanitizeUrl("?tab=preview")).toBe("?tab=preview");
    expect(sanitizeUrl("docs/v1:draft")).toBe("docs/v1:draft");
  });

  it("blocks javascript, vbscript, data, and control-character/whitespace bypasses", () => {
    const blocked = [
      "javascript:alert(1)",
      "JAVASCRIPT:alert(1)",
      "   javascript:alert(1)",
      "java\nscript:alert(1)",
      "java\tscript:alert(1)",
      "java\r\nscript:alert(1)",
      "\u0000javascript:alert(1)",
      "j a v a s c r i p t:alert(1)",
      "vbscript:msgbox(1)",
      "  vb\nscript:msgbox(1)",
      "data:text/html,<script>alert(1)</script>",
      "data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+",
      "  da\tta:text/html,hi",
      "file:///etc/passwd",
      "blob:https://example.com/uuid",
      "ht tp://example.com",
      "//evil.example.com/phish",
      "/\\evil.example.com",
      "\\\\evil.example.com",
      "",
      "   ",
      "\n\t",
    ];

    for (const candidate of blocked) {
      expect(sanitizeUrl(candidate), `should block ${JSON.stringify(candidate)}`).toBeNull();
      expect(isSafeUrl(candidate)).toBe(false);
    }

    expect(sanitizeUrl(null)).toBeNull();
    expect(sanitizeUrl(undefined)).toBeNull();
  });

  it("supports custom options", () => {
    expect(
      sanitizeUrl("/local/path", { allowRelative: false }),
    ).toBeNull();
    expect(
      sanitizeUrl("//cdn.example.com/img.png", { allowProtocolRelative: true }),
    ).toBe("//cdn.example.com/img.png");
    expect(
      sanitizeUrl("/\\evil.com", { allowProtocolRelative: true }),
    ).toBeNull();
    expect(
      sanitizeUrl("slack://channel?team=T1", {
        allowedProtocols: ["https", "slack:"],
      }),
    ).toBe("slack://channel?team=T1");
  });

  it("identifies external http(s) URLs accurately", () => {
    expect(isExternalUrl("https://kitze.io")).toBe(true);
    expect(isExternalUrl("http://example.com")).toBe(true);
    expect(isExternalUrl("/docs")).toBe(false);
    expect(isExternalUrl("#anchor")).toBe(false);
    expect(isExternalUrl("mailto:hi@kitze.io")).toBe(false);
    expect(isExternalUrl("javascript:alert(1)")).toBe(false);
  });
});

describe("sanitizeMermaidSvg", () => {
  it("strips dangerous tags, event handlers, and unsafe hrefs while preserving valid SVG", () => {
    const dirty =
      '<svg viewBox="0 0 100 100" onload="alert(1)"><script>alert(2)</script><g onclick=\'evil()\'><a xlink:href="javascript:alert(3)" href="https://example.com"><rect width="10" height="10" /></a></g><iframe src="https://evil.com"></iframe></svg>';
    const clean = sanitizeMermaidSvg(dirty);

    expect(clean).not.toContain("<script");
    expect(clean).not.toContain("<iframe");
    expect(clean).not.toContain("onload");
    expect(clean).not.toContain("onclick");
    expect(clean).not.toContain("javascript:");
    expect(clean).toContain('href="https://example.com"');
    expect(clean).toContain("<rect");
  });
});
