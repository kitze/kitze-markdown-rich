export interface MarkdownExcerptOptions {
  /**
   * Maximum character length of the excerpt (including `ellipsis` when truncated).
   * Omit or pass `<= 0` for unlimited length.
   */
  maxLength?: number;
  /**
   * Suffix appended when text is truncated to `maxLength`.
   * @default "…"
   */
  ellipsis?: string;
  /**
   * Replacement text for fenced code blocks (empty string strips them).
   * @default ""
   */
  codeBlockPlaceholder?: string;
  /**
   * Replacement text for fenced `mermaid` blocks.
   * Falls back to `codeBlockPlaceholder` when omitted.
   */
  mermaidPlaceholder?: string;
  /**
   * Keep image alt text in the extracted plain text.
   * @default false
   */
  includeImageAlt?: boolean;
}

const FENCE_OPEN_RE = /^[ ]{0,3}(`{3,}|~{3,})([^\r\n]*)$/u;
const FENCE_CLOSE_RE = /^[ ]{0,3}(`{3,}|~{3,})[ \t]*$/u;
const TABLE_DELIMITER_ROW_RE =
  /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/u;
const SETEXT_UNDERLINE_RE = /^[ ]{0,3}(?:={2,}|-{2,})[ \t]*$/u;
const HORIZONTAL_RULE_RE =
  /^[ ]{0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/u;

function stripFrontmatter(text: string): string {
  if (!text.startsWith("---\n")) {
    return text;
  }
  const endIdx = text.indexOf("\n---", 4);
  if (endIdx === -1) {
    return text;
  }
  const after = endIdx + 4;
  if (after === text.length) {
    return "";
  }
  if (text[after] === "\n") {
    return text.slice(after + 1);
  }
  return text;
}

function stripFencedCodeAndStructuralLines(
  markdown: string,
  codeBlockPlaceholder: string,
  mermaidPlaceholder: string,
): string {
  const lines = markdown.split("\n");
  const out: string[] = [];

  let fence: { char: string; length: number; isMermaid: boolean } | null = null;
  let inFootnoteDef = false;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";

    if (fence) {
      const closeMatch = FENCE_CLOSE_RE.exec(line);
      const run = closeMatch?.[1];
      if (run && run[0] === fence.char && run.length >= fence.length) {
        const replacement = fence.isMermaid
          ? mermaidPlaceholder
          : codeBlockPlaceholder;
        if (replacement) {
          out.push(replacement);
        }
        fence = null;
      }
      continue;
    }

    const openMatch = FENCE_OPEN_RE.exec(line);
    if (openMatch) {
      const run = openMatch[1] ?? "";
      const rawInfo = openMatch[2] ?? "";
      if (!(run[0] === "`" && rawInfo.includes("`"))) {
        const lang = rawInfo.trim().split(/\s+/u)[0]?.toLowerCase() ?? "";
        fence = {
          char: run[0] ?? "`",
          length: run.length,
          isMermaid: lang === "mermaid",
        };
        inFootnoteDef = false;
        continue;
      }
    }

    // Footnote definitions (`[^1]: text` and indented continuation lines)
    if (/^[ ]{0,3}\[\^[^\]]+\]:/u.test(line)) {
      inFootnoteDef = true;
      continue;
    }
    if (inFootnoteDef) {
      if (line.trim() === "" || /^[ \t]{2,}/u.test(line)) {
        continue;
      }
      inFootnoteDef = false;
    }

    // Reference-style link definitions: `[id]: https://... "title"`
    if (/^[ ]{0,3}\[[^\]]+\]:\s+\S+/u.test(line)) {
      continue;
    }

    // GFM table delimiter rows (`| --- | :---: |`)
    if (TABLE_DELIMITER_ROW_RE.test(line)) {
      continue;
    }

    // Horizontal rules
    if (HORIZONTAL_RULE_RE.test(line)) {
      continue;
    }

    // Setext heading underlines (`===` or `---` right after a non-empty line)
    if (SETEXT_UNDERLINE_RE.test(line) && out.length > 0 && out.at(-1)?.trim()) {
      continue;
    }

    let processed = line;

    // Strip leading blockquote markers (`> > `)
    processed = processed.replace(/^(?:[ ]{0,3}>[ \t]?)+/u, "");

    // Strip ATX heading markers (`### Heading ###`)
    processed = processed.replace(/^[ ]{0,3}#{1,6}[ \t]+/u, "");
    processed = processed.replace(/[ \t]+#+[ \t]*$/u, "");

    // Strip list bullets, ordered list prefixes, and GFM task list checkboxes
    processed = processed.replace(
      /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/u,
      "",
    );

    // Turn table cell pipes into spaces
    if (processed.includes("|")) {
      processed = processed
        .replace(/^\s*\|/u, "")
        .replace(/\|\s*$/u, "")
        .replace(/\\\|/gu, "|")
        .replace(/\|/gu, " ");
    }

    out.push(processed);
  }

  // Handle unclosed fence at EOF
  if (fence) {
    const replacement = fence.isMermaid
      ? mermaidPlaceholder
      : codeBlockPlaceholder;
    if (replacement) {
      out.push(replacement);
    }
  }

  return out.join("\n");
}

function stripImagesAndLinks(text: string, includeImageAlt: boolean): string {
  let result = "";
  let i = 0;

  while (i < text.length) {
    const ch = text[i];

    // Escaped character
    if (ch === "\\" && i + 1 < text.length) {
      result += text[i + 1];
      i += 2;
      continue;
    }

    const isImage = ch === "!" && text[i + 1] === "[";
    const isLink = ch === "[";

    if (isImage || isLink) {
      const labelStart = isImage ? i + 2 : i + 1;

      // Footnote inline reference: `[^id]`
      if (isLink && text[labelStart] === "^") {
        const closeBracket = text.indexOf("]", labelStart + 1);
        if (closeBracket !== -1) {
          i = closeBracket + 1;
          continue;
        }
      }

      // Find matching closing `]` handling nested brackets (e.g. `[![alt](img)](url)`).
      let depth = 1;
      let j = labelStart;
      while (j < text.length && depth > 0) {
        if (text[j] === "\\" && j + 1 < text.length) {
          j += 2;
          continue;
        }
        if (text[j] === "[") {
          depth += 1;
        } else if (text[j] === "]") {
          depth -= 1;
        }
        j += 1;
      }

      if (depth === 0) {
        const labelEnd = j - 1;
        const rawLabel = text.slice(labelStart, labelEnd);
        const afterBracket = text[j];

        // Inline destination: `(url "title")`
        if (afterBracket === "(") {
          let pDepth = 1;
          let k = j + 1;
          while (k < text.length && pDepth > 0) {
            if (text[k] === "\\" && k + 1 < text.length) {
              k += 2;
              continue;
            }
            if (text[k] === "(") {
              pDepth += 1;
            } else if (text[k] === ")") {
              pDepth -= 1;
            }
            k += 1;
          }

          if (pDepth === 0) {
            if (isImage) {
              if (includeImageAlt) {
                result += stripImagesAndLinks(rawLabel, includeImageAlt);
              }
            } else {
              result += stripImagesAndLinks(rawLabel, includeImageAlt);
            }
            i = k;
            continue;
          }
        }

        // Reference-style link/image: `[label][ref]` or `[label][]`
        if (afterBracket === "[") {
          const refClose = text.indexOf("]", j + 1);
          if (refClose !== -1) {
            if (isImage) {
              if (includeImageAlt) {
                result += stripImagesAndLinks(rawLabel, includeImageAlt);
              }
            } else {
              result += stripImagesAndLinks(rawLabel, includeImageAlt);
            }
            i = refClose + 1;
            continue;
          }
        }
      }
    }

    result += ch;
    i += 1;
  }

  return result;
}

function truncateWithoutMidWordChop(
  text: string,
  maxLength: number,
  ellipsis: string,
): string {
  if (text.length <= maxLength) {
    return text;
  }
  if (maxLength <= ellipsis.length) {
    return ellipsis.slice(0, maxLength);
  }

  const budget = maxLength - ellipsis.length;
  let slice = text.slice(0, budget);
  const nextChar = text[budget];

  // If we cut in the middle of a word, walk back to the last space boundary.
  if (nextChar !== undefined && !/\s/u.test(nextChar)) {
    const lastSpace = slice.lastIndexOf(" ");
    if (lastSpace > 0) {
      slice = slice.slice(0, lastSpace);
    }
  }

  slice = slice.replace(/[\s,;:(\[-]+$/u, "").trimEnd();
  if (!slice) {
    slice = text.slice(0, budget).trimEnd();
  }

  return `${slice}${ellipsis}`;
}

/**
 * Extract a clean plain-text excerpt from Markdown source.
 *
 * Strips frontmatter, fenced code blocks, headings, emphasis, strikethrough,
 * images, links, blockquotes, HTML tags/comments, tables, and footnotes, then
 * collapses whitespace and optionally truncates cleanly on word boundaries.
 */
export function extractMarkdownExcerpt(
  markdown: string,
  options: MarkdownExcerptOptions = {},
): string {
  if (!markdown) {
    return "";
  }

  const codeBlockPlaceholder = options.codeBlockPlaceholder ?? "";
  const mermaidPlaceholder =
    options.mermaidPlaceholder ?? codeBlockPlaceholder;
  const includeImageAlt = options.includeImageAlt ?? false;
  const ellipsis = options.ellipsis ?? "…";

  let text = markdown.replace(/\r\n?/gu, "\n");
  text = stripFrontmatter(text);
  text = stripFencedCodeAndStructuralLines(
    text,
    codeBlockPlaceholder,
    mermaidPlaceholder,
  );

  // Strip HTML comments and HTML tags, keeping inner text content.
  text = text.replace(/<!--[\s\S]*?-->/gu, " ");
  // Preserve markdown autolinks `<https://...>` / `<user@example.com>` before stripping HTML tags.
  text = text.replace(/<((?:https?:\/\/|mailto:)[^>\s]+)>/giu, "$1");
  text = text.replace(/<([^\s<>@]+@[^\s<>@]+\.[^\s<>@]+)>/gu, "$1");
  text = text.replace(/<\/?[a-zA-Z][^>]*>/gu, " ");

  // Strip images, links, and inline footnotes.
  text = stripImagesAndLinks(text, includeImageAlt);

  // Unwrap inline code spans (`` ``code`` `` or `` `code` ``).
  text = text.replace(/(`+)([\s\S]*?)\1/gu, (_m, _ticks: string, inner: string) =>
    inner.trim(),
  );

  // Strip strikethrough (`~~text~~`) and emphasis (`***`, `**`, `*`, `__`, `_`).
  // Underscore emphasis respects word boundaries so `snake_case_name` stays intact.
  text = text.replace(/~~([\s\S]+?)~~/gu, "$1");
  text = text.replace(/\*\*\*([\s\S]+?)\*\*\*/gu, "$1");
  text = text.replace(/\*\*([\s\S]+?)\*\*/gu, "$1");
  text = text.replace(/\*([^*\n]+?)\*/gu, "$1");
  text = text.replace(/(?<![\p{L}\p{N}])___([\s\S]+?)___(?![\p{L}\p{N}])/gu, "$1");
  text = text.replace(/(?<![\p{L}\p{N}])__([\s\S]+?)__(?![\p{L}\p{N}])/gu, "$1");
  text = text.replace(/(?<![\p{L}\p{N}])_([^_\n]+?)_(?![\p{L}\p{N}])/gu, "$1");

  // Unescape remaining backslash escapes.
  text = text.replace(/\\([\\`*_{}[\]()#+\-.!|>~])/gu, "$1");

  // Collapse whitespace.
  text = text.replace(/\s+/gu, " ").trim();

  if (options.maxLength !== undefined && options.maxLength > 0) {
    return truncateWithoutMidWordChop(text, options.maxLength, ellipsis);
  }

  return text;
}
