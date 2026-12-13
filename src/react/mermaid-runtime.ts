import * as React from "react";

import { createMermaidRenderQueue } from "../core/mermaid";

export type MermaidThemeMode = "auto" | "light" | "dark";
export type ResolvedMermaidTheme = "light" | "dark";

export interface MermaidInitConfig {
  securityLevel?: "strict" | "loose" | "antiscript" | "sandbox";
  htmlLabels?: boolean;
  startOnLoad?: boolean;
  suppressErrorRendering?: boolean;
  theme?: string;
  themeVariables?: Record<string, string>;
  maxTextSize?: number;
  maxEdges?: number;
  flowchart?: Record<string, unknown>;
  sequence?: Record<string, unknown>;
  [key: string]: unknown;
}

/**
 * Caller-supplied Mermaid configuration accepted by `<MermaidDiagram />` and
 * `<MarkdownRich />`. Omits `securityLevel` and `htmlLabels` (both top-level
 * and inside `flowchart`) so strict sandboxing cannot be overridden.
 */
export type SafeMermaidInitConfig = Omit<
  MermaidInitConfig,
  "securityLevel" | "htmlLabels" | "flowchart"
> & {
  startOnLoad?: boolean;
  suppressErrorRendering?: boolean;
  theme?: string;
  themeVariables?: Record<string, string>;
  maxTextSize?: number;
  maxEdges?: number;
  flowchart?: Record<string, unknown> & { htmlLabels?: never };
  sequence?: Record<string, unknown>;
  securityLevel?: never;
  htmlLabels?: never;
};

export interface MermaidRenderOutput {
  svg: string;
  bindFunctions?: (element: Element) => void;
}

export interface MermaidApi {
  initialize: (config: MermaidInitConfig) => void;
  render: (
    id: string,
    text: string,
  ) => Promise<MermaidRenderOutput> | MermaidRenderOutput;
}

export type MermaidLoader = () => Promise<MermaidApi>;

export class MermaidNotInstalledError extends Error {
  readonly code = "MERMAID_NOT_INSTALLED" as const;

  constructor(cause?: unknown) {
    super(
      'Optional peer dependency "mermaid" is not installed. Install it with "pnpm add mermaid" (or pass a custom loadMermaid loader) to render Mermaid diagrams.',
    );
    this.name = "MermaidNotInstalledError";
    if (cause !== undefined) {
      this.cause = cause;
    }
  }
}

export const DEFAULT_MERMAID_THEME_VARIABLES: Readonly<
  Record<ResolvedMermaidTheme, Readonly<Record<string, string>>>
> = {
  dark: {
    actorBkg: "#27272a",
    actorBorder: "#71717a",
    actorTextColor: "#f4f4f5",
    background: "#18181b",
    clusterBkg: "#1f1f23",
    clusterBorder: "#3f3f46",
    edgeLabelBackground: "#18181b",
    fontFamily: "ui-sans-serif, system-ui, -apple-system, sans-serif",
    lineColor: "#a1a1aa",
    mainBkg: "#27272a",
    nodeBorder: "#71717a",
    noteBkgColor: "#27272a",
    noteBorderColor: "#71717a",
    noteTextColor: "#f4f4f5",
    primaryBorderColor: "#71717a",
    primaryColor: "#27272a",
    primaryTextColor: "#f4f4f5",
    secondaryBorderColor: "#52525b",
    secondaryColor: "#27272a",
    secondaryTextColor: "#f4f4f5",
    tertiaryBorderColor: "#3f3f46",
    tertiaryColor: "#1f1f23",
    tertiaryTextColor: "#f4f4f5",
    textColor: "#f4f4f5",
    titleColor: "#f4f4f5",
  },
  light: {
    actorBkg: "#f4f4f5",
    actorBorder: "#a1a1aa",
    actorTextColor: "#18181b",
    background: "#ffffff",
    clusterBkg: "#fafafa",
    clusterBorder: "#e4e4e7",
    edgeLabelBackground: "#ffffff",
    fontFamily: "ui-sans-serif, system-ui, -apple-system, sans-serif",
    lineColor: "#52525b",
    mainBkg: "#f4f4f5",
    nodeBorder: "#a1a1aa",
    noteBkgColor: "#f4f4f5",
    noteBorderColor: "#a1a1aa",
    noteTextColor: "#18181b",
    primaryBorderColor: "#a1a1aa",
    primaryColor: "#f4f4f5",
    primaryTextColor: "#18181b",
    secondaryBorderColor: "#d4d4d8",
    secondaryColor: "#f4f4f5",
    secondaryTextColor: "#18181b",
    tertiaryBorderColor: "#e4e4e7",
    tertiaryColor: "#fafafa",
    tertiaryTextColor: "#18181b",
    textColor: "#18181b",
    titleColor: "#18181b",
  },
};

export const defaultMermaidQueue = createMermaidRenderQueue({
  concurrency: 1,
});

const UNRESOLVED_MERMAID_RE =
  /(?:cannot find (?:module|package)|failed to resolve (?:module specifier|import)|failed to load url|unable to resolve|can't resolve)\s+['"`]?mermaid(?:\/[^'"`\s)]+)?['"`]?(?:[\s.,:;)]|$)/iu;

function isModuleNotFoundError(err: unknown, depth = 0): boolean {
  if (!(err instanceof Error) || depth > 4) {
    return false;
  }

  const msg = err.message;
  const lowerMsg = msg.toLowerCase();

  // Browser dynamic-import fetch errors represent network/chunk-loading
  // failures (offline, stale deploy, 404/CORS), not a missing peer package.
  if (lowerMsg.includes("failed to fetch dynamically imported module")) {
    return false;
  }

  if (UNRESOLVED_MERMAID_RE.test(msg)) {
    return true;
  }

  if ("cause" in err && err.cause !== undefined) {
    return isModuleNotFoundError(err.cause, depth + 1);
  }
  return false;
}

/**
 * Default lazy loader that dynamically imports the optional `"mermaid"` peer
 * dependency ONLY when a Mermaid diagram actually renders.
 */
export const defaultLoadMermaid: MermaidLoader = async () => {
  try {
    const mod: unknown = await import("mermaid");
    const resolved =
      (mod as { default?: MermaidApi } | null)?.default ??
      (mod as MermaidApi | null);

    if (
      !resolved ||
      typeof resolved.initialize !== "function" ||
      typeof resolved.render !== "function"
    ) {
      throw new Error(
        'Loaded "mermaid" module does not expose initialize() and render().',
      );
    }

    return resolved;
  } catch (error) {
    if (error instanceof MermaidNotInstalledError) {
      throw error;
    }
    if (isModuleNotFoundError(error)) {
      throw new MermaidNotInstalledError(error);
    }
    throw error;
  }
};

export function detectDocumentTheme(): ResolvedMermaidTheme {
  if (typeof document === "undefined") {
    return "light";
  }

  const root = document.documentElement;
  const dataTheme = (
    root.getAttribute("data-theme") ??
    root.getAttribute("data-color-scheme") ??
    ""
  ).toLowerCase();

  if (
    root.classList.contains("dark") ||
    dataTheme === "dark" ||
    dataTheme === "oled"
  ) {
    return "dark";
  }

  if (root.classList.contains("light") || dataTheme === "light") {
    return "light";
  }

  if (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function"
  ) {
    try {
      if (window.matchMedia("(prefers-color-scheme: dark)").matches) {
        return "dark";
      }
    } catch {
      // Ignore matchMedia errors in partial DOM shims.
    }
  }

  return "light";
}

const SAFE_SVG_COLOR_RE =
  /^(?:#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})|(?:rgb|rgba|hsl|hsla)\(\s*[0-9.,%\s/+-]+\s*\)|[a-z]{3,20})$/iu;
const SAFE_SVG_FONT_FAMILY_RE = /^[a-zA-Z0-9,\s"'_-]+$/u;

function pickSafeColor(
  value: string | undefined,
  fallback: string,
): string {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (SAFE_SVG_COLOR_RE.test(trimmed)) {
      return trimmed;
    }
  }
  return fallback;
}

function pickSafeFontFamily(
  value: string | undefined,
  fallback: string,
): string {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.length > 0 && SAFE_SVG_FONT_FAMILY_RE.test(trimmed)) {
      return trimmed;
    }
  }
  return fallback;
}

function hasInlineStyleProp(element: Element, prop: string): boolean {
  const styleAttr = element.getAttribute("style");
  if (!styleAttr) {
    return false;
  }
  const target = prop.toLowerCase();
  for (const part of styleAttr.split(";")) {
    const colon = part.indexOf(":");
    if (colon <= 0) {
      continue;
    }
    if (part.slice(0, colon).trim().toLowerCase() === target) {
      return true;
    }
  }
  return false;
}

function setDefaultPresentationAttr(
  element: Element,
  attr: string,
  value: string,
): void {
  if (!element.hasAttribute(attr) && !hasInlineStyleProp(element, attr)) {
    element.setAttribute(attr, value);
  }
}

/**
 * Apply library-owned, validated SVG presentation attributes derived from
 * Mermaid theme variables onto an already-sanitized Mermaid SVG so diagrams
 * remain readable after embedded `<style>` elements are stripped.
 */
export function applyMermaidThemePresentation(
  sanitizedSvg: string,
  resolvedTheme: ResolvedMermaidTheme,
  themeVariables?: Readonly<Record<string, string>>,
): string {
  if (!sanitizedSvg || typeof DOMParser === "undefined") {
    return sanitizedSvg;
  }

  const defaults = DEFAULT_MERMAID_THEME_VARIABLES[resolvedTheme];
  const vars = themeVariables ?? defaults;

  const lineColor = pickSafeColor(
    vars.lineColor,
    defaults.lineColor ?? "#52525b",
  );
  const mainBkg = pickSafeColor(
    vars.mainBkg ?? vars.primaryColor,
    defaults.mainBkg ?? "#f4f4f5",
  );
  const nodeBorder = pickSafeColor(
    vars.nodeBorder ?? vars.primaryBorderColor,
    defaults.nodeBorder ?? "#a1a1aa",
  );
  const textColor = pickSafeColor(
    vars.primaryTextColor ?? vars.textColor,
    defaults.textColor ?? "#18181b",
  );
  const titleColor = pickSafeColor(
    vars.titleColor ?? vars.textColor,
    defaults.titleColor ?? textColor,
  );
  const clusterBkg = pickSafeColor(
    vars.clusterBkg,
    defaults.clusterBkg ?? "#fafafa",
  );
  const clusterBorder = pickSafeColor(
    vars.clusterBorder,
    defaults.clusterBorder ?? "#e4e4e7",
  );
  const edgeLabelBackground = pickSafeColor(
    vars.edgeLabelBackground,
    defaults.edgeLabelBackground ?? "#ffffff",
  );
  const actorBkg = pickSafeColor(
    vars.actorBkg,
    defaults.actorBkg ?? mainBkg,
  );
  const actorBorder = pickSafeColor(
    vars.actorBorder,
    defaults.actorBorder ?? nodeBorder,
  );
  const actorTextColor = pickSafeColor(
    vars.actorTextColor,
    defaults.actorTextColor ?? textColor,
  );
  const noteBkgColor = pickSafeColor(
    vars.noteBkgColor,
    defaults.noteBkgColor ?? mainBkg,
  );
  const noteBorderColor = pickSafeColor(
    vars.noteBorderColor,
    defaults.noteBorderColor ?? nodeBorder,
  );
  const noteTextColor = pickSafeColor(
    vars.noteTextColor,
    defaults.noteTextColor ?? textColor,
  );
  const fontFamily = pickSafeFontFamily(
    vars.fontFamily,
    defaults.fontFamily ?? "ui-sans-serif, system-ui, -apple-system, sans-serif",
  );

  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(sanitizedSvg, "text/html");
    const svgRoots = Array.from(doc.body.children).filter(
      (child) =>
        child.namespaceURI === "http://www.w3.org/2000/svg" &&
        child.localName.toLowerCase() === "svg",
    );
    if (svgRoots.length === 0) {
      return sanitizedSvg;
    }

    let output = "";
    for (const svgRoot of svgRoots) {
      setDefaultPresentationAttr(svgRoot, "font-family", fontFamily);

      for (const el of Array.from(
        svgRoot.querySelectorAll(
          ".flowchart-link, .edgePaths .path, .edgePath .path, .transition, .relation",
        ),
      )) {
        setDefaultPresentationAttr(el, "fill", "none");
        setDefaultPresentationAttr(el, "stroke", lineColor);
        setDefaultPresentationAttr(el, "stroke-width", "2");
        if (
          el.classList.contains("edge-pattern-dotted") ||
          el.classList.contains("edge-pattern-dashed")
        ) {
          setDefaultPresentationAttr(el, "stroke-dasharray", "3,3");
        }
      }

      for (const el of Array.from(
        svgRoot.querySelectorAll(
          ".node rect, .node circle, .node ellipse, .node polygon, .node path, .basic.label-container",
        ),
      )) {
        setDefaultPresentationAttr(el, "fill", mainBkg);
        setDefaultPresentationAttr(el, "stroke", nodeBorder);
        setDefaultPresentationAttr(el, "stroke-width", "1");
      }

      for (const el of Array.from(svgRoot.querySelectorAll(".cluster rect"))) {
        setDefaultPresentationAttr(el, "fill", clusterBkg);
        setDefaultPresentationAttr(el, "stroke", clusterBorder);
        setDefaultPresentationAttr(el, "stroke-width", "1");
      }

      for (const el of Array.from(svgRoot.querySelectorAll(".edgeLabel rect"))) {
        setDefaultPresentationAttr(el, "fill", edgeLabelBackground);
        setDefaultPresentationAttr(el, "stroke", "none");
      }

      for (const el of Array.from(
        svgRoot.querySelectorAll(
          ".arrowheadPath, marker path, marker polygon, marker circle",
        ),
      )) {
        setDefaultPresentationAttr(el, "fill", lineColor);
        setDefaultPresentationAttr(el, "stroke", lineColor);
      }

      for (const el of Array.from(
        svgRoot.querySelectorAll("rect.actor, polygon.actor, path.actor"),
      )) {
        setDefaultPresentationAttr(el, "fill", actorBkg);
        setDefaultPresentationAttr(el, "stroke", actorBorder);
        setDefaultPresentationAttr(el, "stroke-width", "1");
      }

      for (const el of Array.from(svgRoot.querySelectorAll(".actor-line"))) {
        setDefaultPresentationAttr(el, "stroke", lineColor);
        setDefaultPresentationAttr(el, "stroke-width", "1");
      }

      for (const el of Array.from(svgRoot.querySelectorAll(".messageLine0"))) {
        setDefaultPresentationAttr(el, "fill", "none");
        setDefaultPresentationAttr(el, "stroke", lineColor);
        setDefaultPresentationAttr(el, "stroke-width", "1.5");
      }

      for (const el of Array.from(svgRoot.querySelectorAll(".messageLine1"))) {
        setDefaultPresentationAttr(el, "fill", "none");
        setDefaultPresentationAttr(el, "stroke", lineColor);
        setDefaultPresentationAttr(el, "stroke-width", "1.5");
        setDefaultPresentationAttr(el, "stroke-dasharray", "2,2");
      }

      for (const el of Array.from(
        svgRoot.querySelectorAll("rect.note, polygon.note"),
      )) {
        setDefaultPresentationAttr(el, "fill", noteBkgColor);
        setDefaultPresentationAttr(el, "stroke", noteBorderColor);
        setDefaultPresentationAttr(el, "stroke-width", "1");
      }

      for (const el of Array.from(svgRoot.querySelectorAll(".labelBox"))) {
        setDefaultPresentationAttr(el, "fill", mainBkg);
        setDefaultPresentationAttr(el, "stroke", nodeBorder);
      }

      for (const el of Array.from(svgRoot.querySelectorAll(".loopLine"))) {
        setDefaultPresentationAttr(el, "fill", "none");
        setDefaultPresentationAttr(el, "stroke", lineColor);
        setDefaultPresentationAttr(el, "stroke-width", "2");
        setDefaultPresentationAttr(el, "stroke-dasharray", "2,2");
      }

      for (const el of Array.from(
        svgRoot.querySelectorAll("text.actor, text.actor tspan"),
      )) {
        setDefaultPresentationAttr(el, "fill", actorTextColor);
        setDefaultPresentationAttr(el, "stroke", "none");
      }

      for (const el of Array.from(
        svgRoot.querySelectorAll(".noteText, .noteText tspan"),
      )) {
        setDefaultPresentationAttr(el, "fill", noteTextColor);
        setDefaultPresentationAttr(el, "stroke", "none");
      }

      for (const el of Array.from(
        svgRoot.querySelectorAll(
          ".cluster text, .cluster-label text, .cluster text tspan, .cluster-label text tspan",
        ),
      )) {
        setDefaultPresentationAttr(el, "fill", titleColor);
        setDefaultPresentationAttr(el, "stroke", "none");
      }

      for (const el of Array.from(svgRoot.querySelectorAll("text, tspan"))) {
        setDefaultPresentationAttr(el, "fill", textColor);
        setDefaultPresentationAttr(el, "stroke", "none");
      }

      output += svgRoot.outerHTML;
    }

    return output;
  } catch {
    return sanitizedSvg;
  }
}

const noopSubscribe = () => () => {};
const getLightThemeSnapshot = (): ResolvedMermaidTheme => "light";
const getDarkThemeSnapshot = (): ResolvedMermaidTheme => "dark";

function subscribeDocumentTheme(onStoreChange: () => void): () => void {
  let observer: MutationObserver | undefined;
  if (
    typeof MutationObserver !== "undefined" &&
    typeof document !== "undefined"
  ) {
    observer = new MutationObserver(onStoreChange);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "data-theme", "data-color-scheme"],
    });
  }

  let mediaQuery: MediaQueryList | undefined;
  if (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function"
  ) {
    try {
      mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
      if (typeof mediaQuery.addEventListener === "function") {
        mediaQuery.addEventListener("change", onStoreChange);
      } else if (typeof mediaQuery.addListener === "function") {
        mediaQuery.addListener(onStoreChange);
      }
    } catch {
      mediaQuery = undefined;
    }
  }

  return () => {
    observer?.disconnect();
    if (mediaQuery) {
      if (typeof mediaQuery.removeEventListener === "function") {
        mediaQuery.removeEventListener("change", onStoreChange);
      } else if (typeof mediaQuery.removeListener === "function") {
        mediaQuery.removeListener(onStoreChange);
      }
    }
  };
}

export function useResolvedMermaidTheme(
  theme: MermaidThemeMode,
): ResolvedMermaidTheme {
  const subscribe = theme === "auto" ? subscribeDocumentTheme : noopSubscribe;
  const getSnapshot =
    theme === "auto"
      ? detectDocumentTheme
      : theme === "dark"
        ? getDarkThemeSnapshot
        : getLightThemeSnapshot;
  const getServerSnapshot =
    theme === "auto"
      ? getLightThemeSnapshot
      : theme === "dark"
        ? getDarkThemeSnapshot
        : getLightThemeSnapshot;

  return React.useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
