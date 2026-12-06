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
});
