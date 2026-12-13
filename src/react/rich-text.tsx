import * as React from "react";

import { splitMentionsAndHashtags } from "../core/mentions-hashtags";

export interface MentionRenderContext {
  /** Matched raw text including leading `@` (e.g. `"@kitze"`). */
  raw: string;
  /** Stable React key for the token. */
  key: string;
}

export interface HashtagRenderContext {
  /** Matched raw text including leading `#` (e.g. `"#React"`). */
  raw: string;
  /** Normalized lowercase slug (e.g. `"react"`). */
  slug: string;
  /** Stable React key for the token. */
  key: string;
}

export type MentionRenderer = (
  username: string,
  context: MentionRenderContext,
) => React.ReactNode;

export type HashtagRenderer = (
  tag: string,
  context: HashtagRenderContext,
) => React.ReactNode;

export interface TransformRichTextOptions {
  renderMention?: MentionRenderer;
  renderHashtag?: HashtagRenderer;
  /** Additional React element types (such as a custom Link component) to skip. */
  skipTypes?: ReadonlySet<unknown>;
}

const SKIPPED_HTML_TAGS = new Set([
  "a",
  "code",
  "pre",
  "kbd",
  "samp",
  "script",
  "style",
  "textarea",
]);

function RichTextTokenBoundary({
  children,
}: {
  children?: React.ReactNode;
}): React.ReactElement {
  return <>{children}</>;
}

function shouldSkipElement(
  element: React.ReactElement<Record<string, unknown>>,
  skipTypes?: ReadonlySet<unknown>,
): boolean {
  if (element.type === RichTextTokenBoundary) {
    return true;
  }
  if (typeof element.type === "string" && SKIPPED_HTML_TAGS.has(element.type)) {
    return true;
  }
  if (skipTypes?.has(element.type)) {
    return true;
  }
  const props = element.props;
  // react-markdown passes the underlying HAST `node` prop to custom components
  // before those components have executed, so checking `node.tagName` reliably
  // skips custom `a`, `code`, and `pre` renderers as well.
  const hastNode = props.node as { tagName?: unknown } | undefined;
  if (
    hastNode &&
    typeof hastNode.tagName === "string" &&
    SKIPPED_HTML_TAGS.has(hastNode.tagName.toLowerCase())
  ) {
    return true;
  }
  if (
    props["data-kitze-md-link"] !== undefined ||
    props["data-kitze-md-pretty-link"] !== undefined ||
    props["data-kitze-md-unsafe-link"] !== undefined ||
    props["data-kitze-md-code-block"] !== undefined ||
    props["data-kitze-md-inline-code"] !== undefined ||
    props["data-kitze-md-mermaid"] !== undefined ||
    props["data-kitze-md-no-rich-text"] !== undefined
  ) {
    return true;
  }
  return false;
}

/**
 * Recursively apply `renderMention` and/or `renderHashtag` to text nodes inside
 * a React node tree while skipping links, code, preformatted blocks, and custom
 * skipped element types.
 */
export function transformRichTextChildren(
  node: React.ReactNode,
  options: TransformRichTextOptions,
  pathPrefix = "rt",
): React.ReactNode {
  const { renderMention, renderHashtag, skipTypes } = options;
  if (!renderMention && !renderHashtag) {
    return node;
  }

  if (typeof node === "string") {
    const tokens = splitMentionsAndHashtags(node, {
      mentions: Boolean(renderMention),
      hashtags: Boolean(renderHashtag),
    });

    if (tokens.length === 0) {
      return node;
    }
    if (tokens.length === 1 && tokens[0]?.type === "text") {
      return node;
    }

    return tokens.map((token, index) => {
      const key = `${pathPrefix}-${index}`;
      if (token.type === "mention" && renderMention) {
        return (
          <RichTextTokenBoundary key={key}>
            {renderMention(token.username, { raw: token.value, key })}
          </RichTextTokenBoundary>
        );
      }
      if (token.type === "hashtag" && renderHashtag) {
        return (
          <RichTextTokenBoundary key={key}>
            {renderHashtag(token.tag, {
              raw: token.value,
              slug: token.slug,
              key,
            })}
          </RichTextTokenBoundary>
        );
      }
      return <React.Fragment key={key}>{token.value}</React.Fragment>;
    });
  }

  if (Array.isArray(node)) {
    return node.map((child, index) =>
      transformRichTextChildren(child, options, `${pathPrefix}-${index}`),
    );
  }

  if (!React.isValidElement<Record<string, unknown>>(node)) {
    return node;
  }

  if (shouldSkipElement(node, skipTypes)) {
    return node;
  }

  const children = node.props.children as React.ReactNode;
  if (children === undefined || children === null) {
    return node;
  }

  return React.cloneElement(
    node,
    undefined,
    transformRichTextChildren(children, options, `${pathPrefix}-c`),
  );
}
