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

function isModuleNotFoundError(err: unknown, depth = 0): boolean {
  if (!(err instanceof Error) || depth > 4) {
    return false;
  }
  const code = (err as Error & { code?: string }).code;
  if (
    code === "ERR_MODULE_NOT_FOUND" ||
    code === "MODULE_NOT_FOUND" ||
    code === "ERR_LOAD_URL"
  ) {
    return true;
  }
  const msg = err.message.toLowerCase();
  if (
    msg.includes("cannot find module") ||
    msg.includes("cannot find package") ||
    msg.includes("failed to fetch dynamically imported module") ||
    msg.includes("failed to resolve module specifier") ||
    msg.includes("failed to load url") ||
    msg.includes("unable to resolve")
  ) {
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

export function useResolvedMermaidTheme(
  theme: MermaidThemeMode,
): ResolvedMermaidTheme {
  const [detected, setDetected] = React.useState<ResolvedMermaidTheme>(() =>
    theme === "auto" ? detectDocumentTheme() : theme,
  );
  const currentRef = React.useRef<ResolvedMermaidTheme>(detected);
  currentRef.current = theme === "auto" ? detected : theme;

  React.useEffect(() => {
    if (theme !== "auto") {
      if (currentRef.current !== theme) {
        currentRef.current = theme;
        setDetected(theme);
      }
      return;
    }

    const sync = () => {
      const next = detectDocumentTheme();
      if (next !== currentRef.current) {
        currentRef.current = next;
        setDetected(next);
      }
    };

    sync();

    let observer: MutationObserver | undefined;
    if (
      typeof MutationObserver !== "undefined" &&
      typeof document !== "undefined"
    ) {
      observer = new MutationObserver(sync);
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
          mediaQuery.addEventListener("change", sync);
        } else if (typeof mediaQuery.addListener === "function") {
          mediaQuery.addListener(sync);
        }
      } catch {
        mediaQuery = undefined;
      }
    }

    return () => {
      observer?.disconnect();
      if (mediaQuery) {
        if (typeof mediaQuery.removeEventListener === "function") {
          mediaQuery.removeEventListener("change", sync);
        } else if (typeof mediaQuery.removeListener === "function") {
          mediaQuery.removeListener(sync);
        }
      }
    };
  }, [theme]);

  return theme === "auto" ? detected : theme;
}
