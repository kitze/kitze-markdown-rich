# @kitze/markdown-rich

Framework-agnostic React 19 + TypeScript rich Markdown renderer with GitHub Flavored Markdown (GFM), strict XSS URL sanitization, copyable code blocks, pretty link chips, mention and hashtag renderers, plain-text excerpts, and zero-KB optional Mermaid diagrams.

Zero lock-in to Next.js, Inertia, TanStack, tRPC, Tailwind, or any UI component library.

## Features

- **GFM out of the box:** Tables (with scroll wrapper), task lists, strikethrough, and autolinks via `react-markdown` and `remark-gfm`.
- **XSS URL sanitization:** Blocks `javascript:`, `vbscript:`, `data:`, protocol-relative bypasses, and control-character or whitespace obfuscations (such as `java\nscript:`) in both links and images.
- **Copyable code blocks (`<CodeBlock />`):** Language badge, clipboard copy button with feedback, and a `renderCode` hook to plug in Shiki, Prism, or any syntax highlighter.
- **Zero-KB optional Mermaid (`<MermaidDiagram />`):** `mermaid` is an optional peer dependency dynamically imported (`import("mermaid")`) only when a diagram actually renders. Includes a serialized concurrency queue, per-document render budget, dark/light theme auto-sync, `securityLevel: "strict"` with SVG sanitization, and raw source fallback on errors or when `mermaid` is not installed.
- **Pretty link chips (`prettyLinks`):** Formats bare external URLs (GitHub repos/PRs/issues/commits/files, X/Twitter, YouTube, and generic domains) into clean readable labels while preserving custom anchor text.
- **Mentions and hashtags (`renderMention`, `renderHashtag`):** Safely renders `@username` and `#topic` tokens in text nodes without touching code blocks, inline code, existing links, URLs, or email addresses.
- **Plain-text excerpts (`extractMarkdownExcerpt`, `<MarkdownExcerpt />`):** Strips Markdown syntax (frontmatter, code fences, headings, emphasis, images, links, tables, blockquotes, HTML tags, footnotes) and truncates cleanly without mid-word chopping.
- **Router-agnostic `Link` prop:** Plug in `next/link`, TanStack Router `Link`, or `@inertiajs/react` `Link` for internal navigation while keeping external links opening safely with `rel="noopener noreferrer"`.
- **Clean styling hooks:** Unstyled semantic markup with `className`, `classNames` slots, and `data-kitze-md-*` attributes.
- **RSC and Node safe `./core` subpath:** Import pure parsing, sanitization, excerpt, and queue utilities from `@kitze/markdown-rich/core` without `"use client"`.

## Install

```bash
pnpm add @kitze/markdown-rich
```

Peer dependencies: `react >= 19`, `react-dom >= 19`.

To enable Mermaid diagram rendering, install the optional peer dependency:

```bash
pnpm add mermaid
```

Apps that do not install `mermaid` pay 0 KB for Mermaid and gracefully fall back to showing the raw diagram source if a ` ```mermaid ` block appears.

## Quick Start

```tsx
import { MarkdownRich } from "@kitze/markdown-rich";

export function PostBody({ markdown }: { markdown: string }) {
  return (
    <MarkdownRich
      content={markdown}
      prettyLinks
      className="prose"
    />
  );
}
```

You can also pass the Markdown string as `children`:

```tsx
<MarkdownRich>{markdown}</MarkdownRich>
```

## Multi-Framework Examples

### Next.js (App Router)

Use `@kitze/markdown-rich/core` directly in Server Components for excerpts or metadata, and pass `next/link` to `<MarkdownRich />` in Client Components:

```tsx
// app/posts/[slug]/page.tsx (Server Component)
import { extractMarkdownExcerpt } from "@kitze/markdown-rich/core";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const post = await getPost((await params).slug);
  return {
    title: post.title,
    description: extractMarkdownExcerpt(post.markdown, { maxLength: 160 }),
  };
}
```

```tsx
// components/post-markdown.tsx (Client Component)
"use client";

import Link from "next/link";
import { MarkdownRich } from "@kitze/markdown-rich";

export function PostMarkdown({ markdown }: { markdown: string }) {
  return (
    <MarkdownRich
      content={markdown}
      Link={Link}
      prettyLinks
      mermaidTheme="auto"
    />
  );
}
```

### TanStack Router

Wrap TanStack Router's `Link` (which uses `to` instead of `href`) in a one-line adapter:

```tsx
import { Link as RouterLink } from "@tanstack/react-router";
import { MarkdownRich, type MarkdownLinkProps } from "@kitze/markdown-rich";

function TanStackMarkdownLink({ href, children, ...props }: MarkdownLinkProps) {
  return (
    <RouterLink to={href} {...props}>
      {children}
    </RouterLink>
  );
}

export function DocPage({ markdown }: { markdown: string }) {
  return <MarkdownRich content={markdown} Link={TanStackMarkdownLink} />;
}
```

### Laravel + Inertia

`@inertiajs/react`'s `Link` accepts `href` directly:

```tsx
import { Link as InertiaLink } from "@inertiajs/react";
import { MarkdownRich } from "@kitze/markdown-rich";

export function ThreadMessage({ body }: { body: string }) {
  return (
    <MarkdownRich
      content={body}
      Link={InertiaLink}
      prettyLinks
    />
  );
}
```

## Mermaid Lazy Loading and Budgets

Mermaid is marked as an optional peer dependency and kept external in the package bundle. The dynamic `import("mermaid")` call runs only when a `<MermaidDiagram />` mounts and renders:

- **Zero overhead when unused:** Documents without ` ```mermaid ` fences never load Mermaid.
- **Optional click-to-render (`mermaidLazy`):** Set `mermaidLazy` on `<MarkdownRich />` (or `lazy` on `<MermaidDiagram />`) to wait for a user click before importing Mermaid.
- **Serialized render queue:** Mermaid mutates global configuration on `mermaid.initialize()`. A shared queue (`concurrency: 1`) serializes renders so concurrent diagrams with different themes cannot collide.
- **Per-document budget:** `<MarkdownRich />` enforces `mermaidMaxDiagrams` (default `4`), `mermaidMaxDiagramChars` (default `10000`), and `mermaidMaxTotalChars` (default `20000`). Excess blocks render a budget-exceeded fallback with raw source without loading Mermaid.
- **Theme sync (`theme="auto"`):** Tracks `.dark` / `.light` classes, `data-theme`, `data-color-scheme`, and `prefers-color-scheme: dark` live via `MutationObserver` and `matchMedia`.
- **Strict security:** Initializes Mermaid with `securityLevel: "strict"` and `flowchart.htmlLabels: false`, then passes rendered SVG output through `sanitizeMermaidSvg()`.
- **Custom bundle or testing (`loadMermaid`):** Pass `loadMermaid={async () => myMermaidInstance}` to supply a custom build or mock in tests.

```tsx
import { MarkdownRich } from "@kitze/markdown-rich";

export function ArchitectureDoc({ markdown }: { markdown: string }) {
  return (
    <MarkdownRich
      content={markdown}
      enableMermaid
      mermaidMaxDiagrams={6}
      mermaidTheme="auto"
      mermaidLazy={false}
    />
  );
}
```

## Mentions, Hashtags, and Pretty Links

```tsx
import { MarkdownRich } from "@kitze/markdown-rich";

export function CommunityPost({ content }: { content: string }) {
  return (
    <MarkdownRich
      content={content}
      prettyLinks
      prettyLinkOptions={{ maxLength: 42 }}
      renderMention={(username) => (
        <a href={`/u/${encodeURIComponent(username)}`} className="mention">
          @{username}
        </a>
      )}
      renderHashtag={(tag, { slug }) => (
        <a href={`/topics/${encodeURIComponent(slug)}`} className="hashtag">
          #{tag}
        </a>
      )}
    />
  );
}
```

Mentions and hashtags are never matched inside fenced code blocks, inline code, existing links, URLs (such as `https://example.com/docs#section` or `https://x.com/@handle`), or email addresses (`user@example.com`).

## Custom Syntax Highlighting (`renderCode`)

`<CodeBlock />` works standalone or through `<MarkdownRich renderCode={...} />`, letting you keep the header and copy button while rendering highlighted tokens with Shiki or Prism:

```tsx
import { CodeBlock, MarkdownRich } from "@kitze/markdown-rich";

<MarkdownRich
  content={markdown}
  renderCode={(code, language) => (
    <MyHighlighter code={code} language={language ?? "text"} />
  )}
/>;

<CodeBlock
  code="const ready = true;"
  language="typescript"
  onCopy={(code, lang) => console.log("Copied", lang, code.length)}
/>;
```

## Plain-Text Excerpts

```tsx
import { extractMarkdownExcerpt } from "@kitze/markdown-rich/core";
import { MarkdownExcerpt } from "@kitze/markdown-rich";

const plain = extractMarkdownExcerpt("# Hello **world**\n\nRead [docs](https://kitze.io).", {
  maxLength: 30,
});
// "Hello world Read docs."

export function PostCardPreview({ markdown }: { markdown: string }) {
  return (
    <MarkdownExcerpt
      content={markdown}
      maxLength={140}
      className="text-sm text-muted"
    />
  );
}
```

## Subpath Exports

| Subpath | Contents | Environment |
| --- | --- | --- |
| `@kitze/markdown-rich` | Everything from `./core` and `./react` | Client (`"use client"`) |
| `@kitze/markdown-rich/core` | Pure parsing, URL/SVG sanitization, Mermaid extraction & queue, pretty-link formatting, excerpt extraction, mention/hashtag tokenization | Universal (Node, Edge, RSC, Browser; no `"use client"`) |
| `@kitze/markdown-rich/react` | `MarkdownRich`, `CodeBlock`, `MermaidDiagram`, `MarkdownExcerpt`, rich-text tree transform, Mermaid runtime hooks | Client (`"use client"`) |

## API Reference

### Core (`@kitze/markdown-rich/core`)

- `sanitizeUrl(url, options?)`: Validates and cleans a URL, returning `string | null`. Blocks `javascript:`, `vbscript:`, `data:`, backslash/protocol-relative bypasses, and control-character/whitespace bypasses. Options: `allowedProtocols`, `allowRelative` (default `true`), `allowProtocolRelative` (default `false`).
- `isSafeUrl(url, options?)`: Boolean shorthand around `sanitizeUrl`.
- `isExternalUrl(url)`: Returns `true` for safe `http:` and `https:` URLs.
- `sanitizeMermaidSvg(svg)`: Strips dangerous tags (`<script>`, `<iframe>`, `<object>`, `<embed>`), inline `on*` event handlers, and unsafe `href` / `xlink:href` schemes from SVG markup.
- `extractMermaidBlocks(markdown)`: Pure CommonMark-aware parser returning `MermaidBlock[]` (`index`, `code`, `fence`, `fenceLength`, `info`, `meta`, `startLine`, `endLine`, `length`) for backtick and tilde `mermaid` fences without false positives inside nested outer fences.
- `createMermaidRenderQueue(options?)`: Creates a concurrency-limited, budget-enforced async queue (`concurrency`, `maxRenders`, `maxSourceLength`) returning `{ enqueue, getStats, resetBudget, clearPending }`. Rejects excess or oversized jobs with `MermaidBudgetExceededError`.
- `limitMermaidBlocks(root, options?)` and `createMermaidBudgetPlugin(options?)`: AST walker and remark plugin enforcing per-document diagram count and character budgets.
- `formatPrettyLinkLabel(url, options?)`: Converts URLs into readable chip labels (GitHub repos/PRs/issues/commits/files, X/Twitter posts & profiles, YouTube videos & channels, generic domain + clean path truncation). Options: `maxLength` (default `48`), `stripWww`, `includeProtocol`, `stripTrackingParams`, `customFormatters`.
- `parsePrettyLink(url, options?)`: Returns `{ href, label, host, provider, isExternal } | null`.
- `shortUrl(href)` and `isBareUrlLink(href, linkText)`: Compact URL formatter and bare-URL link detector.
- `extractMarkdownExcerpt(markdown, options?)`: Strips Markdown syntax into plain text. Options: `maxLength`, `ellipsis` (default `"…"`), `codeBlockPlaceholder`, `mermaidPlaceholder`, `includeImageAlt`.
- `splitMentionsAndHashtags(text, options?)`: Splits text into `RichTextToken[]` (`text`, `mention`, `hashtag`) while skipping fenced code blocks, inline code, URLs, emails, numeric `#123` refs, and HTML entities.
- `extractMentions(text, options?)` and `extractHashtags(text, options?)`: Deduplicated extraction helpers.

### React (`@kitze/markdown-rich/react`)

- `<MarkdownRich />`: Main Markdown component. Key props: `content`, `children`, `className`, `classNames`, `sanitizeUrlOptions`, `externalLinksNewTab`, `prettyLinks`, `prettyLinkOptions`, `getPrettyLinkFavicon`, `Link`, `onLinkClick`, `renderMention`, `renderHashtag`, `codeCopyable`, `showCodeLanguage`, `copyLabel`, `copiedLabel`, `onCodeCopy`, `renderCode`, `enableMermaid`, `mermaidMaxDiagrams`, `mermaidMaxDiagramChars`, `mermaidMaxTotalChars`, `mermaidTheme`, `mermaidLazy`, `loadMermaid`, `mermaidQueue`, `mermaidConfig`, `remarkPlugins`, `rehypePlugins`, `components`.
- `<CodeBlock />`: Standalone copyable code block. Key props: `code`, `language`, `showLanguage`, `copyable`, `copyLabel`, `copiedLabel`, `copiedDurationMs`, `onCopy`, `renderCode`, `className`, `classNames`.
- `<MermaidDiagram />`: Lazy-loaded Mermaid diagram component. Key props: `code`, `theme`, `loadMermaid`, `queue`, `budgetExceeded`, `maxSourceLength`, `lazy`, `lazyLabel`, `mermaidConfig`, `loadingFallback`, `renderError`, `ariaLabel`, `className`, `classNames`.
- `<MarkdownExcerpt />`: Component wrapper around `extractMarkdownExcerpt`. Key props: `content`, `children`, `as` (`"p" | "span" | "div"`), `maxLength`, `ellipsis`, `codeBlockPlaceholder`, `mermaidPlaceholder`, `includeImageAlt`.

## License

MIT Copyright (c) 2026 Kitze
