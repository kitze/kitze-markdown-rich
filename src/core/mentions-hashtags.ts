export type RichTextToken =
  | { type: "text"; value: string }
  | { type: "mention"; username: string; value: string }
  | { type: "hashtag"; tag: string; slug: string; value: string };

export interface SplitMentionsAndHashtagsOptions {
  /** Parse `@username` tokens. @default true */
  mentions?: boolean;
  /** Parse `#topic` tokens. @default true */
  hashtags?: boolean;
  /** Maximum mention username length. @default 64 */
  maxMentionLength?: number;
  /** Maximum hashtag length. @default 50 */
  maxHashtagLength?: number;
}

const FENCE_AT_START_RE = /^[ ]{0,3}(`{3,}|~{3,})([^\r\n]*)$/u;
const CLOSING_FENCE_LINE_RE = /^[ ]{0,3}(`{3,}|~{3,})[ \t]*$/u;
const URL_START_RE = /^(?:https?:\/\/|www\.)[^\s<>()]+/iu;
const MENTION_PREV_BLOCK_RE = /[\p{L}\p{M}\p{N}._%+\-/@]/u;
const MENTION_BODY_RE = /^([\p{L}\p{N}][\p{L}\p{N}._-]*)/u;
const HASHTAG_PREV_BLOCK_RE = /[\p{L}\p{N}_/#&]/u;
const HASHTAG_BODY_RE = /^([\p{L}\p{N}][\p{L}\p{N}_-]*)/u;
const HAS_LETTER_RE = /\p{L}/u;

function matchFencedCodeSpan(text: string, start: number): number {
  // Fenced code blocks only start at the beginning of a string or right after `\n`.
  if (start > 0 && text[start - 1] !== "\n") {
    return -1;
  }

  const lineEnd = text.indexOf("\n", start);
  const rawFirstLine =
    lineEnd === -1 ? text.slice(start) : text.slice(start, lineEnd);
  const firstLine = rawFirstLine.endsWith("\r")
    ? rawFirstLine.slice(0, -1)
    : rawFirstLine;
  const openMatch = FENCE_AT_START_RE.exec(firstLine);
  if (!openMatch) {
    return -1;
  }

  const fenceRun = openMatch[1] ?? "";
  const rawInfo = openMatch[2] ?? "";
  const fenceChar = fenceRun[0];
  if (fenceChar === "`" && rawInfo.includes("`")) {
    return -1;
  }

  if (lineEnd === -1) {
    return text.length;
  }

  let cursor = lineEnd + 1;
  while (cursor < text.length) {
    const nextNewline = text.indexOf("\n", cursor);
    const rawLine =
      nextNewline === -1 ? text.slice(cursor) : text.slice(cursor, nextNewline);
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    const closeMatch = CLOSING_FENCE_LINE_RE.exec(line);
    const closeRun = closeMatch?.[1];
    if (closeRun && closeRun[0] === fenceChar && closeRun.length >= fenceRun.length) {
      return nextNewline === -1 ? text.length : nextNewline + 1;
    }
    if (nextNewline === -1) {
      return text.length;
    }
    cursor = nextNewline + 1;
  }

  return text.length;
}

function matchInlineCodeSpan(text: string, start: number): number {
  if (text[start] !== "`") {
    return -1;
  }

  let tickCount = 0;
  while (start + tickCount < text.length && text[start + tickCount] === "`") {
    tickCount += 1;
  }

  let cursor = start + tickCount;
  while (cursor < text.length) {
    if (text[cursor] === "`") {
      let closeCount = 0;
      while (cursor + closeCount < text.length && text[cursor + closeCount] === "`") {
        closeCount += 1;
      }
      if (closeCount === tickCount) {
        return cursor + closeCount;
      }
      cursor += closeCount;
    } else {
      cursor += 1;
    }
  }

  return -1;
}

function matchUrlSpan(text: string, start: number): number {
  if (start > 0) {
    const prev = text[start - 1] ?? "";
    if (/[\p{L}\p{N}_/]/u.test(prev)) {
      return -1;
    }
  }
  const rest = text.slice(start);
  const match = URL_START_RE.exec(rest);
  if (!match) {
    return -1;
  }
  let url = match[0];
  // Trim trailing sentence punctuation not belonging to the URL.
  url = url.replace(/[.,!?;:'"]+$/u, "");
  return start + url.length;
}

function pushText(tokens: RichTextToken[], value: string): void {
  if (!value) {
    return;
  }
  const last = tokens.at(-1);
  if (last && last.type === "text") {
    last.value += value;
  } else {
    tokens.push({ type: "text", value });
  }
}

/**
 * Pure scanner that splits text into plain text, `@mention`, and `#hashtag`
 * tokens without matching inside emails, URLs, inline code spans, or fenced
 * code blocks.
 */
export function splitMentionsAndHashtags(
  text: string,
  options: SplitMentionsAndHashtagsOptions = {},
): RichTextToken[] {
  if (!text) {
    return [];
  }

  const enableMentions = options.mentions ?? true;
  const enableHashtags = options.hashtags ?? true;
  const maxMentionLength = options.maxMentionLength ?? 64;
  const maxHashtagLength = options.maxHashtagLength ?? 50;

  if (!enableMentions && !enableHashtags) {
    return [{ type: "text", value: text }];
  }

  const tokens: RichTextToken[] = [];
  let i = 0;
  let textStart = 0;

  const flushText = (end: number) => {
    if (end > textStart) {
      pushText(tokens, text.slice(textStart, end));
    }
  };

  while (i < text.length) {
    const ch = text[i];

    // 1. Skip fenced code blocks untouched.
    if (ch === "`" || ch === "~" || ch === " ") {
      const fenceEnd = matchFencedCodeSpan(text, i);
      if (fenceEnd !== -1) {
        i = fenceEnd;
        continue;
      }
    }

    // 2. Skip inline code spans untouched.
    if (ch === "`") {
      const codeEnd = matchInlineCodeSpan(text, i);
      if (codeEnd !== -1) {
        i = codeEnd;
        continue;
      }
    }

    // 3. Skip URLs untouched (so `https://site.com/docs#anchor` and `https://x.com/@user` stay intact).
    if (
      ch === "h" ||
      ch === "H" ||
      ch === "w" ||
      ch === "W"
    ) {
      const urlEnd = matchUrlSpan(text, i);
      if (urlEnd !== -1) {
        i = urlEnd;
        continue;
      }
    }

    // 4. @mention
    if (enableMentions && ch === "@") {
      const prevChar = i > 0 ? (text[i - 1] ?? "") : "";
      if (i === 0 || !MENTION_PREV_BLOCK_RE.test(prevChar)) {
        const bodyMatch = MENTION_BODY_RE.exec(text.slice(i + 1));
        const rawCandidate = bodyMatch?.[1];
        if (rawCandidate) {
          const cleanUsername = rawCandidate.replace(/[.-]+$/u, "");
          const endIdx = i + 1 + cleanUsername.length;
          const nextChar = text[endIdx] ?? "";

          if (
            cleanUsername.length > 0 &&
            cleanUsername.length <= maxMentionLength &&
            nextChar !== "@"
          ) {
            flushText(i);
            tokens.push({
              type: "mention",
              username: cleanUsername,
              value: `@${cleanUsername}`,
            });
            i = endIdx;
            textStart = i;
            continue;
          }
        }
      }
    }

    // 5. #hashtag
    if (enableHashtags && ch === "#") {
      const prevChar = i > 0 ? (text[i - 1] ?? "") : "";
      if (i === 0 || !HASHTAG_PREV_BLOCK_RE.test(prevChar)) {
        const bodyMatch = HASHTAG_BODY_RE.exec(text.slice(i + 1));
        const rawCandidate = bodyMatch?.[1];
        if (rawCandidate) {
          const cleanTag = rawCandidate.replace(/[-_]+$/u, "");
          const endIdx = i + 1 + cleanTag.length;
          const nextChar = text[endIdx] ?? "";

          if (
            cleanTag.length > 0 &&
            cleanTag.length <= maxHashtagLength &&
            HAS_LETTER_RE.test(cleanTag) &&
            nextChar !== "#" &&
            nextChar !== "/"
          ) {
            flushText(i);
            tokens.push({
              type: "hashtag",
              tag: cleanTag,
              slug: cleanTag.normalize("NFKC").toLowerCase(),
              value: `#${cleanTag}`,
            });
            i = endIdx;
            textStart = i;
            continue;
          }
        }
      }
    }

    i += 1;
  }

  flushText(text.length);
  return tokens;
}

/**
 * Extract unique mention usernames from text (in order of first appearance).
 */
export function extractMentions(
  text: string,
  options?: Omit<SplitMentionsAndHashtagsOptions, "mentions" | "hashtags">,
): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const token of splitMentionsAndHashtags(text, {
    ...options,
    mentions: true,
    hashtags: false,
  })) {
    if (token.type !== "mention") {
      continue;
    }
    const key = token.username.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(token.username);
    }
  }

  return result;
}

/**
 * Extract unique normalized hashtag slugs from text (in order of first appearance).
 */
export function extractHashtags(
  text: string,
  options?: Omit<SplitMentionsAndHashtagsOptions, "mentions" | "hashtags">,
): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const token of splitMentionsAndHashtags(text, {
    ...options,
    mentions: false,
    hashtags: true,
  })) {
    if (token.type !== "hashtag") {
      continue;
    }
    if (!seen.has(token.slug)) {
      seen.add(token.slug);
      result.push(token.slug);
    }
  }

  return result;
}
