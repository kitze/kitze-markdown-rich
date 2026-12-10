import { afterEach, describe, expect, it, vi } from "vitest";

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
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const runSanitizerSuite = (modeLabel: string, withoutDom: boolean) => {
    describe(`(${modeLabel})`, () => {
      const sanitize = (input: string) => {
        if (withoutDom) {
          vi.stubGlobal("DOMParser", undefined);
        }
        try {
          return sanitizeMermaidSvg(input);
        } finally {
          if (withoutDom) {
            vi.unstubAllGlobals();
          }
        }
      };

      it("strips dangerous tags, event handlers, and unsafe hrefs while preserving valid SVG", () => {
        const dirty =
          '<svg viewBox="0 0 100 100" onload="alert(1)"><script>alert(2)</script><g onclick=\'evil()\'><a xlink:href="javascript:alert(3)" href="https://example.com"><rect width="10" height="10" /></a></g><iframe src="https://evil.com"></iframe></svg>';
        const clean = sanitize(dirty);

        expect(clean).not.toContain("<script");
        expect(clean).not.toContain("<iframe");
        expect(clean).not.toContain("onload");
        expect(clean).not.toContain("onclick");
        expect(clean).not.toContain("javascript:");
        expect(clean).toContain('href="https://example.com"');
        expect(clean).toContain("<rect");
      });

      it("blocks slash-separated event handlers like <svg/onload=...>", () => {
        const clean = sanitize('<svg/onload=alert(1)><rect width="10" height="10"/></svg>');
        expect(clean.toLowerCase()).not.toContain("onload");
        expect(clean.toLowerCase()).not.toContain("alert(");
        expect(clean).toContain("<svg");
        expect(clean).toContain("<rect");
      });

      it("blocks unquoted href=javascript:... and xlink:href=javascript:...", () => {
        const clean = sanitize(
          '<svg><a href=javascript:alert(1)><text>one</text></a><a xlink:href=javascript:alert(2)><text>two</text></a></svg>',
        );
        expect(clean.toLowerCase()).not.toContain("javascript");
        expect(clean.toLowerCase()).not.toContain("href");
        expect(clean).toContain("one");
        expect(clean).toContain("two");
      });

      it.each([
        '<svg><a href="javascript&colon;alert(1)"><text>x</text></a></svg>',
        '<svg><a href="JAVASCRIPT&COLON;alert(1)"><text>x</text></a></svg>',
        '<svg><a href="java&#115;cript&#58;alert(1)"><text>x</text></a></svg>',
        '<svg><a href="java&#x73;cript&#x3a;alert(1)"><text>x</text></a></svg>',
        '<svg><a href="&#106avascript&#58alert(1)"><text>x</text></a></svg>',
        '<svg><a href="java&amp;#115;cript&amp;colon;alert(1)"><text>x</text></a></svg>',
        '<svg><a xlink:href="java&#09;script&colon;alert(1)"><text>x</text></a></svg>',
      ])("blocks HTML-entity-encoded javascript URL %s", (payload) => {
        const clean = sanitize(payload);
        expect(clean.toLowerCase()).not.toContain("href");
        expect(clean.toLowerCase()).not.toContain("javascript");
        expect(clean.toLowerCase()).not.toContain("alert");
      });

      it("blocks SMIL animation elements (<set>, <animate>, <animateTransform>, <animateMotion>)", () => {
        const dirty = [
          "<svg>",
          '<set attributeName="onmouseover" to="alert(1)" />',
          '<animate attributeName="href" values="javascript:alert(1)" />',
          '<animateTransform attributeName="transform" type="rotate" from="0" to="360" onbegin="alert(1)" />',
          '<animateMotion path="M0,0 L10,10" onend="alert(1)" />',
          '<rect width="10" height="10" />',
          "</svg>",
        ].join("");
        const clean = sanitize(dirty);
        expect(clean.toLowerCase()).not.toContain("<set");
        expect(clean.toLowerCase()).not.toContain("<animate");
        expect(clean.toLowerCase()).not.toContain("onbegin");
        expect(clean.toLowerCase()).not.toContain("onend");
        expect(clean.toLowerCase()).not.toContain("alert(");
        expect(clean).toContain("<rect");
      });

      it.each([
        [
          "foreignObject",
          '<svg viewBox="0 0 100 100"><g><rect width="20" height="20" /><text>Safe</text></g><foreignObject width="100" height="100"><div xmlns="http://www.w3.org/1999/xhtml"><img src="x" onerror="alert(1)" /></div></foreignObject></svg>',
          ["<foreignobject", "<img", "onerror", "alert("],
        ],
        [
          "style",
          '<style>body { background: red; }</style><svg viewBox="0 0 100 100"><style>@import url(https://evil.com/x.css);</style><rect width="20" height="20" /><text>Safe</text></svg>',
          ["<style", "@import", "evil.com"],
        ],
        [
          "script",
          '<svg viewBox="0 0 100 100"><script>alert(1)</script><rect width="20" height="20" /><text>Safe</text></svg>',
          ["<script", "alert("],
        ],
        [
          "iframe",
          '<svg viewBox="0 0 100 100"><rect width="20" height="20" /><text>Safe</text><iframe src="https://evil.com"></iframe></svg>',
          ["<iframe", "evil.com"],
        ],
        [
          "object",
          '<svg viewBox="0 0 100 100"><rect width="20" height="20" /><text>Safe</text><object data="javascript:alert(1)"></object></svg>',
          ["<object", "javascript:", "alert("],
        ],
        [
          "embed",
          '<svg viewBox="0 0 100 100"><rect width="20" height="20" /><text>Safe</text><embed src="javascript:alert(1)" /></svg>',
          ["<embed", "javascript:", "alert("],
        ],
        [
          "link",
          '<svg viewBox="0 0 100 100"><rect width="20" height="20" /><text>Safe</text><link rel="stylesheet" href="https://evil.com/a.css" /></svg>',
          ["<link", "evil.com"],
        ],
        [
          "base",
          '<svg viewBox="0 0 100 100"><rect width="20" height="20" /><text>Safe</text><base href="https://evil.com/" /></svg>',
          ["<base", "evil.com"],
        ],
        [
          "form and input",
          '<svg viewBox="0 0 100 100"><rect width="20" height="20" /><text>Safe</text><form action="https://evil.com"><input name="token" value="secret" /></form></svg>',
          ["<form", "<input", "evil.com"],
        ],
        [
          "math",
          '<svg viewBox="0 0 100 100"><rect width="20" height="20" /><text>Safe</text><math><mtext><img src="x" onerror="alert(1)" /></mtext></math></svg>',
          ["<math", "<img", "onerror", "alert("],
        ],
        [
          "handler",
          '<svg viewBox="0 0 100 100"><rect width="20" height="20" /><text>Safe</text><handler type="application/ecmascript">alert(1)</handler></svg>',
          ["<handler", "alert("],
        ],
        [
          "listener",
          '<svg viewBox="0 0 100 100"><rect width="20" height="20" /><text>Safe</text><listener event="load" handler="#h" /></svg>',
          ["<listener"],
        ],
      ])("blocks dangerous <%s> element", (_label, dirty, forbiddenList) => {
        const clean = sanitize(dirty);
        const lower = clean.toLowerCase();
        for (const forbidden of forbiddenList) {
          expect(lower, `should strip ${forbidden}`).not.toContain(forbidden);
        }
        expect(clean).toContain("Safe");
        expect(clean).toContain("<rect");
      });

      it("strips all on* event attributes regardless of case or quoting", () => {
        const dirty =
          '<svg ONLOAD="alert(1)" onfocus=alert(2)><g onMouseOver=\'alert(3)\' onanimationstart="alert(4)" data-testid="ok"><text>Hi</text></g></svg>';
        const clean = sanitize(dirty);
        const lower = clean.toLowerCase();
        expect(lower).not.toContain("onload");
        expect(lower).not.toContain("onfocus");
        expect(lower).not.toContain("onmouseover");
        expect(lower).not.toContain("onanimationstart");
        expect(lower).not.toContain("alert(");
        expect(clean).toContain('data-testid="ok"');
        expect(clean).toContain("Hi");
      });

      it("blocks unsafe <use> external hrefs, title/desc mXSS, and malicious inline styles while preserving safe SVG", () => {
        const dirty = [
          '<svg viewBox="0 0 200 100" style="max-width: 100%; background: url(javascript:alert(1)); width: expression(alert(2))">',
          '<title><img src="x" onerror="alert(1)" />Diagram Title</title>',
          "<defs><marker id=\"arrow\"><path d=\"M0,0 L10,5 L0,10\" /></marker></defs>",
          '<use href="#arrow" />',
          '<use href="https://evil.com/x.svg#payload" />',
          '<path d="M0,0 L100,0" marker-end="url(#arrow)" fill="url(https://evil.com/leak)" />',
          "</svg>",
        ].join("");

        const clean = sanitize(dirty);
        const lower = clean.toLowerCase();
        expect(lower).not.toContain("<img");
        expect(lower).not.toContain("onerror");
        expect(lower).not.toContain("javascript:");
        expect(lower).not.toContain("expression(");
        expect(lower).not.toContain("evil.com");
        expect(clean).toContain("Diagram Title");
        expect(clean).toContain('href="#arrow"');
        expect(clean).toContain('marker-end="url(#arrow)"');
        expect(clean).toContain("max-width: 100%");
      });
    });
  };

  runSanitizerSuite("DOMParser mode", false);
  runSanitizerSuite("non-DOM fallback mode", true);
});
