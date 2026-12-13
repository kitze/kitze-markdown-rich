import { describe, expect, it } from "vitest";

import { extractMarkdownExcerpt } from "../excerpt";

describe("extractMarkdownExcerpt", () => {
  it("strips markdown syntax into clean plain text", () => {
    const markdown = [
      "---",
      "title: Hello",
      "---",
      "",
      "# Welcome to **Kitze** *Markdown*",
      "",
      "Read the [documentation](https://kitze.io/docs) or check ~~old~~ `inline_code` and snake_case_name.",
      "",
      "![Hero banner](https://example.com/hero.png)",
      "",
      "> Quoted wisdom with footnote[^1].",
      "",
      "```ts",
      "const hidden = 42;",
      "```",
      "",
      "| Name | Status |",
      "| --- | :---: |",
      "| Alpha | Ready |",
      "",
      "- [x] Shipped feature",
      "- [ ] Next milestone",
      "",
      "<div>Raw <strong>HTML</strong> note</div>",
      "",
      "[^1]: Footnote body text that should not appear.",
    ].join("\n");

    const excerpt = extractMarkdownExcerpt(markdown);

    expect(excerpt).toContain("Welcome to Kitze Markdown");
    expect(excerpt).toContain(
      "Read the documentation or check old inline_code and snake_case_name.",
    );
    expect(excerpt).toContain("Quoted wisdom with footnote.");
    expect(excerpt).toContain("Name Status Alpha Ready");
    expect(excerpt).toContain("Shipped feature Next milestone");
    expect(excerpt).toContain("Raw HTML note");

    expect(excerpt).not.toContain("title: Hello");
    expect(excerpt).not.toContain("const hidden");
    expect(excerpt).not.toContain("Hero banner");
    expect(excerpt).not.toContain("https://kitze.io/docs");
    expect(excerpt).not.toContain("[^1]");
    expect(excerpt).not.toContain("Footnote body text");
    expect(excerpt).not.toContain("<div>");
    expect(excerpt).not.toContain("---");
  });

  it("truncates to maxLength without mid-word chopping", () => {
    const md = "Building fast framework-agnostic React components for everyone today.";
    const excerpt = extractMarkdownExcerpt(md, { maxLength: 35 });

    expect(excerpt.length).toBeLessThanOrEqual(35);
    expect(excerpt).toBe("Building fast framework-agnostic…");
  });

  it("supports custom placeholders, ellipsis, and includeImageAlt", () => {
    const md = [
      "Intro",
      "![Architecture diagram](https://example.com/a.png)",
      "```mermaid",
      "graph TD",
      "  A --> B",
      "```",
      "```js",
      "console.log(1);",
      "```",
    ].join("\n");

    const excerpt = extractMarkdownExcerpt(md, {
      includeImageAlt: true,
      mermaidPlaceholder: "[Diagram]",
      codeBlockPlaceholder: "[Code]",
    });

    expect(excerpt).toBe("Intro Architecture diagram [Diagram] [Code]");

    const truncated = extractMarkdownExcerpt("One two three four five", {
      maxLength: 14,
      ellipsis: "...",
    });
    expect(truncated).toBe("One two...");
  });

  it("preserves literal backslashes while unescaping CommonMark punctuation once", () => {
    const md = [
      String.raw`Path C:\Users\Ada and regex /^\d+\s+\w+$/ stay intact.`,
      String.raw`Escaped \[brackets\](https://example.com) and \*not italic\* and \\*italic*.`,
    ].join(" ");

    const excerpt = extractMarkdownExcerpt(md);
    expect(excerpt).toBe(
      String.raw`Path C:\Users\Ada and regex /^\d+\s+\w+$/ stay intact. Escaped [brackets](https://example.com) and *not italic* and \italic.`,
    );
  });

  it("preserves literal HTML, Markdown, and pipe syntax inside inline code spans", () => {
    const md = [
      "Use `Array<T>` with `[label](https://example.com)` and `a | b`.",
      "Keep `*bold*`, `~~del~~`, `<!-- comment -->`, and `` `nested` `` literal.",
      "",
      "| Expr | Note |",
      "| --- | --- |",
      "| `x | y` | pipe \\| literal |",
    ].join("\n");

    const excerpt = extractMarkdownExcerpt(md);
    expect(excerpt).toContain("Use Array<T> with [label](https://example.com) and a | b.");
    expect(excerpt).toContain("Keep *bold*, ~~del~~, <!-- comment -->, and `nested` literal.");
    expect(excerpt).toContain("Expr Note x | y pipe | literal");
  });

  it("truncates Unicode emoji, supplementary characters, and combining marks without malformed surrogates", () => {
    const isWellFormedUtf16 = (s: string): boolean => {
      for (let i = 0; i < s.length; i += 1) {
        const code = s.charCodeAt(i);
        if (code >= 0xd800 && code <= 0xdbff) {
          const next = s.charCodeAt(i + 1);
          if (!(next >= 0xdc00 && next <= 0xdfff)) {
            return false;
          }
          i += 1;
        } else if (code >= 0xdc00 && code <= 0xdfff) {
          return false;
        }
      }
      return true;
    };

    const emojiText = "Hi 🚀🚀🚀🚀";
    for (let maxLength = 1; maxLength <= emojiText.length; maxLength += 1) {
      const out = extractMarkdownExcerpt(emojiText, { maxLength });
      expect(out.length).toBeLessThanOrEqual(maxLength);
      expect(isWellFormedUtf16(out)).toBe(true);
    }

    const combiningText = "cafe\u0301 creme";
    const truncatedCombining = extractMarkdownExcerpt(combiningText, {
      maxLength: 5,
    });
    expect(truncatedCombining.length).toBeLessThanOrEqual(5);
    expect(isWellFormedUtf16(truncatedCombining)).toBe(true);
    // Should not split `e` from its combining acute accent `\u0301`.
    expect(truncatedCombining).toBe("caf…");

    const customEmojiEllipsis = extractMarkdownExcerpt("Hello world", {
      maxLength: 1,
      ellipsis: "🚀",
    });
    expect(customEmojiEllipsis.length).toBeLessThanOrEqual(1);
    expect(isWellFormedUtf16(customEmojiEllipsis)).toBe(true);
  });
});
