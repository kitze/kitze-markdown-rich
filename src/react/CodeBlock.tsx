import * as React from "react";

import { cx } from "./utils";

export interface CodeBlockClassNames {
  root?: string;
  header?: string;
  language?: string;
  copyButton?: string;
  pre?: string;
  code?: string;
}

export interface CodeBlockProps
  extends Omit<React.ComponentPropsWithoutRef<"div">, "children" | "onCopy"> {
  /** Raw source code text to render and copy. */
  code: string;
  /** Optional language identifier (e.g. `"typescript"`, `"bash"`). */
  language?: string;
  /** Show the language badge when `language` is provided. @default true */
  showLanguage?: boolean;
  /** Render the copy-to-clipboard button. @default true */
  copyable?: boolean;
  /** Button label before copying. @default "Copy" */
  copyLabel?: React.ReactNode;
  /** Button label after copying. @default "Copied" */
  copiedLabel?: React.ReactNode;
  /** Duration in milliseconds before resetting copied feedback. @default 2000 */
  copiedDurationMs?: number;
  /** Callback invoked after code is successfully copied to the clipboard. */
  onCopy?: (code: string, language?: string) => void;
  /**
   * Optional custom code renderer for plugging in syntax highlighters such as
   * Shiki or Prism while preserving the header and copy button.
   */
  renderCode?: (code: string, language?: string) => React.ReactNode;
  /** Fine-grained class name overrides for internal slots. */
  classNames?: CodeBlockClassNames;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (
    typeof navigator !== "undefined" &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === "function"
  ) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy execCommand fallback.
    }
  }

  if (typeof document === "undefined") {
    return false;
  }

  try {
    const textarea = document.createElement("textarea");
    try {
      textarea.value = text;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      textarea.style.pointerEvents = "none";
      document.body.appendChild(textarea);
      textarea.select();
      return (
        typeof document.execCommand === "function" &&
        document.execCommand("copy")
      );
    } finally {
      textarea.remove();
    }
  } catch {
    return false;
  }
}

/**
 * Standalone copyable code block component with optional language badge,
 * clipboard copy feedback, and a `renderCode` hook for custom highlighters.
 */
export function CodeBlock({
  code,
  language,
  showLanguage = true,
  copyable = true,
  copyLabel = "Copy",
  copiedLabel = "Copied",
  copiedDurationMs = 2000,
  onCopy,
  renderCode,
  className,
  classNames,
  ...rest
}: CodeBlockProps): React.ReactElement {
  const [copied, setCopied] = React.useState(false);
  const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyRequestIdRef = React.useRef(0);
  const mountedRef = React.useRef(true);

  const clearPendingTimer = React.useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      copyRequestIdRef.current += 1;
      clearPendingTimer();
    };
  }, [clearPendingTimer]);

  React.useEffect(() => {
    copyRequestIdRef.current += 1;
    clearPendingTimer();
    setCopied(false);
  }, [clearPendingTimer, code]);

  const normalizedLanguage = language?.trim() || undefined;
  const shouldShowHeader =
    (showLanguage && Boolean(normalizedLanguage)) || copyable;

  const handleCopy = React.useCallback(async () => {
    const requestId = copyRequestIdRef.current + 1;
    copyRequestIdRef.current = requestId;

    const ok = await copyTextToClipboard(code);
    if (
      !ok ||
      !mountedRef.current ||
      copyRequestIdRef.current !== requestId
    ) {
      return;
    }

    setCopied(true);
    onCopy?.(code, normalizedLanguage);
    clearPendingTimer();
    if (copiedDurationMs > 0) {
      timerRef.current = setTimeout(() => {
        if (mountedRef.current && copyRequestIdRef.current === requestId) {
          setCopied(false);
          timerRef.current = null;
        }
      }, copiedDurationMs);
    }
  }, [clearPendingTimer, code, copiedDurationMs, normalizedLanguage, onCopy]);

  return (
    <div
      data-kitze-md-code-block=""
      data-language={normalizedLanguage}
      className={cx(classNames?.root, className)}
      {...rest}
    >
      {shouldShowHeader ? (
        <div
          data-kitze-md-code-header=""
          className={classNames?.header}
        >
          {showLanguage && normalizedLanguage ? (
            <span
              data-kitze-md-code-language=""
              className={classNames?.language}
            >
              {normalizedLanguage}
            </span>
          ) : (
            <span aria-hidden="true" />
          )}
          {copyable ? (
            <button
              type="button"
              data-kitze-md-code-copy=""
              data-copied={copied ? "true" : "false"}
              aria-label={copied ? "Copied code" : "Copy code"}
              className={classNames?.copyButton}
              onClick={() => {
                void handleCopy();
              }}
            >
              {copied ? copiedLabel : copyLabel}
            </button>
          ) : null}
        </div>
      ) : null}

      {renderCode ? (
        renderCode(code, normalizedLanguage)
      ) : (
        <pre
          data-kitze-md-code-pre=""
          className={classNames?.pre}
        >
          <code
            data-kitze-md-code=""
            className={cx(
              normalizedLanguage ? `language-${normalizedLanguage}` : undefined,
              classNames?.code,
            )}
          >
            {code}
          </code>
        </pre>
      )}
    </div>
  );
}
