import { sanitizeUrl } from "./sanitize-url";

export type PrettyLinkProvider =
  | "github"
  | "x"
  | "youtube"
  | "generic";

export interface PrettyLinkInfo {
  /** Sanitized URL string. */
  href: string;
  /** Human-readable chip label. */
  label: string;
  /** Hostname with optional leading `www.` stripped. */
  host: string;
  /** Detected well-known provider. */
  provider: PrettyLinkProvider;
  /** Whether the URL uses `http:` or `https:`. */
  isExternal: boolean;
}

export type PrettyLinkFormatter = (url: URL) => string | null | undefined;

export interface FormatPrettyLinkOptions {
  /** Maximum label length before path truncation with ellipsis. @default 48 */
  maxLength?: number;
  /** Remove leading `www.` from generic domain labels. @default true */
  stripWww?: boolean;
  /** Keep `http://` or `https://` protocol prefix in generic labels. @default false */
  includeProtocol?: boolean;
  /** Strip common tracking query params (`utm_*`, `ref`, `fbclid`, `gclid`). @default true */
  stripTrackingParams?: boolean;
  /** Optional custom formatters evaluated before built-in domain rules. */
  customFormatters?: readonly PrettyLinkFormatter[];
}

const TRACKING_PARAMS = new Set([
  "fbclid",
  "gclid",
  "dclid",
  "mc_cid",
  "mc_eid",
  "ref",
  "ref_src",
  "ref_url",
  "igshid",
]);

const X_NON_PROFILE_ROUTES = new Set([
  "compose",
  "explore",
  "hashtag",
  "home",
  "i",
  "intent",
  "login",
  "messages",
  "notifications",
  "search",
  "settings",
  "share",
  "signup",
]);

const GITHUB_NON_REPO_FIRST_SEGMENTS = new Set([
  "about",
  "collections",
  "enterprise",
  "events",
  "explore",
  "features",
  "issues",
  "login",
  "marketplace",
  "new",
  "notifications",
  "orgs",
  "pricing",
  "pulls",
  "search",
  "security",
  "settings",
  "signup",
  "sponsors",
  "topics",
  "trending",
]);

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function safeSliceByCodeUnits(text: string, maxUnits: number): string {
  if (maxUnits <= 0) {
    return "";
  }
  if (text.length <= maxUnits) {
    return text;
  }
  if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
    const segmenter = new Intl.Segmenter(undefined, {
      granularity: "grapheme",
    });
    let end = 0;
    for (const { segment, index } of segmenter.segment(text)) {
      const nextEnd = index + segment.length;
      if (nextEnd > maxUnits) {
        break;
      }
      end = nextEnd;
    }
    return text.slice(0, end);
  }
  let end = maxUnits;
  const lastUnit = text.charCodeAt(end - 1);
  if (lastUnit >= 0xd800 && lastUnit <= 0xdbff) {
    end -= 1;
  }
  return text.slice(0, end);
}

function truncateMiddleOrEnd(text: string, maxLength: number): string {
  if (maxLength <= 0 || text.length <= maxLength) {
    return text;
  }
  if (maxLength === 1) {
    return "…";
  }
  return `${safeSliceByCodeUnits(text, maxLength - 1).replace(/[/\-_.\s]+$/u, "")}…`;
}

/**
 * Strip `http(s)://`, leading `www.`, and trailing slash from a URL string.
 * Useful for compact link display and bare-URL comparison.
 */
export function shortUrl(href: string): string {
  return href
    .trim()
    .replace(/^https?:\/\//iu, "")
    .replace(/^www\./iu, "")
    .replace(/\/+$/u, "");
}

function formatGithubUrl(url: URL): string | null {
  const segments = url.pathname
    .split("/")
    .filter(Boolean)
    .map(safeDecode);

  if (segments.length === 0) {
    return "github.com";
  }

  const owner = segments[0];
  const repo = segments[1];
  const section = segments[2];
  const target = segments[3];

  if (!owner || GITHUB_NON_REPO_FIRST_SEGMENTS.has(owner.toLowerCase())) {
    return null;
  }

  if (!repo) {
    return `github.com/${owner}`;
  }

  if (
    (section === "pull" ||
      section === "issues" ||
      section === "discussions") &&
    target &&
    /^\d+$/u.test(target)
  ) {
    return `${owner}/${repo}#${target}`;
  }

  if (section === "commit" && target && /^[0-9a-f]{7,40}$/iu.test(target)) {
    return `${owner}/${repo}@${target.slice(0, 7)}`;
  }

  if (section === "releases" && target === "tag" && segments[4]) {
    return `${owner}/${repo} ${segments[4]}`;
  }

  if ((section === "blob" || section === "tree") && segments.length >= 5) {
    const filePath = segments.slice(4).join("/");
    return `${owner}/${repo}/${filePath}`;
  }

  if (segments.length === 2) {
    return `github.com/${owner}/${repo}`;
  }

  return null;
}

function formatXUrl(url: URL): string | null {
  const segments = url.pathname
    .split("/")
    .filter(Boolean)
    .map(safeDecode);

  if (segments.length === 0) {
    return "x.com";
  }

  const first = segments[0] ?? "";
  const handle = first.replace(/^@/u, "");
  if (!handle || X_NON_PROFILE_ROUTES.has(handle.toLowerCase())) {
    return null;
  }

  if (
    (segments[1] === "status" || segments[1] === "statuses") &&
    segments[2] &&
    /^\d+$/u.test(segments[2])
  ) {
    return `@${handle} on X`;
  }

  if (segments.length === 1) {
    return `x.com/@${handle}`;
  }

  return null;
}

function formatYoutubeUrl(url: URL, host: string): string | null {
  const segments = url.pathname
    .split("/")
    .filter(Boolean)
    .map(safeDecode);

  if (host === "youtu.be") {
    const videoId = segments[0];
    return videoId ? `youtu.be/${videoId}` : "youtube.com";
  }

  if (segments.length === 0) {
    return "youtube.com";
  }

  if (segments[0] === "watch") {
    const videoId = url.searchParams.get("v");
    return videoId ? `youtu.be/${videoId}` : "youtube.com/watch";
  }

  if (
    (segments[0] === "shorts" ||
      segments[0] === "live" ||
      segments[0] === "embed") &&
    segments[1]
  ) {
    return `youtu.be/${segments[1]}`;
  }

  if (segments[0]?.startsWith("@")) {
    return `youtube.com/${segments[0]}`;
  }

  if (segments[0] === "playlist") {
    return "youtube.com/playlist";
  }

  return null;
}

function formatGenericUrl(
  url: URL,
  options: Required<
    Pick<
      FormatPrettyLinkOptions,
      "stripWww" | "includeProtocol" | "stripTrackingParams"
    >
  >,
): string {
  const host = options.stripWww
    ? url.host.replace(/^www\./iu, "")
    : url.host;
  const protocolPrefix = options.includeProtocol ? `${url.protocol}//` : "";

  const decodedPath = safeDecode(url.pathname).replace(/\/+$/u, "");

  const keptParams = new URLSearchParams();
  for (const [key, value] of url.searchParams.entries()) {
    const lower = key.toLowerCase();
    if (
      options.stripTrackingParams &&
      (lower.startsWith("utm_") || TRACKING_PARAMS.has(lower))
    ) {
      continue;
    }
    keptParams.append(key, value);
  }
  const queryStr = keptParams.toString();
  const suffix = `${decodedPath}${queryStr ? `?${queryStr}` : ""}`;

  return `${protocolPrefix}${host}${suffix}`;
}

/**
 * Parse a URL and build rich pretty-link metadata including provider detection
 * and a readable formatted chip label.
 */
export function parsePrettyLink(
  url: string,
  options: FormatPrettyLinkOptions = {},
): PrettyLinkInfo | null {
  const safe = sanitizeUrl(url, {
    allowedProtocols: ["http:", "https:"],
    allowRelative: false,
    allowProtocolRelative: false,
  });

  if (!safe) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(safe);
  } catch {
    return null;
  }

  const maxLength = options.maxLength ?? 48;
  const stripWww = options.stripWww ?? true;
  const includeProtocol = options.includeProtocol ?? false;
  const stripTrackingParams = options.stripTrackingParams ?? true;
  const rawHost = parsed.hostname.toLowerCase();
  const host = stripWww ? rawHost.replace(/^www\./iu, "") : rawHost;

  // Custom formatters run first.
  if (options.customFormatters) {
    for (const formatter of options.customFormatters) {
      const custom = formatter(parsed);
      if (custom) {
        return {
          href: safe,
          label: truncateMiddleOrEnd(custom, maxLength),
          host,
          provider: "generic",
          isExternal: true,
        };
      }
    }
  }

  let provider: PrettyLinkProvider = "generic";
  let formatted: string | null = null;

  if (host === "github.com") {
    provider = "github";
    formatted = formatGithubUrl(parsed);
  } else if (host === "x.com" || host === "twitter.com" || host === "mobile.twitter.com") {
    provider = "x";
    formatted = formatXUrl(parsed);
  } else if (
    host === "youtube.com" ||
    host === "m.youtube.com" ||
    host === "youtu.be"
  ) {
    provider = "youtube";
    formatted = formatYoutubeUrl(parsed, host);
  }

  const label = truncateMiddleOrEnd(
    formatted ??
      formatGenericUrl(parsed, {
        stripWww,
        includeProtocol,
        stripTrackingParams,
      }),
    maxLength,
  );

  return {
    href: safe,
    label,
    host,
    provider,
    isExternal: true,
  };
}

/**
 * Convert a URL into a concise, human-readable link chip label.
 *
 * Recognizes GitHub repos/PRs/issues/commits/files, X/Twitter posts & profiles,
 * YouTube videos & channels, and cleanly formats and truncates generic URLs.
 */
export function formatPrettyLinkLabel(
  url: string,
  options: FormatPrettyLinkOptions = {},
): string {
  const parsed = parsePrettyLink(url, options);
  if (parsed) {
    return parsed.label;
  }
  const maxLength = options.maxLength ?? 48;
  return truncateMiddleOrEnd(shortUrl(url), maxLength);
}

/**
 * Returns `true` when the visible link text is just the bare URL (or its
 * `shortUrl` form), indicating that pretty-link mode may substitute a formatted
 * chip label without hiding custom anchor text.
 */
export function isBareUrlLink(href: string, linkText: string): boolean {
  const trimmedText = linkText.trim();
  if (!trimmedText) {
    return true;
  }
  const trimmedHref = href.trim();
  return (
    trimmedText === trimmedHref ||
    shortUrl(trimmedText).toLowerCase() === shortUrl(trimmedHref).toLowerCase()
  );
}
