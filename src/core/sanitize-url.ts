export const DEFAULT_ALLOWED_PROTOCOLS = [
  "http:",
  "https:",
  "mailto:",
  "tel:",
] as const;

export interface SanitizeUrlOptions {
  /**
   * Allowed URL protocols (case-insensitive, trailing colon optional).
   * @default ["http:", "https:", "mailto:", "tel:"]
   */
  allowedProtocols?: readonly string[];
  /**
   * Allow relative URLs (`/path`, `./path`, `../path`, `#hash`, `?query`, `path`).
   * @default true
   */
  allowRelative?: boolean;
  /**
   * Allow protocol-relative URLs (`//cdn.example.com/asset.png`).
   * Disabled by default to prevent open-redirect or mixed-protocol surprises.
   * @default false
   */
  allowProtocolRelative?: boolean;
}

const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]+/gu;
const SCHEME_STRIP_RE = /[\u0000-\u0020\u007f]+/gu;

function normalizeProtocol(protocol: string): string {
  const trimmed = protocol.trim().toLowerCase();
  return trimmed.endsWith(":") ? trimmed : `${trimmed}:`;
}

/**
 * Sanitize a URL for safe use in links and media elements.
 *
 * Blocks dangerous schemes (`javascript:`, `vbscript:`, `data:`, etc.),
 * including control-character and whitespace bypasses (`java\nscript:`,
 * `\tjavascript:`, `j a v a s c r i p t:`).
 *
 * Returns the cleaned safe URL string, or `null` when rejected.
 */
export function sanitizeUrl(
  url: string | null | undefined,
  options: SanitizeUrlOptions = {},
): string | null {
  if (typeof url !== "string") {
    return null;
  }

  const cleaned = url.replace(CONTROL_CHARS_RE, "").trim();
  if (cleaned.length === 0) {
    return null;
  }

  const allowRelative = options.allowRelative ?? true;
  const allowProtocolRelative = options.allowProtocolRelative ?? false;
  const allowedProtocols = new Set(
    (options.allowedProtocols ?? DEFAULT_ALLOWED_PROTOCOLS).map(
      normalizeProtocol,
    ),
  );

  // Strip ASCII whitespace and control characters before inspecting any scheme
  // so obfuscations like "java\nscript:" or "j a v a s c r i p t:" cannot slip past.
  const probe = cleaned.replace(SCHEME_STRIP_RE, "");
  if (probe.length === 0) {
    return null;
  }

  // Block backslash-based protocol-relative bypasses like "\\evil.com" or "/\evil.com".
  if (probe.startsWith("\\") || probe.startsWith("/\\")) {
    return null;
  }

  // Protocol-relative URLs ("//example.com")
  if (probe.startsWith("//")) {
    return allowProtocolRelative ? cleaned : null;
  }

  // Look for a scheme before the first path/query/hash delimiter.
  const firstDelimiter = probe.search(/[/?#]/u);
  const schemeSegment =
    firstDelimiter === -1 ? probe : probe.slice(0, firstDelimiter);
  const colonIndex = schemeSegment.indexOf(":");

  if (colonIndex !== -1) {
    const scheme = schemeSegment.slice(0, colonIndex + 1).toLowerCase();
    if (!allowedProtocols.has(scheme)) {
      return null;
    }

    // Ensure the non-stripped URL genuinely begins with the allowed scheme
    // rather than containing whitespace inside the scheme token ("ht tp://").
    if (!cleaned.toLowerCase().startsWith(scheme)) {
      return null;
    }

    // For http(s), require a valid absolute URL with a host.
    if (scheme === "http:" || scheme === "https:") {
      try {
        const parsed = new URL(cleaned);
        if (parsed.protocol !== scheme) {
          return null;
        }
      } catch {
        return null;
      }
    }

    return cleaned;
  }

  return allowRelative ? cleaned : null;
}

/**
 * Returns `true` when `sanitizeUrl(url, options)` accepts the URL.
 */
export function isSafeUrl(
  url: string | null | undefined,
  options?: SanitizeUrlOptions,
): boolean {
  return sanitizeUrl(url, options) !== null;
}

/**
 * Returns `true` for safe `http:` or `https:` URLs.
 */
export function isExternalUrl(url: string | null | undefined): boolean {
  const safe = sanitizeUrl(url, {
    allowedProtocols: ["http:", "https:"],
    allowRelative: false,
    allowProtocolRelative: false,
  });
  return safe !== null;
}

const SVG_DANGEROUS_TAG_BLOCK_RE =
  /<\s*(script|iframe|object|embed|applet|meta)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/giu;
const SVG_DANGEROUS_TAG_SELF_RE =
  /<\s*(script|iframe|object|embed|applet|meta)\b[^>]*\/?>/giu;
const SVG_EVENT_HANDLER_DOUBLE_RE = /\s+on[a-z0-9_-]+\s*=\s*"[^"]*"/giu;
const SVG_EVENT_HANDLER_SINGLE_RE = /\s+on[a-z0-9_-]+\s*=\s*'[^']*'/giu;
const SVG_EVENT_HANDLER_UNQUOTED_RE = /\s+on[a-z0-9_-]+\s*=\s*[^\s>]+/giu;
const SVG_HREF_ATTR_RE =
  /(\s(?:xlink:)?href\s*=\s*)(?:"([^"]*)"|'([^']*)')/giu;

/**
 * Defense-in-depth sanitizer for rendered Mermaid SVG markup.
 * Strips script/embed elements, inline event handlers, and unsafe href schemes
 * while keeping safe diagram structure intact.
 */
export function sanitizeMermaidSvg(svg: string): string {
  if (!svg) {
    return "";
  }

  return svg
    .replace(SVG_DANGEROUS_TAG_BLOCK_RE, "")
    .replace(SVG_DANGEROUS_TAG_SELF_RE, "")
    .replace(SVG_EVENT_HANDLER_DOUBLE_RE, "")
    .replace(SVG_EVENT_HANDLER_SINGLE_RE, "")
    .replace(SVG_EVENT_HANDLER_UNQUOTED_RE, "")
    .replace(
      SVG_HREF_ATTR_RE,
      (full, prefix: string, doubleVal?: string, singleVal?: string) => {
        const raw = doubleVal ?? singleVal ?? "";
        const safe = sanitizeUrl(raw, {
          allowedProtocols: ["http:", "https:", "mailto:"],
          allowRelative: true,
        });
        if (safe === null) {
          return "";
        }
        return doubleVal !== undefined
          ? `${prefix}"${safe}"`
          : `${prefix}'${safe}'`;
      },
    );
}
