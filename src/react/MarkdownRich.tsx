import * as React from "react";
import ReactMarkdown from "react-markdown";
import type { Components, ExtraProps, Options } from "react-markdown";
import remarkGfm from "remark-gfm";

import {
  createMermaidBudgetPlugin,
  type MermaidRenderQueue,
} from "../core/mermaid";
import {
  formatPrettyLinkLabel,
  isBareUrlLink,
  parsePrettyLink,
  type FormatPrettyLinkOptions,
} from "../core/pretty-links";
import {
  isExternalUrl,
  sanitizeUrl,
  type SanitizeUrlOptions,
} from "../core/sanitize-url";
import {
  CodeBlock,
  type CodeBlockClassNames,
} from "./CodeBlock";
import {
  MermaidDiagram,
  type MermaidDiagramClassNames,
} from "./MermaidDiagram";
import type {
  MermaidLoader,
  MermaidThemeMode,
  SafeMermaidInitConfig,
} from "./mermaid-runtime";
import {
  transformRichTextChildren,
  type HashtagRenderer,
  type MentionRenderer,
} from "./rich-text";
import { cx, extractReactText } from "./utils";

export interface MarkdownLinkProps
  extends Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, "href"> {
  href: string;
  children?: React.ReactNode;
}

/**
 * Custom link component for internal navigation (e.g. Next.js `Link`,
 * Inertia `Link`, or a thin wrapper around TanStack Router `Link`).
 */
export type MarkdownLinkComponent = React.ComponentType<MarkdownLinkProps>;

export type MarkdownLinkClickHandler = (
  event: React.MouseEvent<HTMLAnchorElement>,
  href: string,
  info: { external: boolean },
) => void;

export interface MarkdownRichClassNames {
  root?: string;
  p?: string;
  h1?: string;
  h2?: string;
  h3?: string;
  h4?: string;
  h5?: string;
  h6?: string;
  a?: string;
  prettyLink?: string;
  unsafeLink?: string;
  blockquote?: string;
  ul?: string;
  ol?: string;
  li?: string;
  hr?: string;
  inlineCode?: string;
  tableWrapper?: string;
  table?: string;
  thead?: string;
  tbody?: string;
  tr?: string;
  th?: string;
  td?: string;
  img?: string;
  codeBlock?: CodeBlockClassNames;
  mermaid?: MermaidDiagramClassNames;
}

export interface MarkdownRichProps
  extends Omit<React.ComponentPropsWithoutRef<"div">, "children"> {
  /** Markdown source string. Takes precedence over `children` when both are passed. */
  content?: string;
  /** Alternative way to pass Markdown source string as children. */
  children?: string;
  /** Fine-grained class name overrides for rendered markdown slots. */
  classNames?: MarkdownRichClassNames;
  /** URL sanitization rules applied to all links and images. */
  sanitizeUrlOptions?: SanitizeUrlOptions;
  /**
   * Open safe external (`http:`/`https:`) links in a new tab with
   * `rel="noopener noreferrer"`.
   * @default true
   */
  externalLinksNewTab?: boolean;
  /**
   * Render bare external URLs as clean pretty link chips using
   * `formatPrettyLinkLabel()`.
   * @default false
   */
  prettyLinks?: boolean;
  /** Formatting options passed to `formatPrettyLinkLabel()` when `prettyLinks` is `true`. */
  prettyLinkOptions?: FormatPrettyLinkOptions;
  /**
   * Optional favicon resolver for pretty links (for example returning a cached
   * icon URL). Omitted by default so zero third-party network requests occur.
   */
  getPrettyLinkFavicon?: (url: string) => string | null | undefined;
  /** Custom link component used for internal (non-external) links. */
  Link?: MarkdownLinkComponent;
  /** Optional click handler invoked for both internal and external links. */
  onLinkClick?: MarkdownLinkClickHandler;
  /** Custom renderer for `@username` mentions in text nodes (skipped in code/pre/links). */
  renderMention?: MentionRenderer;
  /** Custom renderer for `#topic` hashtags in text nodes (skipped in code/pre/links). */
  renderHashtag?: HashtagRenderer;
  /** Show copy-to-clipboard buttons on fenced code blocks. @default true */
  codeCopyable?: boolean;
  /** Show language labels on fenced code blocks. @default true */
  showCodeLanguage?: boolean;
  /** Custom copy button label before copying. */
  copyLabel?: React.ReactNode;
  /** Custom copy button label after copying. */
  copiedLabel?: React.ReactNode;
  /** Callback invoked when a code block is copied. */
  onCodeCopy?: (code: string, language?: string) => void;
  /** Custom code renderer hook (for Shiki, Prism, etc.) forwarded to `<CodeBlock />`. */
  renderCode?: (code: string, language?: string) => React.ReactNode;
  /** Automatically delegate fenced ```mermaid blocks to `<MermaidDiagram />`. @default true */
  enableMermaid?: boolean;
  /** Maximum number of Mermaid diagrams rendered per document before falling back to source. @default 4 */
  mermaidMaxDiagrams?: number;
  /** Maximum characters per Mermaid diagram block. @default 10000 */
  mermaidMaxDiagramChars?: number;
  /** Maximum combined Mermaid characters per document. @default 20000 */
  mermaidMaxTotalChars?: number;
  /** Theme mode forwarded to `<MermaidDiagram />`. @default "auto" */
  mermaidTheme?: MermaidThemeMode;
  /** Wait for user click before rendering Mermaid diagrams. @default false */
  mermaidLazy?: boolean;
  /** Custom Mermaid loader forwarded to `<MermaidDiagram />`. */
  loadMermaid?: MermaidLoader;
  /** Custom Mermaid render queue forwarded to `<MermaidDiagram />`. */
  mermaidQueue?: MermaidRenderQueue;
  /** Extra Mermaid config forwarded to `<MermaidDiagram />`. */
  mermaidConfig?: SafeMermaidInitConfig;
  /** Additional remark plugins appended after `remark-gfm`. */
  remarkPlugins?: Options["remarkPlugins"];
  /** Additional rehype plugins forwarded to `react-markdown`. */
  rehypePlugins?: Options["rehypePlugins"];
  /** Escape-hatch component overrides merged on top of built-in renderers. */
  components?: Components;
}

const LANGUAGE_CLASS_RE = /\blanguage-([^\s]+)/u;

function extractLanguage(className?: string): string | undefined {
  if (!className) {
    return undefined;
  }
  const match = LANGUAGE_CLASS_RE.exec(className);
  return match?.[1];
}

interface CodeChildProps {
  children?: React.ReactNode;
  className?: string;
  "data-mermaid-budget-exceeded"?: string;
}

const URI_SCHEME_RE = /^[a-z][a-z0-9+.-]*:/iu;

function extractPlainTextOnly(node: React.ReactNode): string | null {
  if (typeof node === "string") {
    return node;
  }
  if (typeof node === "number") {
    return String(node);
  }
  if (Array.isArray(node)) {
    let out = "";
    for (const child of node) {
      if (child === null || child === undefined || typeof child === "boolean") {
        continue;
      }
      const part = extractPlainTextOnly(child);
      if (part === null) {
        return null;
      }
      out += part;
    }
    return out;
  }
  return null;
}

interface MarkdownRichContextValue {
  classNames?: MarkdownRichClassNames;
  sanitizeUrlOptions?: SanitizeUrlOptions;
  externalLinksNewTab: boolean;
  prettyLinks: boolean;
  prettyLinkOptions?: FormatPrettyLinkOptions;
  getPrettyLinkFavicon?: (url: string) => string | null | undefined;
  CustomLink?: MarkdownLinkComponent;
  onLinkClick?: MarkdownLinkClickHandler;
  decorateText: (node: React.ReactNode) => React.ReactNode;
  codeCopyable: boolean;
  showCodeLanguage: boolean;
  copyLabel?: React.ReactNode;
  copiedLabel?: React.ReactNode;
  onCodeCopy?: (code: string, language?: string) => void;
  renderCode?: (code: string, language?: string) => React.ReactNode;
  enableMermaid: boolean;
  mermaidMaxDiagramChars: number;
  mermaidTheme: MermaidThemeMode;
  mermaidLazy: boolean;
  loadMermaid?: MermaidLoader;
  mermaidQueue?: MermaidRenderQueue;
  mermaidConfig?: SafeMermaidInitConfig;
}

const DEFAULT_MARKDOWN_CONTEXT: MarkdownRichContextValue = {
  externalLinksNewTab: true,
  prettyLinks: false,
  decorateText: (node) => node,
  codeCopyable: true,
  showCodeLanguage: true,
  enableMermaid: true,
  mermaidMaxDiagramChars: 10_000,
  mermaidTheme: "auto",
  mermaidLazy: false,
};

const MarkdownRichContext = React.createContext<MarkdownRichContextValue>(
  DEFAULT_MARKDOWN_CONTEXT,
);

function MarkdownA({
  children: linkChildren,
  className: linkClassName,
  href,
  node: _node,
  onClick,
  ...linkProps
}: React.ComponentPropsWithoutRef<"a"> & ExtraProps): React.ReactElement {
  const {
    classNames,
    sanitizeUrlOptions,
    externalLinksNewTab,
    prettyLinks,
    prettyLinkOptions,
    getPrettyLinkFavicon,
    CustomLink,
    onLinkClick,
  } = React.useContext(MarkdownRichContext);

  const safeHref = sanitizeUrl(href, sanitizeUrlOptions);
  if (!safeHref) {
    return (
      <span
        data-kitze-md-unsafe-link=""
        className={cx(classNames?.unsafeLink, linkClassName)}
      >
        {linkChildren}
      </span>
    );
  }

  const external = isExternalUrl(safeHref);
  const handleClick = (event: React.MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    onLinkClick?.(event, safeHref, { external });
  };

  if (external && prettyLinks) {
    const plainText = extractPlainTextOnly(linkChildren);
    const bare =
      plainText !== null &&
      plainText.trim().length > 0 &&
      isBareUrlLink(safeHref, plainText);
    const info = parsePrettyLink(safeHref, prettyLinkOptions);
    const label = bare
      ? (info?.label ?? formatPrettyLinkLabel(safeHref, prettyLinkOptions))
      : linkChildren;
    const rawFavicon = getPrettyLinkFavicon?.(safeHref);
    const safeFavicon = rawFavicon
      ? sanitizeUrl(rawFavicon, sanitizeUrlOptions)
      : null;

    return (
      <a
        {...linkProps}
        href={safeHref}
        data-kitze-md-pretty-link=""
        data-provider={info?.provider ?? "generic"}
        target={externalLinksNewTab ? "_blank" : linkProps.target}
        rel={externalLinksNewTab ? "noopener noreferrer" : linkProps.rel}
        className={cx(classNames?.a, classNames?.prettyLink, linkClassName)}
        onClick={handleClick}
      >
        {safeFavicon ? (
          <img
            alt=""
            aria-hidden="true"
            data-kitze-md-pretty-link-favicon=""
            height={16}
            loading="lazy"
            src={safeFavicon}
            width={16}
          />
        ) : null}
        <span data-kitze-md-pretty-link-label="">{label}</span>
      </a>
    );
  }

  if (external) {
    return (
      <a
        {...linkProps}
        href={safeHref}
        data-kitze-md-link=""
        data-external="true"
        target={externalLinksNewTab ? "_blank" : linkProps.target}
        rel={externalLinksNewTab ? "noopener noreferrer" : linkProps.rel}
        className={cx(classNames?.a, linkClassName)}
        onClick={handleClick}
      >
        {linkChildren}
      </a>
    );
  }

  const isInternalRoute =
    !URI_SCHEME_RE.test(safeHref) && !safeHref.startsWith("//");

  if (CustomLink && isInternalRoute) {
    return (
      <CustomLink
        {...linkProps}
        href={safeHref}
        data-kitze-md-link=""
        data-external="false"
        className={cx(classNames?.a, linkClassName)}
        onClick={handleClick}
      >
        {linkChildren}
      </CustomLink>
    );
  }

  return (
    <a
      {...linkProps}
      href={safeHref}
      data-kitze-md-link=""
      data-external="false"
      className={cx(classNames?.a, linkClassName)}
      onClick={handleClick}
    >
      {linkChildren}
    </a>
  );
}

function MarkdownImg({
  src,
  alt,
  className: imgClassName,
  node: _node,
  ...props
}: React.ComponentPropsWithoutRef<"img"> & ExtraProps): React.ReactElement | null {
  const { classNames, sanitizeUrlOptions } =
    React.useContext(MarkdownRichContext);
  const safeSrc =
    typeof src === "string" ? sanitizeUrl(src, sanitizeUrlOptions) : null;
  if (!safeSrc) {
    return null;
  }
  return (
    <img
      {...props}
      src={safeSrc}
      alt={alt ?? ""}
      data-kitze-md-image=""
      className={cx(classNames?.img, imgClassName)}
    />
  );
}

function MarkdownP({
  children: pChildren,
  className: pClassName,
  node: _node,
  ...props
}: React.ComponentPropsWithoutRef<"p"> & ExtraProps): React.ReactElement {
  const { classNames, decorateText } = React.useContext(MarkdownRichContext);
  return (
    <p {...props} className={cx(classNames?.p, pClassName)}>
      {decorateText(pChildren)}
    </p>
  );
}

function MarkdownH1({
  children: hChildren,
  className: hClassName,
  node: _node,
  ...props
}: React.ComponentPropsWithoutRef<"h1"> & ExtraProps): React.ReactElement {
  const { classNames, decorateText } = React.useContext(MarkdownRichContext);
  return (
    <h1 {...props} className={cx(classNames?.h1, hClassName)}>
      {decorateText(hChildren)}
    </h1>
  );
}

function MarkdownH2({
  children: hChildren,
  className: hClassName,
  node: _node,
  ...props
}: React.ComponentPropsWithoutRef<"h2"> & ExtraProps): React.ReactElement {
  const { classNames, decorateText } = React.useContext(MarkdownRichContext);
  return (
    <h2 {...props} className={cx(classNames?.h2, hClassName)}>
      {decorateText(hChildren)}
    </h2>
  );
}

function MarkdownH3({
  children: hChildren,
  className: hClassName,
  node: _node,
  ...props
}: React.ComponentPropsWithoutRef<"h3"> & ExtraProps): React.ReactElement {
  const { classNames, decorateText } = React.useContext(MarkdownRichContext);
  return (
    <h3 {...props} className={cx(classNames?.h3, hClassName)}>
      {decorateText(hChildren)}
    </h3>
  );
}

function MarkdownH4({
  children: hChildren,
  className: hClassName,
  node: _node,
  ...props
}: React.ComponentPropsWithoutRef<"h4"> & ExtraProps): React.ReactElement {
  const { classNames, decorateText } = React.useContext(MarkdownRichContext);
  return (
    <h4 {...props} className={cx(classNames?.h4, hClassName)}>
      {decorateText(hChildren)}
    </h4>
  );
}

function MarkdownH5({
  children: hChildren,
  className: hClassName,
  node: _node,
  ...props
}: React.ComponentPropsWithoutRef<"h5"> & ExtraProps): React.ReactElement {
  const { classNames, decorateText } = React.useContext(MarkdownRichContext);
  return (
    <h5 {...props} className={cx(classNames?.h5, hClassName)}>
      {decorateText(hChildren)}
    </h5>
  );
}

function MarkdownH6({
  children: hChildren,
  className: hClassName,
  node: _node,
  ...props
}: React.ComponentPropsWithoutRef<"h6"> & ExtraProps): React.ReactElement {
  const { classNames, decorateText } = React.useContext(MarkdownRichContext);
  return (
    <h6 {...props} className={cx(classNames?.h6, hClassName)}>
      {decorateText(hChildren)}
    </h6>
  );
}

function MarkdownBlockquote({
  children: bqChildren,
  className: bqClassName,
  node: _node,
  ...props
}: React.ComponentPropsWithoutRef<"blockquote"> & ExtraProps): React.ReactElement {
  const { classNames, decorateText } = React.useContext(MarkdownRichContext);
  return (
    <blockquote
      {...props}
      className={cx(classNames?.blockquote, bqClassName)}
    >
      {decorateText(bqChildren)}
    </blockquote>
  );
}

function MarkdownUl({
  children: ulChildren,
  className: ulClassName,
  node: _node,
  ...props
}: React.ComponentPropsWithoutRef<"ul"> & ExtraProps): React.ReactElement {
  const { classNames } = React.useContext(MarkdownRichContext);
  return (
    <ul {...props} className={cx(classNames?.ul, ulClassName)}>
      {ulChildren}
    </ul>
  );
}

function MarkdownOl({
  children: olChildren,
  className: olClassName,
  node: _node,
  ...props
}: React.ComponentPropsWithoutRef<"ol"> & ExtraProps): React.ReactElement {
  const { classNames } = React.useContext(MarkdownRichContext);
  return (
    <ol {...props} className={cx(classNames?.ol, olClassName)}>
      {olChildren}
    </ol>
  );
}

function MarkdownLi({
  children: liChildren,
  className: liClassName,
  node: _node,
  ...props
}: React.ComponentPropsWithoutRef<"li"> & ExtraProps): React.ReactElement {
  const { classNames, decorateText } = React.useContext(MarkdownRichContext);
  return (
    <li {...props} className={cx(classNames?.li, liClassName)}>
      {decorateText(liChildren)}
    </li>
  );
}

function MarkdownHr({
  className: hrClassName,
  node: _node,
  ...props
}: React.ComponentPropsWithoutRef<"hr"> & ExtraProps): React.ReactElement {
  const { classNames } = React.useContext(MarkdownRichContext);
  return <hr {...props} className={cx(classNames?.hr, hrClassName)} />;
}

function MarkdownCode({
  children: codeChildren,
  className: codeClassName,
  node: _node,
  ...props
}: React.ComponentPropsWithoutRef<"code"> & ExtraProps): React.ReactElement {
  const { classNames } = React.useContext(MarkdownRichContext);
  return (
    <code
      {...props}
      data-kitze-md-inline-code=""
      className={cx(classNames?.inlineCode, codeClassName)}
    >
      {codeChildren}
    </code>
  );
}

function MarkdownPre({
  children: preChildren,
  node: _node,
}: React.ComponentPropsWithoutRef<"pre"> & ExtraProps): React.ReactElement {
  const {
    classNames,
    codeCopyable,
    showCodeLanguage,
    copyLabel,
    copiedLabel,
    onCodeCopy,
    renderCode,
    enableMermaid,
    mermaidMaxDiagramChars,
    mermaidTheme,
    mermaidLazy,
    loadMermaid,
    mermaidQueue,
    mermaidConfig,
  } = React.useContext(MarkdownRichContext);

  const childArray = React.Children.toArray(preChildren);
  const firstChild = childArray[0];

  if (React.isValidElement<CodeChildProps>(firstChild)) {
    const rawCode = extractReactText(firstChild.props.children).replace(
      /\n$/u,
      "",
    );
    const language = extractLanguage(firstChild.props.className);
    const isMermaid = enableMermaid && language?.toLowerCase() === "mermaid";

    if (isMermaid) {
      const isBudgetExceeded =
        firstChild.props["data-mermaid-budget-exceeded"] === "true";
      return (
        <MermaidDiagram
          code={rawCode}
          budgetExceeded={isBudgetExceeded}
          theme={mermaidTheme}
          lazy={mermaidLazy}
          loadMermaid={loadMermaid}
          queue={mermaidQueue}
          mermaidConfig={mermaidConfig}
          maxSourceLength={mermaidMaxDiagramChars}
          classNames={classNames?.mermaid}
        />
      );
    }

    return (
      <CodeBlock
        code={rawCode}
        language={language}
        copyable={codeCopyable}
        showLanguage={showCodeLanguage}
        copyLabel={copyLabel}
        copiedLabel={copiedLabel}
        onCopy={onCodeCopy}
        renderCode={renderCode}
        classNames={classNames?.codeBlock}
      />
    );
  }

  return (
    <CodeBlock
      code={extractReactText(preChildren).replace(/\n$/u, "")}
      copyable={codeCopyable}
      showLanguage={showCodeLanguage}
      copyLabel={copyLabel}
      copiedLabel={copiedLabel}
      onCopy={onCodeCopy}
      renderCode={renderCode}
      classNames={classNames?.codeBlock}
    />
  );
}

function MarkdownTable({
  children: tableChildren,
  className: tableClassName,
  node: _node,
  ...props
}: React.ComponentPropsWithoutRef<"table"> & ExtraProps): React.ReactElement {
  const { classNames } = React.useContext(MarkdownRichContext);
  return (
    <div
      data-kitze-md-table-wrapper=""
      className={classNames?.tableWrapper}
    >
      <table
        {...props}
        data-kitze-md-table=""
        className={cx(classNames?.table, tableClassName)}
      >
        {tableChildren}
      </table>
    </div>
  );
}

function MarkdownThead({
  children: c,
  className: cls,
  node: _node,
  ...props
}: React.ComponentPropsWithoutRef<"thead"> & ExtraProps): React.ReactElement {
  const { classNames } = React.useContext(MarkdownRichContext);
  return (
    <thead {...props} className={cx(classNames?.thead, cls)}>
      {c}
    </thead>
  );
}

function MarkdownTbody({
  children: c,
  className: cls,
  node: _node,
  ...props
}: React.ComponentPropsWithoutRef<"tbody"> & ExtraProps): React.ReactElement {
  const { classNames } = React.useContext(MarkdownRichContext);
  return (
    <tbody {...props} className={cx(classNames?.tbody, cls)}>
      {c}
    </tbody>
  );
}

function MarkdownTr({
  children: c,
  className: cls,
  node: _node,
  ...props
}: React.ComponentPropsWithoutRef<"tr"> & ExtraProps): React.ReactElement {
  const { classNames } = React.useContext(MarkdownRichContext);
  return (
    <tr {...props} className={cx(classNames?.tr, cls)}>
      {c}
    </tr>
  );
}

function MarkdownTh({
  children: c,
  className: cls,
  node: _node,
  ...props
}: React.ComponentPropsWithoutRef<"th"> & ExtraProps): React.ReactElement {
  const { classNames, decorateText } = React.useContext(MarkdownRichContext);
  return (
    <th {...props} className={cx(classNames?.th, cls)}>
      {decorateText(c)}
    </th>
  );
}

function MarkdownTd({
  children: c,
  className: cls,
  node: _node,
  ...props
}: React.ComponentPropsWithoutRef<"td"> & ExtraProps): React.ReactElement {
  const { classNames, decorateText } = React.useContext(MarkdownRichContext);
  return (
    <td {...props} className={cx(classNames?.td, cls)}>
      {decorateText(c)}
    </td>
  );
}

const DEFAULT_COMPONENTS: Components = {
  a: MarkdownA,
  img: MarkdownImg,
  p: MarkdownP,
  h1: MarkdownH1,
  h2: MarkdownH2,
  h3: MarkdownH3,
  h4: MarkdownH4,
  h5: MarkdownH5,
  h6: MarkdownH6,
  blockquote: MarkdownBlockquote,
  ul: MarkdownUl,
  ol: MarkdownOl,
  li: MarkdownLi,
  hr: MarkdownHr,
  code: MarkdownCode,
  pre: MarkdownPre,
  table: MarkdownTable,
  thead: MarkdownThead,
  tbody: MarkdownTbody,
  tr: MarkdownTr,
  th: MarkdownTh,
  td: MarkdownTd,
};

const SELF_DECORATING_CONTAINER_TYPES: ReadonlyArray<unknown> = [
  MarkdownP,
  MarkdownH1,
  MarkdownH2,
  MarkdownH3,
  MarkdownH4,
  MarkdownH5,
  MarkdownH6,
  MarkdownBlockquote,
  MarkdownUl,
  MarkdownOl,
  MarkdownLi,
  MarkdownTable,
  MarkdownThead,
  MarkdownTbody,
  MarkdownTr,
  MarkdownTh,
  MarkdownTd,
];

/**
 * Framework-agnostic React 19 rich Markdown renderer with GFM support,
 * strict XSS URL sanitization, copyable code blocks, optional lazy-loaded
 * Mermaid diagrams, pretty link chips, mention/hashtag renderers, and custom
 * router `Link` integration.
 */
export function MarkdownRich({
  content,
  children,
  className,
  classNames,
  sanitizeUrlOptions,
  externalLinksNewTab = true,
  prettyLinks = false,
  prettyLinkOptions,
  getPrettyLinkFavicon,
  Link: CustomLink,
  onLinkClick,
  renderMention,
  renderHashtag,
  codeCopyable = true,
  showCodeLanguage = true,
  copyLabel,
  copiedLabel,
  onCodeCopy,
  renderCode,
  enableMermaid = true,
  mermaidMaxDiagrams = 4,
  mermaidMaxDiagramChars = 10_000,
  mermaidMaxTotalChars = 20_000,
  mermaidTheme = "auto",
  mermaidLazy = false,
  loadMermaid,
  mermaidQueue,
  mermaidConfig,
  remarkPlugins: extraRemarkPlugins,
  rehypePlugins,
  components: customComponents,
  ...rest
}: MarkdownRichProps): React.ReactElement {
  const source = content ?? children ?? "";

  const urlTransform = React.useCallback(
    (url: string) => sanitizeUrl(url, sanitizeUrlOptions) ?? "",
    [sanitizeUrlOptions],
  );

  const remarkPlugins = React.useMemo<NonNullable<Options["remarkPlugins"]>>(
    () => {
      const plugins: NonNullable<Options["remarkPlugins"]> = [remarkGfm];
      if (enableMermaid) {
        plugins.push(
          createMermaidBudgetPlugin({
            maxDiagrams: mermaidMaxDiagrams,
            maxDiagramChars: mermaidMaxDiagramChars,
            maxTotalChars: mermaidMaxTotalChars,
          }),
        );
      }
      if (extraRemarkPlugins) {
        plugins.push(...extraRemarkPlugins);
      }
      return plugins;
    },
    [
      enableMermaid,
      extraRemarkPlugins,
      mermaidMaxDiagramChars,
      mermaidMaxDiagrams,
      mermaidMaxTotalChars,
    ],
  );

  const skipRichTextTypes = React.useMemo(() => {
    const set = new Set<unknown>(SELF_DECORATING_CONTAINER_TYPES);
    if (CustomLink) {
      set.add(CustomLink);
    }
    return set;
  }, [CustomLink]);

  const decorateText = React.useCallback(
    (node: React.ReactNode): React.ReactNode => {
      if (!renderMention && !renderHashtag) {
        return node;
      }
      return transformRichTextChildren(node, {
        renderMention,
        renderHashtag,
        skipTypes: skipRichTextTypes,
      });
    },
    [renderHashtag, renderMention, skipRichTextTypes],
  );

  const contextValue = React.useMemo<MarkdownRichContextValue>(
    () => ({
      classNames,
      sanitizeUrlOptions,
      externalLinksNewTab,
      prettyLinks,
      prettyLinkOptions,
      getPrettyLinkFavicon,
      CustomLink,
      onLinkClick,
      decorateText,
      codeCopyable,
      showCodeLanguage,
      copyLabel,
      copiedLabel,
      onCodeCopy,
      renderCode,
      enableMermaid,
      mermaidMaxDiagramChars,
      mermaidTheme,
      mermaidLazy,
      loadMermaid,
      mermaidQueue,
      mermaidConfig,
    }),
    [
      CustomLink,
      classNames,
      codeCopyable,
      copiedLabel,
      copyLabel,
      decorateText,
      enableMermaid,
      externalLinksNewTab,
      getPrettyLinkFavicon,
      loadMermaid,
      mermaidConfig,
      mermaidLazy,
      mermaidMaxDiagramChars,
      mermaidQueue,
      mermaidTheme,
      onCodeCopy,
      onLinkClick,
      prettyLinkOptions,
      prettyLinks,
      renderCode,
      sanitizeUrlOptions,
      showCodeLanguage,
    ],
  );

  const mergedComponents = React.useMemo<Components>(() => {
    if (!customComponents) {
      return DEFAULT_COMPONENTS;
    }
    return {
      ...DEFAULT_COMPONENTS,
      ...customComponents,
    };
  }, [customComponents]);

  return (
    <div
      data-kitze-md-root=""
      className={cx(classNames?.root, className)}
      {...rest}
    >
      <MarkdownRichContext.Provider value={contextValue}>
        <ReactMarkdown
          components={mergedComponents}
          remarkPlugins={remarkPlugins}
          rehypePlugins={rehypePlugins}
          urlTransform={urlTransform}
        >
          {source}
        </ReactMarkdown>
      </MarkdownRichContext.Provider>
    </div>
  );
}
