import * as React from "react";

import {
  MermaidBudgetExceededError,
  type MermaidRenderQueue,
} from "../core/mermaid";
import { sanitizeMermaidSvg } from "../core/sanitize-url";
import {
  applyMermaidThemePresentation,
  DEFAULT_MERMAID_THEME_VARIABLES,
  defaultLoadMermaid,
  defaultMermaidQueue,
  MermaidNotInstalledError,
  useResolvedMermaidTheme,
  type MermaidInitConfig,
  type MermaidLoader,
  type MermaidThemeMode,
  type SafeMermaidInitConfig,
} from "./mermaid-runtime";
import { cx } from "./utils";

export type MermaidDiagramState =
  | "idle"
  | "loading"
  | "ready"
  | "error"
  | "missing-dependency"
  | "budget-exceeded";

export interface MermaidDiagramClassNames {
  root?: string;
  svg?: string;
  loading?: string;
  error?: string;
  errorHeader?: string;
  source?: string;
  trigger?: string;
}

export interface MermaidDiagramProps
  extends Omit<React.ComponentPropsWithoutRef<"figure">, "children"> {
  /** Raw Mermaid diagram source code. */
  code: string;
  /**
   * Theme mode for Mermaid rendering.
   * `"auto"` tracks `.dark`, `data-theme="dark"`, `data-color-scheme="dark"`,
   * and `prefers-color-scheme: dark` live.
   * @default "auto"
   */
  theme?: MermaidThemeMode;
  /**
   * Custom async Mermaid loader (defaults to lazy `import("mermaid")`).
   * Useful for custom Mermaid builds or deterministic testing.
   */
  loadMermaid?: MermaidLoader;
  /**
   * Optional render queue / budget controller.
   * Defaults to a shared serialized queue (`concurrency: 1`).
   */
  queue?: MermaidRenderQueue;
  /**
   * When `true`, skips loading Mermaid and immediately renders the raw source
   * fallback with a budget-exceeded notice.
   * @default false
   */
  budgetExceeded?: boolean;
  /**
   * Maximum source character length accepted for rendering.
   * @default 50000
   */
  maxSourceLength?: number;
  /**
   * When `true`, waits for explicit user click before loading/rendering Mermaid.
   * @default false
   */
  lazy?: boolean;
  /** Label for the render trigger button when `lazy` is `true`. @default "Render Mermaid diagram" */
  lazyLabel?: React.ReactNode;
  /** Additional Mermaid initialization options merged safely under strict defaults. */
  mermaidConfig?: SafeMermaidInitConfig;
  /** Custom loading indicator rendered while Mermaid is loading or rendering. */
  loadingFallback?: React.ReactNode;
  /** Custom error renderer receiving the Error and raw diagram source. */
  renderError?: (error: Error, code: string) => React.ReactNode;
  /** Accessible label for the diagram figure. @default "Mermaid diagram" */
  ariaLabel?: string;
  /** Fine-grained class name overrides for internal slots. */
  classNames?: MermaidDiagramClassNames;
}

let renderSequence = 0;

function isMermaidBudgetExceededError(
  error: Error,
): error is MermaidBudgetExceededError {
  if (error instanceof MermaidBudgetExceededError) {
    return true;
  }
  const code = (error as Error & { code?: unknown }).code;
  return (
    error.name === "MermaidBudgetExceededError" &&
    (code === "BUDGET_EXCEEDED" || code === "SOURCE_TOO_LARGE")
  );
}

function isMermaidNotInstalledError(
  error: Error,
): error is MermaidNotInstalledError {
  if (error instanceof MermaidNotInstalledError) {
    return true;
  }
  const code = (error as Error & { code?: unknown }).code;
  return (
    error.name === "MermaidNotInstalledError" &&
    code === "MERMAID_NOT_INSTALLED"
  );
}

/**
 * Lazy-loaded, theme-aware, strictly-sandboxed Mermaid diagram renderer.
 *
 * Dynamically imports the optional `"mermaid"` peer dependency ONLY when
 * rendered, queues concurrent renders safely, syncs dark/light themes, enforces
 * `securityLevel: "strict"` plus defense-in-depth SVG sanitization, and falls
 * back to raw source code on syntax errors, budget limits, or missing Mermaid.
 */
export function MermaidDiagram({
  code,
  theme = "auto",
  loadMermaid = defaultLoadMermaid,
  queue = defaultMermaidQueue,
  budgetExceeded = false,
  maxSourceLength = 50_000,
  lazy = false,
  lazyLabel = "Render Mermaid diagram",
  mermaidConfig,
  loadingFallback = "Rendering diagram...",
  renderError,
  ariaLabel = "Mermaid diagram",
  className,
  classNames,
  ...rest
}: MermaidDiagramProps): React.ReactElement {
  const reactId = React.useId();
  const resolvedTheme = useResolvedMermaidTheme(theme);
  const [requestedCode, setRequestedCode] = React.useState<string | null>(null);
  const [svg, setSvg] = React.useState<string | null>(null);
  const [error, setError] = React.useState<Error | null>(null);
  const [state, setState] = React.useState<MermaidDiagramState>(() => {
    if (budgetExceeded) {
      return "budget-exceeded";
    }
    return lazy ? "idle" : "loading";
  });

  const requested = !lazy || requestedCode === code;

  React.useEffect(() => {
    if (!lazy || (requestedCode !== null && requestedCode !== code)) {
      setRequestedCode(null);
    }
  }, [code, lazy, requestedCode]);

  React.useEffect(() => {
    if (budgetExceeded) {
      setSvg(null);
      setError(
        new MermaidBudgetExceededError(
          "BUDGET_EXCEEDED",
          0,
          1,
          "Mermaid diagram render limit reached.",
        ),
      );
      setState("budget-exceeded");
      return;
    }

    if (!requested) {
      setSvg(null);
      setError(null);
      setState("idle");
      return;
    }

    const trimmedSource = code.replace(/\n$/u, "");
    if (trimmedSource.length > maxSourceLength) {
      setSvg(null);
      setError(
        new MermaidBudgetExceededError(
          "SOURCE_TOO_LARGE",
          maxSourceLength,
          trimmedSource.length,
        ),
      );
      setState("budget-exceeded");
      return;
    }

    const controller = new AbortController();
    setState("loading");
    setError(null);
    setSvg(null);

    const safePrefix = reactId.replace(/[^a-zA-Z0-9_-]/gu, "") || "diagram";

    const run = async () => {
      // Defer queue admission by one microtask so React StrictMode's
      // mount -> cleanup -> remount cycle does not consume render budget
      // before Mermaid ever starts.
      await Promise.resolve();
      if (controller.signal.aborted) {
        return;
      }

      renderSequence += 1;
      const renderId = `kitze-md-mermaid-${safePrefix}-${renderSequence}`;

      try {
        const renderedSvg = await queue.enqueue(
          async (signal) => {
            if (signal.aborted) {
              throw Object.assign(new Error("Render aborted"), {
                name: "AbortError",
              });
            }

            const mermaid = await loadMermaid();
            if (signal.aborted) {
              throw Object.assign(new Error("Render aborted"), {
                name: "AbortError",
              });
            }

            const baseThemeVariables =
              DEFAULT_MERMAID_THEME_VARIABLES[resolvedTheme];
            const mergedThemeVariables = {
              ...baseThemeVariables,
              ...(mermaidConfig?.themeVariables ?? {}),
            };
            const mergedConfig: MermaidInitConfig = {
              startOnLoad: false,
              suppressErrorRendering: true,
              maxTextSize: maxSourceLength,
              maxEdges: 500,
              theme: "base",
              ...mermaidConfig,
              securityLevel: "strict",
              htmlLabels: false,
              flowchart: {
                ...(mermaidConfig?.flowchart ?? {}),
                htmlLabels: false,
              },
              themeVariables: mergedThemeVariables,
            };

            mermaid.initialize(mergedConfig);
            const result = await mermaid.render(renderId, trimmedSource);
            if (signal.aborted) {
              throw Object.assign(new Error("Render aborted"), {
                name: "AbortError",
              });
            }

            const sanitized = sanitizeMermaidSvg(result.svg);
            if (!sanitized.trim()) {
              throw new Error("Mermaid produced no renderable SVG.");
            }

            return applyMermaidThemePresentation(
              sanitized,
              resolvedTheme,
              mergedThemeVariables,
            );
          },
          {
            signal: controller.signal,
            sourceLength: trimmedSource.length,
          },
        );

        if (!controller.signal.aborted) {
          setSvg(renderedSvg);
          setError(null);
          setState("ready");
        }
      } catch (err) {
        if (controller.signal.aborted) {
          return;
        }
        const normalizedError =
          err instanceof Error
            ? err
            : new Error(
                typeof err === "string"
                  ? err
                  : "Failed to render Mermaid diagram.",
              );
        setSvg(null);
        setError(normalizedError);

        if (isMermaidBudgetExceededError(normalizedError)) {
          setState("budget-exceeded");
        } else if (isMermaidNotInstalledError(normalizedError)) {
          setState("missing-dependency");
        } else {
          setState("error");
        }
      }
    };

    void run();

    return () => {
      controller.abort();
    };
  }, [
    budgetExceeded,
    code,
    loadMermaid,
    maxSourceLength,
    mermaidConfig,
    queue,
    reactId,
    requested,
    resolvedTheme,
  ]);

  if (!budgetExceeded && (!requested || state === "idle")) {
    return (
      <figure
        aria-label={ariaLabel}
        data-kitze-md-mermaid=""
        data-kitze-md-mermaid-state="idle"
        data-kitze-md-mermaid-theme={resolvedTheme}
        className={cx(classNames?.root, className)}
        {...rest}
      >
        <button
          type="button"
          data-kitze-md-mermaid-trigger=""
          className={classNames?.trigger}
          onClick={() => setRequestedCode(code)}
        >
          {lazyLabel}
        </button>
      </figure>
    );
  }

  if (
    state === "error" ||
    state === "missing-dependency" ||
    state === "budget-exceeded"
  ) {
    const activeError =
      error ?? new Error("Could not render this Mermaid diagram.");
    const heading =
      state === "missing-dependency"
        ? "Mermaid is not installed"
        : state === "budget-exceeded"
          ? "Mermaid diagram limit reached"
          : "Mermaid diagram error";

    return (
      <figure
        aria-label={ariaLabel}
        data-kitze-md-mermaid=""
        data-kitze-md-mermaid-state={state}
        data-kitze-md-mermaid-theme={resolvedTheme}
        className={cx(classNames?.root, classNames?.error, className)}
        {...rest}
      >
        {renderError ? (
          renderError(activeError, code)
        ) : (
          <>
            <figcaption
              data-kitze-md-mermaid-error=""
              className={classNames?.errorHeader}
            >
              {heading}: {activeError.message}
            </figcaption>
            <pre
              data-kitze-md-mermaid-source=""
              className={classNames?.source}
            >
              <code className="language-mermaid">{code}</code>
            </pre>
          </>
        )}
      </figure>
    );
  }

  if (state === "loading" || !svg) {
    return (
      <figure
        aria-label={ariaLabel}
        aria-busy="true"
        data-kitze-md-mermaid=""
        data-kitze-md-mermaid-state="loading"
        data-kitze-md-mermaid-theme={resolvedTheme}
        className={cx(classNames?.root, classNames?.loading, className)}
        {...rest}
      >
        <div data-kitze-md-mermaid-loading="">{loadingFallback}</div>
      </figure>
    );
  }

  return (
    <figure
      aria-label={ariaLabel}
      data-kitze-md-mermaid=""
      data-kitze-md-mermaid-state="ready"
      data-kitze-md-mermaid-theme={resolvedTheme}
      className={cx(classNames?.root, className)}
      {...rest}
    >
      {/*
        `svg` is produced by mermaid.render() under securityLevel: "strict"
        (htmlLabels disabled) and passed through sanitizeMermaidSvg().
      */}
      <div
        data-kitze-md-mermaid-svg=""
        className={classNames?.svg}
        dangerouslySetInnerHTML={{ __html: svg }}
      />
    </figure>
  );
}
