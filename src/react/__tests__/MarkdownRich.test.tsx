import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import * as React from "react";
import { describe, expect, it, vi } from "vitest";

import { createMermaidRenderQueue } from "../../core/mermaid";
import { MarkdownExcerpt } from "../MarkdownExcerpt";
import { MarkdownRich, type MarkdownLinkProps } from "../MarkdownRich";
import type { MermaidApi } from "../mermaid-runtime";

describe("MarkdownRich", () => {
  it("renders GFM tables, task lists, and strikethrough", () => {
    const md = [
      "~old~ and ~~deleted~~ text.",
      "",
      "- [x] Done task",
      "- [ ] Open task",
      "",
      "| Package | Status |",
      "| --- | --- |",
      "| @kitze/markdown-rich | Ready |",
    ].join("\n");

    const { container } = render(<MarkdownRich content={md} />);

    const del = container.querySelector("del");
    expect(del?.textContent).toBe("old");

    const checkboxes = container.querySelectorAll<HTMLInputElement>(
      'input[type="checkbox"]',
    );
    expect(checkboxes).toHaveLength(2);
    expect(checkboxes[0]?.checked).toBe(true);
    expect(checkboxes[1]?.checked).toBe(false);

    expect(container.querySelector("[data-kitze-md-table-wrapper]")).toBeTruthy();
    expect(container.querySelector("table")).toBeTruthy();
    expect(screen.getByText("@kitze/markdown-rich")).toBeTruthy();
    expect(screen.getByText("Ready")).toBeTruthy();
  });

  it("blocks XSS URLs in links and images including control-char bypasses", () => {
    const md = [
      "[JS Link](javascript:alert(1))",
      "[Data Link](data:text/html,<script>alert(1)</script>)",
      "[VB Link](vbscript:msgbox(1))",
      "[Newline Bypass](java&#x0a;script:alert(1))",
      "![Bad Img](javascript:alert(1))",
      "![Bad Data Img](data:image/svg+xml,<svg onload=alert(1)>)",
      "[Safe Link](https://kitze.io)",
      "![Safe Img](https://example.com/ok.png)",
    ].join("\n\n");

    const { container } = render(<MarkdownRich content={md} />);

    const anchors = Array.from(container.querySelectorAll("a"));
    expect(anchors).toHaveLength(1);
    expect(anchors[0]?.getAttribute("href")).toBe("https://kitze.io");
    expect(anchors[0]?.getAttribute("rel")).toBe("noopener noreferrer");
    expect(anchors[0]?.getAttribute("target")).toBe("_blank");

    const unsafeLinks = container.querySelectorAll("[data-kitze-md-unsafe-link]");
    expect(unsafeLinks).toHaveLength(4);
    expect(screen.getByText("JS Link").tagName).toBe("SPAN");
    expect(screen.getByText("Newline Bypass").tagName).toBe("SPAN");

    const images = Array.from(container.querySelectorAll("img"));
    expect(images).toHaveLength(1);
    expect(images[0]?.getAttribute("src")).toBe("https://example.com/ok.png");
  });

  it("renders copyable CodeBlock for fenced code and keeps inline code inline", () => {
    const md = [
      "Use `inlineVar` here.",
      "",
      "```ts",
      "export const ok = true;",
      "```",
    ].join("\n");

    const { container } = render(<MarkdownRich content={md} />);

    const inlineCode = container.querySelector("[data-kitze-md-inline-code]");
    expect(inlineCode?.textContent).toBe("inlineVar");

    const codeBlock = container.querySelector("[data-kitze-md-code-block]");
    expect(codeBlock?.getAttribute("data-language")).toBe("ts");
    expect(screen.getByRole("button", { name: "Copy code" })).toBeTruthy();
    expect(screen.getByText("export const ok = true;")).toBeTruthy();
  });

  it("renders prettyLinks chips for bare external URLs while keeping custom anchor text and safe favicons", () => {
    const md = [
      "https://github.com/kitze/kitze-hotkeys/pull/42",
      "",
      "https://x.com/thekitze/status/1900000000000",
      "",
      "[Custom Label](https://www.youtube.com/watch?v=dQw4w9WgXcQ)",
    ].join("\n");

    const { container } = render(
      <MarkdownRich
        content={md}
        prettyLinks
        getPrettyLinkFavicon={(url) =>
          url.includes("github.com")
            ? "https://icons.example.com/github.png"
            : "javascript:alert(1)"
        }
      />,
    );

    const prettyLinks = Array.from(
      container.querySelectorAll<HTMLAnchorElement>("[data-kitze-md-pretty-link]"),
    );
    expect(prettyLinks).toHaveLength(3);

    expect(prettyLinks[0]?.textContent).toBe("kitze/kitze-hotkeys#42");
    expect(prettyLinks[0]?.getAttribute("data-provider")).toBe("github");
    expect(prettyLinks[0]?.getAttribute("rel")).toBe("noopener noreferrer");
    expect(prettyLinks[0]?.getAttribute("target")).toBe("_blank");

    // Only the safe favicon URL is rendered; the javascript: favicon is blocked.
    const favicons = container.querySelectorAll("[data-kitze-md-pretty-link-favicon]");
    expect(favicons).toHaveLength(1);
    expect(favicons[0]?.getAttribute("src")).toBe(
      "https://icons.example.com/github.png",
    );

    expect(prettyLinks[1]?.textContent).toBe("@thekitze on X");
    expect(prettyLinks[1]?.getAttribute("data-provider")).toBe("x");

    expect(prettyLinks[2]?.textContent).toBe("Custom Label");
    expect(prettyLinks[2]?.getAttribute("data-provider")).toBe("youtube");
  });

  it("renders @mentions and #hashtags in text nodes without touching code, links, or emails", () => {
    const CustomLink = ({ href, children, ...props }: MarkdownLinkProps) => (
      <a data-custom-router="true" href={href} {...props}>
        {children}
      </a>
    );

    const md = [
      "# Heading with @headUser and #headTag",
      "",
      "Shoutout to @kitze for #React and #typescript!",
      "",
      "> Quote from @quoteUser about #quoteTag",
      "",
      "Email kitze@example.com or click [@insideLink](/users/kitze) or [@extLink](https://example.com) or `#insideInline` and `@insideInline`.",
      "",
      "```ts",
      "const s = '@insideBlock #insideBlock';",
      "```",
    ].join("\n");

    const { container } = render(
      <MarkdownRich
        content={md}
        Link={CustomLink}
        renderMention={(username) => (
          <a data-testid={`mention-${username}`} href={`/u/${username}`}>
            @{username}
          </a>
        )}
        renderHashtag={(tag, { slug }) => (
          <a data-testid={`tag-${slug}`} href={`/tags/${slug}`}>
            #{tag}
          </a>
        )}
      />,
    );

    expect(screen.getByTestId("mention-headUser").getAttribute("href")).toBe(
      "/u/headUser",
    );
    expect(screen.getByTestId("tag-headtag").getAttribute("href")).toBe(
      "/tags/headtag",
    );
    expect(screen.getByTestId("mention-kitze").getAttribute("href")).toBe(
      "/u/kitze",
    );
    expect(screen.getByTestId("mention-quoteUser").getAttribute("href")).toBe(
      "/u/quoteUser",
    );
    expect(screen.getByTestId("tag-quotetag").getAttribute("href")).toBe(
      "/tags/quotetag",
    );
    expect(screen.getByTestId("tag-react").getAttribute("href")).toBe(
      "/tags/react",
    );
    expect(screen.getByTestId("tag-typescript").getAttribute("href")).toBe(
      "/tags/typescript",
    );

    expect(screen.queryByTestId("mention-insideLink")).toBeNull();
    expect(screen.queryByTestId("mention-extLink")).toBeNull();
    expect(screen.queryByTestId("mention-insideInline")).toBeNull();
    expect(screen.queryByTestId("mention-insideBlock")).toBeNull();
    expect(screen.queryByTestId("tag-insideInline")).toBeNull();
    expect(screen.queryByTestId("tag-insideBlock")).toBeNull();
    expect(container.textContent).toContain("kitze@example.com");
  });

  it("routes internal links through custom Link prop and invokes onLinkClick", () => {
    const CustomLink = vi.fn(({ href, children, ...props }: MarkdownLinkProps) => (
      <a data-testid="router-link" href={href} {...props}>
        {children}
      </a>
    ));
    const onLinkClick = vi.fn((event: React.MouseEvent<HTMLAnchorElement>) => {
      event.preventDefault();
    });

    const md = "[Docs](/docs/intro) and [External](https://kitze.io)";
    render(
      <MarkdownRich
        content={md}
        Link={CustomLink}
        onLinkClick={onLinkClick}
      />,
    );

    const routerLink = screen.getByTestId("router-link");
    expect(routerLink.getAttribute("href")).toBe("/docs/intro");
    expect(routerLink.getAttribute("target")).toBeNull();

    fireEvent.click(routerLink);
    expect(onLinkClick).toHaveBeenCalledWith(
      expect.anything(),
      "/docs/intro",
      { external: false },
    );

    const externalLink = screen.getByRole("link", { name: "External" });
    expect(externalLink.getAttribute("target")).toBe("_blank");
    expect(externalLink.getAttribute("rel")).toBe("noopener noreferrer");

    fireEvent.click(externalLink);
    expect(onLinkClick).toHaveBeenCalledWith(
      expect.anything(),
      "https://kitze.io",
      { external: true },
    );
  });

  it("delegates fenced mermaid blocks to MermaidDiagram and enforces mermaidMaxDiagrams", async () => {
    const loadMermaid = vi.fn(async (): Promise<MermaidApi> => ({
      initialize: vi.fn(),
      render: vi.fn(async (_id, src) => ({
        svg: `<svg><text>${src}</text></svg>`,
      })),
    }));

    const md = [
      "```mermaid",
      "graph TD",
      "  One --> Two",
      "```",
      "",
      "```mermaid",
      "graph TD",
      "  Three --> Four",
      "```",
    ].join("\n");

    const { container } = render(
      <MarkdownRich
        content={md}
        mermaidMaxDiagrams={1}
        loadMermaid={loadMermaid}
      />,
    );

    await waitFor(() => {
      const diagrams = container.querySelectorAll("[data-kitze-md-mermaid]");
      expect(diagrams).toHaveLength(2);
      expect(diagrams[0]?.getAttribute("data-kitze-md-mermaid-state")).toBe(
        "ready",
      );
      expect(diagrams[1]?.getAttribute("data-kitze-md-mermaid-state")).toBe(
        "budget-exceeded",
      );
    });

    expect(loadMermaid).toHaveBeenCalledTimes(1);
    expect(
      container.querySelectorAll("[data-kitze-md-mermaid]")[1]?.textContent,
    ).toContain("Three --> Four");
  });

  it("renders mermaid blocks as ordinary CodeBlock when enableMermaid is false", () => {
    const md = "```mermaid\ngraph TD\n  A --> B\n```";
    const { container } = render(
      <MarkdownRich content={md} enableMermaid={false} />,
    );

    expect(container.querySelector("[data-kitze-md-mermaid]")).toBeNull();
    const block = container.querySelector("[data-kitze-md-code-block]");
    expect(block?.getAttribute("data-language")).toBe("mermaid");
  });

  it("accepts children, forwards renderCode to CodeBlock, and applies classNames slots", () => {
    const { container } = render(
      <MarkdownRich
        className="outer-md"
        classNames={{
          root: "slot-root",
          p: "slot-p",
          codeBlock: { root: "slot-code-root" },
        }}
        renderCode={(code, lang) => (
          <pre data-testid="custom-highlighter" data-lang={lang}>
            {code}
          </pre>
        )}
      >
        {"Paragraph text\n\n```js\nconsole.log('hi');\n```"}
      </MarkdownRich>,
    );

    const root = container.querySelector("[data-kitze-md-root]");
    expect(root?.className).toContain("slot-root");
    expect(root?.className).toContain("outer-md");
    expect(container.querySelector("p")?.className).toContain("slot-p");
    expect(
      container.querySelector("[data-kitze-md-code-block]")?.className,
    ).toContain("slot-code-root");
    expect(screen.getByTestId("custom-highlighter").getAttribute("data-lang")).toBe(
      "js",
    );
  });

  it("keeps stateful MermaidDiagram mounted across rerenders with newly allocated classNames", async () => {
    const queue = createMermaidRenderQueue({ concurrency: 1, maxRenders: 1 });
    const loadMermaid = vi.fn(async (): Promise<MermaidApi> => ({
      initialize: vi.fn(),
      render: vi.fn().mockResolvedValue({
        svg: "<svg><text>Persistent</text></svg>",
      }),
    }));
    const md = "Hello\n\n```mermaid\ngraph TD\n  A --> B\n```";

    const { container, rerender } = render(
      <MarkdownRich
        content={md}
        mermaidQueue={queue}
        loadMermaid={loadMermaid}
        classNames={{ p: "paragraph", mermaid: { root: "diagram-box" } }}
        onLinkClick={() => {}}
      />,
    );

    await waitFor(() => {
      expect(
        container
          .querySelector("[data-kitze-md-mermaid]")
          ?.getAttribute("data-kitze-md-mermaid-state"),
      ).toBe("ready");
    });
    expect(loadMermaid).toHaveBeenCalledTimes(1);

    // Rerender with freshly allocated equivalent objects and callbacks.
    rerender(
      <MarkdownRich
        content={md}
        mermaidQueue={queue}
        loadMermaid={loadMermaid}
        classNames={{ p: "paragraph-v2", mermaid: { root: "diagram-box-v2" } }}
        onLinkClick={() => {}}
      />,
    );

    const figure = container.querySelector("[data-kitze-md-mermaid]");
    expect(figure?.getAttribute("data-kitze-md-mermaid-state")).toBe("ready");
    expect(figure?.className).toContain("diagram-box-v2");
    expect(container.querySelector("p")?.className).toContain("paragraph-v2");
    expect(loadMermaid).toHaveBeenCalledTimes(1);
  });

  it("preserves linked images and formatted content when prettyLinks is enabled", () => {
    const md =
      "[![Logo](/logo.png)](https://example.com) and [**Docs**](https://example.com)";
    const { container } = render(<MarkdownRich content={md} prettyLinks />);

    const prettyLinks = container.querySelectorAll("[data-kitze-md-pretty-link]");
    expect(prettyLinks).toHaveLength(2);

    const img = prettyLinks[0]?.querySelector("img");
    expect(img).toBeTruthy();
    expect(img?.getAttribute("src")).toBe("/logo.png");
    expect(img?.getAttribute("alt")).toBe("Logo");

    const strong = prettyLinks[1]?.querySelector("strong");
    expect(strong?.textContent).toBe("Docs");
  });

  it("routes relative routes to custom Link but keeps mailto:, tel:, and custom URI schemes on native anchors", () => {
    const CustomLink = vi.fn(({ href, children, ...props }: MarkdownLinkProps) => (
      <a data-custom-router="true" href={href} {...props}>
        {children}
      </a>
    ));

    const md = [
      "[Docs](/docs)",
      "[Email](mailto:hi@kitze.io)",
      "[Call](tel:+1-555-0100)",
      "[Slack](slack://channel?team=T1)",
    ].join(" ");

    const { container } = render(
      <MarkdownRich
        content={md}
        Link={CustomLink}
        sanitizeUrlOptions={{
          allowedProtocols: ["http:", "https:", "mailto:", "tel:", "slack:"],
        }}
      />,
    );

    const routerLinks = container.querySelectorAll('[data-custom-router="true"]');
    expect(routerLinks).toHaveLength(1);
    expect(routerLinks[0]?.getAttribute("href")).toBe("/docs");

    const emailLink = screen.getByRole("link", { name: "Email" });
    expect(emailLink.getAttribute("href")).toBe("mailto:hi@kitze.io");
    expect(emailLink.getAttribute("data-custom-router")).toBeNull();

    const callLink = screen.getByRole("link", { name: "Call" });
    expect(callLink.getAttribute("href")).toBe("tel:+1-555-0100");
    expect(callLink.getAttribute("data-custom-router")).toBeNull();

    const slackLink = screen.getByRole("link", { name: "Slack" });
    expect(slackLink.getAttribute("href")).toBe("slack://channel?team=T1");
    expect(slackLink.getAttribute("data-custom-router")).toBeNull();
  });

  it("decorates mentions and hashtags once inside blockquotes and loose lists when returning <span>", () => {
    const renderMention = vi.fn((username: string) => (
      <span data-mention={username}>@{username}</span>
    ));
    const renderHashtag = vi.fn((tag: string) => (
      <span data-hashtag={tag}>#{tag}</span>
    ));

    const md = [
      "> Quote mentioning @alice about #perf",
      "",
      "> > Nested quote for @bob",
      "",
      "- First loose item with @carol",
      "",
      "  Second paragraph with #react",
    ].join("\n");

    const { container } = render(
      <MarkdownRich
        content={md}
        renderMention={renderMention}
        renderHashtag={renderHashtag}
      />,
    );

    expect(renderMention).toHaveBeenCalledTimes(3);
    expect(renderHashtag).toHaveBeenCalledTimes(2);
    expect(container.querySelectorAll("[data-mention='alice']")).toHaveLength(1);
    expect(container.querySelectorAll("[data-mention='bob']")).toHaveLength(1);
    expect(container.querySelectorAll("[data-mention='carol']")).toHaveLength(1);
    expect(container.querySelectorAll("[data-hashtag='perf']")).toHaveLength(1);
    expect(container.querySelectorAll("[data-hashtag='react']")).toHaveLength(1);
    expect(container.querySelector("[data-mention] [data-mention]")).toBeNull();
    expect(container.querySelector("[data-hashtag] [data-hashtag]")).toBeNull();
  });
});

describe("MarkdownExcerpt", () => {
  it("renders stripped plain-text excerpt with configurable tag and maxLength", () => {
    const { container } = render(
      <MarkdownExcerpt
        as="span"
        className="preview"
        maxLength={32}
        content={"# Title\n\nSome **bold** [link](https://kitze.io) preview text."}
      />,
    );

    const el = container.querySelector("[data-kitze-md-excerpt]");
    expect(el?.tagName).toBe("SPAN");
    expect(el?.className).toBe("preview");
    expect(el?.textContent).toBe("Title Some bold link preview…");
  });

  it("also accepts children as markdown input", () => {
    render(<MarkdownExcerpt>{"Hello **world**!"}</MarkdownExcerpt>);
    expect(screen.getByText("Hello world!")).toBeTruthy();
  });
});
