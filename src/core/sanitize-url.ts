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

const SVG_NS = "http://www.w3.org/2000/svg";

const NAMED_HTML_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  apos: "'",
  bsol: "\\",
  colon: ":",
  commat: "@",
  dash: "-",
  equals: "=",
  excl: "!",
  gt: ">",
  hyphen: "-",
  lowbar: "_",
  lpar: "(",
  lt: "<",
  nbsp: "\u00a0",
  newline: "\n",
  num: "#",
  period: ".",
  plus: "+",
  quest: "?",
  quot: '"',
  rpar: ")",
  semi: ";",
  sol: "/",
  tab: "\t",
};

const HTML_ENTITY_RE =
  /&(?:#x0*([0-9a-f]+);?|#0*(\d+);?|([a-z]+);)/giu;

/**
 * Decode numeric (decimal/hex, including semicolon-optional HTML5 forms) and
 * URL-relevant named HTML entities (such as `&colon;`, `&tab;`, `&newline;`).
 * Runs up to 3 passes so doubly-encoded obfuscations are also revealed before
 * URL/attribute validation.
 */
function decodeHtmlEntities(value: string): string {
  let current = value;
  for (let pass = 0; pass < 3; pass += 1) {
    const next = current.replace(
      HTML_ENTITY_RE,
      (match, hex?: string, dec?: string, named?: string) => {
        if (hex !== undefined) {
          const codePoint = Number.parseInt(hex, 16);
          if (
            !Number.isFinite(codePoint) ||
            codePoint <= 0 ||
            codePoint > 0x10ffff ||
            (codePoint >= 0xd800 && codePoint <= 0xdfff)
          ) {
            return "";
          }
          return String.fromCodePoint(codePoint);
        }
        if (dec !== undefined) {
          const codePoint = Number.parseInt(dec, 10);
          if (
            !Number.isFinite(codePoint) ||
            codePoint <= 0 ||
            codePoint > 0x10ffff ||
            (codePoint >= 0xd800 && codePoint <= 0xdfff)
          ) {
            return "";
          }
          return String.fromCodePoint(codePoint);
        }
        if (named !== undefined) {
          const replacement = NAMED_HTML_ENTITIES[named.toLowerCase()];
          if (replacement !== undefined) {
            return replacement;
          }
        }
        return match;
      },
    );
    if (next === current) {
      break;
    }
    current = next;
  }
  return current;
}

const ALLOWED_SVG_TAGS = new Set<string>([
  "svg",
  "g",
  "defs",
  "symbol",
  "use",
  "a",
  "title",
  "desc",
  "switch",
  "path",
  "rect",
  "circle",
  "ellipse",
  "line",
  "polyline",
  "polygon",
  "text",
  "tspan",
  "textpath",
  "marker",
  "clippath",
  "mask",
  "pattern",
  "lineargradient",
  "radialgradient",
  "stop",
  "filter",
  "feblend",
  "fecolormatrix",
  "fecomponenttransfer",
  "fecomposite",
  "feconvolvematrix",
  "fediffuselighting",
  "fedisplacementmap",
  "fedistantlight",
  "fedropshadow",
  "feflood",
  "fefunca",
  "fefuncb",
  "fefuncg",
  "fefuncr",
  "fegaussianblur",
  "femerge",
  "femergenode",
  "femorphology",
  "feoffset",
  "fepointlight",
  "fespecularlighting",
  "fespotlight",
  "fetile",
  "feturbulence",
]);

const CANONICAL_SVG_TAGS: Readonly<Record<string, string>> = {
  clippath: "clipPath",
  feblend: "feBlend",
  fecolormatrix: "feColorMatrix",
  fecomponenttransfer: "feComponentTransfer",
  fecomposite: "feComposite",
  feconvolvematrix: "feConvolveMatrix",
  fediffuselighting: "feDiffuseLighting",
  fedisplacementmap: "feDisplacementMap",
  fedistantlight: "feDistantLight",
  fedropshadow: "feDropShadow",
  feflood: "feFlood",
  fefunca: "feFuncA",
  fefuncb: "feFuncB",
  fefuncg: "feFuncG",
  fefuncr: "feFuncR",
  fegaussianblur: "feGaussianBlur",
  femerge: "feMerge",
  femergenode: "feMergeNode",
  femorphology: "feMorphology",
  feoffset: "feOffset",
  fepointlight: "fePointLight",
  fespecularlighting: "feSpecularLighting",
  fespotlight: "feSpotLight",
  fetile: "feTile",
  feturbulence: "feTurbulence",
  lineargradient: "linearGradient",
  radialgradient: "radialGradient",
  textpath: "textPath",
};

const DROP_SUBTREE_TAGS = new Set<string>([
  "animate",
  "animatecolor",
  "animatemotion",
  "animatetransform",
  "applet",
  "audio",
  "button",
  "canvas",
  "discard",
  "embed",
  "foreignobject",
  "form",
  "handler",
  "iframe",
  "listener",
  "math",
  "mpath",
  "noscript",
  "object",
  "option",
  "script",
  "select",
  "set",
  "style",
  "template",
  "textarea",
  "video",
]);

const VOID_DISALLOWED_TAGS = new Set<string>([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

const ALLOWED_SVG_ATTRS = new Set<string>([
  "alignment-baseline",
  "amplitude",
  "azimuth",
  "basefrequency",
  "baseline-shift",
  "bias",
  "class",
  "clip-path",
  "clip-rule",
  "clippathunits",
  "color",
  "color-interpolation",
  "color-interpolation-filters",
  "cx",
  "cy",
  "d",
  "diffuseconstant",
  "dir",
  "display",
  "divisor",
  "dominant-baseline",
  "dx",
  "dy",
  "edgemode",
  "elevation",
  "exponent",
  "fill",
  "fill-opacity",
  "fill-rule",
  "filter",
  "filterunits",
  "flood-color",
  "flood-opacity",
  "font-family",
  "font-size",
  "font-stretch",
  "font-style",
  "font-variant",
  "font-weight",
  "fr",
  "fx",
  "fy",
  "gradienttransform",
  "gradientunits",
  "height",
  "id",
  "in",
  "in2",
  "intercept",
  "isolation",
  "k1",
  "k2",
  "k3",
  "k4",
  "kernelmatrix",
  "lang",
  "lengthadjust",
  "letter-spacing",
  "limitingconeangle",
  "marker-end",
  "marker-mid",
  "marker-start",
  "markerheight",
  "markerunits",
  "markerwidth",
  "mask",
  "maskcontentunits",
  "maskunits",
  "method",
  "mix-blend-mode",
  "mode",
  "numoctaves",
  "offset",
  "opacity",
  "operator",
  "order",
  "orient",
  "overflow",
  "paint-order",
  "pathlength",
  "patterncontentunits",
  "patterntransform",
  "patternunits",
  "points",
  "pointsatx",
  "pointsaty",
  "pointsatz",
  "preservealpha",
  "preserveaspectratio",
  "primitiveunits",
  "r",
  "radius",
  "refx",
  "refy",
  "result",
  "role",
  "rotate",
  "rx",
  "ry",
  "scale",
  "seed",
  "shape-rendering",
  "side",
  "slope",
  "spacing",
  "specularconstant",
  "specularexponent",
  "spreadmethod",
  "startoffset",
  "stddeviation",
  "stitchtiles",
  "stop-color",
  "stop-opacity",
  "stroke",
  "stroke-dasharray",
  "stroke-dashoffset",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-miterlimit",
  "stroke-opacity",
  "stroke-width",
  "surfacescale",
  "tabindex",
  "tablevalues",
  "targetx",
  "targety",
  "text-anchor",
  "text-decoration",
  "text-rendering",
  "textlength",
  "transform",
  "transform-origin",
  "type",
  "values",
  "vector-effect",
  "viewbox",
  "visibility",
  "width",
  "word-spacing",
  "writing-mode",
  "x",
  "x1",
  "x2",
  "xchannelselector",
  "y",
  "y1",
  "y2",
  "ychannelselector",
]);

const CANONICAL_SVG_ATTRS: Readonly<Record<string, string>> = {
  basefrequency: "baseFrequency",
  clippathunits: "clipPathUnits",
  diffuseconstant: "diffuseConstant",
  edgemode: "edgeMode",
  filterunits: "filterUnits",
  gradienttransform: "gradientTransform",
  gradientunits: "gradientUnits",
  kernelmatrix: "kernelMatrix",
  lengthadjust: "lengthAdjust",
  limitingconeangle: "limitingConeAngle",
  markerheight: "markerHeight",
  markerunits: "markerUnits",
  markerwidth: "markerWidth",
  maskcontentunits: "maskContentUnits",
  maskunits: "maskUnits",
  numoctaves: "numOctaves",
  pathlength: "pathLength",
  patterncontentunits: "patternContentUnits",
  patterntransform: "patternTransform",
  patternunits: "patternUnits",
  pointsatx: "pointsAtX",
  pointsaty: "pointsAtY",
  pointsatz: "pointsAtZ",
  preservealpha: "preserveAlpha",
  preserveaspectratio: "preserveAspectRatio",
  primitiveunits: "primitiveUnits",
  refx: "refX",
  refy: "refY",
  specularconstant: "specularConstant",
  specularexponent: "specularExponent",
  spreadmethod: "spreadMethod",
  startoffset: "startOffset",
  stddeviation: "stdDeviation",
  stitchtiles: "stitchTiles",
  surfacescale: "surfaceScale",
  tablevalues: "tableValues",
  targetx: "targetX",
  targety: "targetY",
  textlength: "textLength",
  viewbox: "viewBox",
  xchannelselector: "xChannelSelector",
  "xlink:href": "xlink:href",
  "xml:space": "xml:space",
  "xmlns:xlink": "xmlns:xlink",
  ychannelselector: "yChannelSelector",
};

const ALLOWED_SVG_STYLE_PROPS = new Set<string>([
  "alignment-baseline",
  "background",
  "background-color",
  "clip-path",
  "color",
  "cursor",
  "display",
  "dominant-baseline",
  "fill",
  "fill-opacity",
  "fill-rule",
  "filter",
  "font",
  "font-family",
  "font-size",
  "font-style",
  "font-variant",
  "font-weight",
  "height",
  "letter-spacing",
  "line-height",
  "margin",
  "marker-end",
  "marker-mid",
  "marker-start",
  "max-height",
  "max-width",
  "min-height",
  "min-width",
  "opacity",
  "overflow",
  "padding",
  "paint-order",
  "rx",
  "ry",
  "shape-rendering",
  "stop-color",
  "stop-opacity",
  "stroke",
  "stroke-dasharray",
  "stroke-dashoffset",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-miterlimit",
  "stroke-opacity",
  "stroke-width",
  "text-align",
  "text-anchor",
  "text-decoration",
  "transform",
  "transform-origin",
  "vector-effect",
  "visibility",
  "white-space",
  "width",
  "word-spacing",
]);

const SAFE_ARIA_OR_DATA_ATTR_RE = /^(?:aria|data)-[a-z0-9_-]+$/u;
const SAFE_LOCAL_FRAGMENT_RE = /^#[a-zA-Z0-9_.:-]+$/u;
const CSS_URL_CALL_RE = /url\s*\(([^)]*)\)/giu;
const SAFE_CSS_FRAGMENT_URL_RE = /^['"]?#[a-zA-Z0-9_.:-]+['"]?$/u;
const DANGEROUS_ATTR_VALUE_RE =
  /(?:javascript|vbscript|data)\s*:|expression\s*\(|@import|behavior\s*:|-moz-binding/iu;
const SAFE_LINK_TARGETS = new Set(["_blank", "_self", "_parent", "_top"]);

function hasOnlySafeLocalCssUrls(value: string): boolean {
  const probe = decodeHtmlEntities(value).replace(CONTROL_CHARS_RE, "");
  if (!/url\s*\(/iu.test(probe)) {
    return true;
  }
  let matched = false;
  CSS_URL_CALL_RE.lastIndex = 0;
  let match = CSS_URL_CALL_RE.exec(probe);
  while (match !== null) {
    matched = true;
    const inner = (match[1] ?? "").trim();
    if (!SAFE_CSS_FRAGMENT_URL_RE.test(inner)) {
      return false;
    }
    match = CSS_URL_CALL_RE.exec(probe);
  }
  return matched;
}

function sanitizeSvgInlineStyle(rawStyle: string): string | null {
  const decoded = decodeHtmlEntities(rawStyle)
    .replace(CONTROL_CHARS_RE, "")
    .replace(/\/\*[\s\S]*?\*\//gu, "");

  if (decoded.includes("\\") || decoded.includes("<") || decoded.includes(">")) {
    return null;
  }

  const safeDeclarations: string[] = [];
  for (const part of decoded.split(";")) {
    const trimmed = part.trim();
    if (!trimmed) {
      continue;
    }
    const colonIdx = trimmed.indexOf(":");
    if (colonIdx <= 0) {
      continue;
    }
    const prop = trimmed.slice(0, colonIdx).trim().toLowerCase();
    const val = trimmed.slice(colonIdx + 1).trim();
    if (!prop || !val || !ALLOWED_SVG_STYLE_PROPS.has(prop)) {
      continue;
    }
    const compactVal = val.replace(SCHEME_STRIP_RE, "");
    if (DANGEROUS_ATTR_VALUE_RE.test(val) || DANGEROUS_ATTR_VALUE_RE.test(compactVal)) {
      continue;
    }
    if (!hasOnlySafeLocalCssUrls(val)) {
      continue;
    }
    safeDeclarations.push(`${prop}: ${val}`);
  }

  return safeDeclarations.length > 0 ? safeDeclarations.join("; ") : null;
}

function sanitizeSvgAttribute(
  tagLower: string,
  attrName: string,
  rawValue: string,
): string | null {
  const lower = attrName.toLowerCase();

  // Explicitly block every inline event handler attribute (on*).
  if (lower.startsWith("on")) {
    return null;
  }

  if (lower === "href" || lower === "xlink:href") {
    const decoded = decodeHtmlEntities(rawValue);
    if (tagLower === "a") {
      return sanitizeUrl(decoded, {
        allowedProtocols: ["http:", "https:", "mailto:"],
        allowRelative: true,
        allowProtocolRelative: false,
      });
    }
    if (tagLower === "use") {
      const cleaned = decoded.replace(CONTROL_CHARS_RE, "").trim();
      return SAFE_LOCAL_FRAGMENT_RE.test(cleaned) ? cleaned : null;
    }
    return null;
  }

  if (lower === "xmlns") {
    return rawValue.trim() === SVG_NS ? SVG_NS : null;
  }

  if (lower === "xmlns:xlink") {
    return rawValue.trim() === "http://www.w3.org/1999/xlink"
      ? "http://www.w3.org/1999/xlink"
      : null;
  }

  if (lower === "xml:space") {
    const v = rawValue.trim();
    return v === "preserve" || v === "default" ? v : null;
  }

  if (lower === "style") {
    return sanitizeSvgInlineStyle(rawValue);
  }

  if (lower === "target") {
    if (tagLower !== "a") {
      return null;
    }
    const v = rawValue.trim();
    return SAFE_LINK_TARGETS.has(v) ? v : null;
  }

  if (lower === "rel") {
    if (tagLower !== "a") {
      return null;
    }
    return rawValue.replace(CONTROL_CHARS_RE, "").trim();
  }

  if (SAFE_ARIA_OR_DATA_ATTR_RE.test(lower)) {
    return rawValue.replace(CONTROL_CHARS_RE, "");
  }

  if (!ALLOWED_SVG_ATTRS.has(lower)) {
    return null;
  }

  const decoded = decodeHtmlEntities(rawValue).replace(CONTROL_CHARS_RE, "");
  const compact = decoded.replace(SCHEME_STRIP_RE, "");
  if (DANGEROUS_ATTR_VALUE_RE.test(decoded) || DANGEROUS_ATTR_VALUE_RE.test(compact)) {
    return null;
  }
  if (!hasOnlySafeLocalCssUrls(decoded)) {
    return null;
  }

  return rawValue.replace(CONTROL_CHARS_RE, "");
}

function sanitizeSvgElementTree(element: Element): void {
  const tagLower = element.localName.toLowerCase();

  for (const attr of Array.from(element.attributes)) {
    const safe = sanitizeSvgAttribute(tagLower, attr.name, attr.value);
    if (safe === null) {
      element.removeAttributeNode(attr);
    } else if (safe !== attr.value) {
      if (attr.namespaceURI) {
        element.setAttributeNS(attr.namespaceURI, attr.name, safe);
      } else {
        element.setAttribute(attr.name, safe);
      }
    }
  }

  // `<title>` and `<desc>` are HTML integration points in HTML5 SVG parsing.
  // Strip all nested elements so markup cannot break out into HTML (mXSS).
  const isTextOnlySvgContainer = tagLower === "title" || tagLower === "desc";

  for (const child of Array.from(element.childNodes)) {
    if (child.nodeType === 3 /* TEXT_NODE */) {
      continue;
    }
    if (isTextOnlySvgContainer || child.nodeType !== 1 /* ELEMENT_NODE */) {
      child.parentNode?.removeChild(child);
      continue;
    }

    const childEl = child as Element;
    const childTag = childEl.localName.toLowerCase();
    if (childEl.namespaceURI !== SVG_NS || !ALLOWED_SVG_TAGS.has(childTag)) {
      childEl.parentNode?.removeChild(childEl);
      continue;
    }

    sanitizeSvgElementTree(childEl);
  }
}

function sanitizeMermaidSvgWithDom(svg: string): string {
  const parser = new DOMParser();
  const doc = parser.parseFromString(svg, "text/html");
  const svgRoots = Array.from(doc.body.children).filter(
    (child) =>
      child.namespaceURI === SVG_NS &&
      child.localName.toLowerCase() === "svg",
  );

  if (svgRoots.length === 0) {
    return "";
  }

  let output = "";
  for (const root of svgRoots) {
    sanitizeSvgElementTree(root);
    output += root.outerHTML;
  }
  return output;
}

function escapeXmlText(text: string): string {
  return text
    .replace(/&/gu, "&amp;")
    .replace(/</gu, "&lt;")
    .replace(/>/gu, "&gt;");
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/gu, "&amp;")
    .replace(/"/gu, "&quot;")
    .replace(/</gu, "&lt;")
    .replace(/>/gu, "&gt;");
}

function isTagWhitespace(ch: string): boolean {
  return ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f";
}

function isTagNameChar(ch: string): boolean {
  return /[a-zA-Z0-9:_-]/u.test(ch);
}

/**
 * Hardened non-DOM allowlist tokenizer fallback for SSR / headless runtimes
 * where `DOMParser` is unavailable.
 */
function sanitizeMermaidSvgFallback(svg: string): string {
  const len = svg.length;
  let i = 0;
  let output = "";
  const openStack: string[] = [];
  const skipStack: string[] = [];
  let svgDepth = 0;

  while (i < len) {
    const ch = svg[i]!;

    if (ch !== "<") {
      const nextLt = svg.indexOf("<", i);
      const end = nextLt === -1 ? len : nextLt;
      if (svgDepth > 0 && skipStack.length === 0) {
        const textChunk = svg.slice(i, end);
        output += escapeXmlText(decodeHtmlEntities(textChunk));
      }
      i = end;
      continue;
    }

    // Comments: <!-- ... -->
    if (svg.startsWith("<!--", i)) {
      const closeIdx = svg.indexOf("-->", i + 4);
      i = closeIdx === -1 ? len : closeIdx + 3;
      continue;
    }

    // CDATA: <![CDATA[ ... ]]>
    if (svg.slice(i, i + 9).toUpperCase() === "<![CDATA[") {
      const closeIdx = svg.indexOf("]]>", i + 9);
      i = closeIdx === -1 ? len : closeIdx + 3;
      continue;
    }

    // Processing instructions / declarations: <?...?> or <!...>
    if (svg[i + 1] === "?" || svg[i + 1] === "!") {
      const closeIdx = svg.indexOf(">", i + 2);
      i = closeIdx === -1 ? len : closeIdx + 1;
      continue;
    }

    // Closing tag: </tagName ...>
    if (svg[i + 1] === "/") {
      let j = i + 2;
      while (j < len && isTagWhitespace(svg[j]!)) {
        j += 1;
      }
      const nameStart = j;
      while (j < len && isTagNameChar(svg[j]!)) {
        j += 1;
      }
      const closeTag = svg.slice(nameStart, j).toLowerCase();
      const closeGt = svg.indexOf(">", j);
      i = closeGt === -1 ? len : closeGt + 1;

      if (!closeTag) {
        continue;
      }

      if (skipStack.length > 0) {
        const matchIdx = skipStack.lastIndexOf(closeTag);
        if (matchIdx !== -1) {
          skipStack.length = matchIdx;
        }
        continue;
      }

      if (svgDepth > 0 && ALLOWED_SVG_TAGS.has(closeTag)) {
        const matchIdx = openStack.lastIndexOf(closeTag);
        if (matchIdx !== -1) {
          while (openStack.length > matchIdx) {
            const popped = openStack.pop()!;
            const canonicalPopped = CANONICAL_SVG_TAGS[popped] ?? popped;
            output += `</${canonicalPopped}>`;
            if (popped === "svg") {
              svgDepth = Math.max(0, svgDepth - 1);
            }
          }
        }
      }
      continue;
    }

    // Opening or self-closing tag: <tagName ...>
    let j = i + 1;
    if (j >= len || !/[a-zA-Z]/u.test(svg[j]!)) {
      if (svgDepth > 0 && skipStack.length === 0) {
        output += "&lt;";
      }
      i += 1;
      continue;
    }

    const nameStart = j;
    while (j < len && isTagNameChar(svg[j]!)) {
      j += 1;
    }
    const rawTagName = svg.slice(nameStart, j);
    const tagLower = rawTagName.toLowerCase();

    // Parse attributes up to closing `>` (treating `/` between attributes as a
    // separator just like HTML5 parsers, so `<svg/onload=alert(1)>` is parsed).
    const attrs: Array<{ name: string; value: string }> = [];
    let selfClosing = false;

    while (j < len) {
      while (j < len && isTagWhitespace(svg[j]!)) {
        j += 1;
      }
      if (j >= len) {
        break;
      }
      if (svg[j] === ">") {
        j += 1;
        break;
      }
      if (svg[j] === "/") {
        if (svg[j + 1] === ">") {
          selfClosing = true;
          j += 2;
          break;
        }
        // Stray `/` separator (e.g. `<svg/onload=1>`) — advance and parse next attr.
        j += 1;
        continue;
      }

      const attrNameStart = j;
      while (
        j < len &&
        !isTagWhitespace(svg[j]!) &&
        svg[j] !== "=" &&
        svg[j] !== ">" &&
        svg[j] !== "/"
      ) {
        j += 1;
      }
      const attrName = svg.slice(attrNameStart, j);
      if (!attrName) {
        j += 1;
        continue;
      }

      while (j < len && isTagWhitespace(svg[j]!)) {
        j += 1;
      }

      let attrValue = "";
      if (j < len && svg[j] === "=") {
        j += 1;
        while (j < len && isTagWhitespace(svg[j]!)) {
          j += 1;
        }
        if (j < len && (svg[j] === '"' || svg[j] === "'")) {
          const quote = svg[j]!;
          j += 1;
          const valStart = j;
          while (j < len && svg[j] !== quote) {
            j += 1;
          }
          attrValue = svg.slice(valStart, j);
          if (j < len && svg[j] === quote) {
            j += 1;
          }
        } else {
          const valStart = j;
          while (
            j < len &&
            !isTagWhitespace(svg[j]!) &&
            svg[j] !== ">"
          ) {
            if (svg[j] === "/" && svg[j + 1] === ">") {
              break;
            }
            j += 1;
          }
          attrValue = svg.slice(valStart, j);
        }
      }

      attrs.push({ name: attrName, value: attrValue });
    }

    i = j;

    if (skipStack.length > 0) {
      if (!selfClosing && DROP_SUBTREE_TAGS.has(tagLower) && !VOID_DISALLOWED_TAGS.has(tagLower)) {
        skipStack.push(tagLower);
      }
      continue;
    }

    if (DROP_SUBTREE_TAGS.has(tagLower)) {
      if (!selfClosing && !VOID_DISALLOWED_TAGS.has(tagLower)) {
        skipStack.push(tagLower);
      }
      continue;
    }

    // Outside any `<svg>` root, ignore everything except `<svg>`.
    if (svgDepth === 0 && tagLower !== "svg") {
      continue;
    }

    // Inside `<title>` or `<desc>`, drop all nested elements to prevent mXSS.
    const parentTag = openStack[openStack.length - 1];
    if (parentTag === "title" || parentTag === "desc") {
      continue;
    }

    if (!ALLOWED_SVG_TAGS.has(tagLower)) {
      continue;
    }

    const canonicalTag = CANONICAL_SVG_TAGS[tagLower] ?? tagLower;
    let attrOut = "";
    const seenAttrs = new Set<string>();
    for (const attr of attrs) {
      const attrLower = attr.name.toLowerCase();
      if (seenAttrs.has(attrLower)) {
        continue;
      }
      const decodedVal = decodeHtmlEntities(attr.value);
      const safe = sanitizeSvgAttribute(tagLower, attr.name, decodedVal);
      if (safe === null) {
        continue;
      }
      seenAttrs.add(attrLower);
      const canonicalAttr = CANONICAL_SVG_ATTRS[attrLower] ?? attrLower;
      attrOut += ` ${canonicalAttr}="${escapeXmlAttr(safe)}"`;
    }

    if (selfClosing) {
      output += `<${canonicalTag}${attrOut} />`;
    } else {
      output += `<${canonicalTag}${attrOut}>`;
      openStack.push(tagLower);
      if (tagLower === "svg") {
        svgDepth += 1;
      }
    }
  }

  while (openStack.length > 0) {
    const popped = openStack.pop()!;
    const canonicalPopped = CANONICAL_SVG_TAGS[popped] ?? popped;
    output += `</${canonicalPopped}>`;
  }

  return output;
}

/**
 * Defense-in-depth allowlist sanitizer for rendered Mermaid SVG markup.
 *
 * Uses `DOMParser` when available (browser/jsdom) and falls back to a strict
 * stateful allowlist tokenizer in non-DOM environments. Decodes HTML entities
 * before URL validation and strips dangerous elements (scripts, styles,
 * foreignObject, SMIL animations, embeds, forms, MathML, event handlers, and
 * unsafe URLs) while preserving safe static SVG diagrams.
 */
export function sanitizeMermaidSvg(svg: string): string {
  if (!svg || typeof svg !== "string") {
    return "";
  }

  if (typeof DOMParser !== "undefined") {
    try {
      return sanitizeMermaidSvgWithDom(svg);
    } catch {
      return sanitizeMermaidSvgFallback(svg);
    }
  }

  return sanitizeMermaidSvgFallback(svg);
}
