import * as React from "react";

import {
  extractMarkdownExcerpt,
  type MarkdownExcerptOptions,
} from "../core/excerpt";

export type MarkdownExcerptElement = "p" | "span" | "div";

export interface MarkdownExcerptProps
  extends Omit<React.HTMLAttributes<HTMLElement>, "children">,
    MarkdownExcerptOptions {
  /** Markdown source string. Takes precedence over `children` when both are passed. */
  content?: string;
  /** Alternative way to pass Markdown source string as children. */
  children?: string;
  /** Wrapper HTML tag to render. @default "p" */
  as?: MarkdownExcerptElement;
}

/**
 * React component wrapper around `extractMarkdownExcerpt()`.
 * Renders a stripped plain-text preview of Markdown content.
 */
export function MarkdownExcerpt({
  content,
  children,
  as: Tag = "p",
  maxLength,
  ellipsis,
  codeBlockPlaceholder,
  mermaidPlaceholder,
  includeImageAlt,
  ...rest
}: MarkdownExcerptProps): React.ReactElement {
  const source = content ?? children ?? "";
  const excerpt = React.useMemo(
    () =>
      extractMarkdownExcerpt(source, {
        maxLength,
        ellipsis,
        codeBlockPlaceholder,
        mermaidPlaceholder,
        includeImageAlt,
      }),
    [
      codeBlockPlaceholder,
      ellipsis,
      includeImageAlt,
      maxLength,
      mermaidPlaceholder,
      source,
    ],
  );

  return (
    <Tag data-kitze-md-excerpt="" {...rest}>
      {excerpt}
    </Tag>
  );
}
