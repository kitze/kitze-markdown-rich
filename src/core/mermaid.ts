export interface MermaidBlock {
  /** Zero-based index among extracted Mermaid blocks in the document. */
  index: number;
  /** Diagram source code inside the fence. */
  code: string;
  /** Fence delimiter character used (`"`"` or `"~"`). */
  fence: "`" | "~";
  /** Number of delimiter characters in the opening fence (3 or more). */
  fenceLength: number;
  /** Trimmed opening fence info string (e.g. `"mermaid"` or `'mermaid title="Flow"'`). */
  info: string;
  /** Optional metadata text following the `"mermaid"` language identifier. */
  meta: string;
  /** 1-based line number of the opening fence. */
  startLine: number;
  /** 1-based line number of the closing fence (or last line if unclosed). */
  endLine: number;
  /** Character length of `code`. */
  length: number;
}

const OPENING_FENCE_RE = /^[ ]{0,3}(`{3,}|~{3,})([^\r\n]*)$/u;
const CLOSING_FENCE_RE = /^[ ]{0,3}(`{3,}|~{3,})[ \t]*$/u;

/**
 * Pure line-by-line extractor for fenced `mermaid` code blocks in Markdown.
 *
 * Handles both backtick (```) and tilde (~~~) fences of 3+ characters,
 * respects CommonMark nesting rules (a 4-backtick outer fence containing a
 * 3-backtick mermaid snippet is NOT falsely extracted), and extracts optional
 * fence metadata.
 */
export function extractMermaidBlocks(markdown: string): MermaidBlock[] {
  if (!markdown) {
    return [];
  }

  const lines = markdown.replace(/\r\n?/gu, "\n").split("\n");
  const blocks: MermaidBlock[] = [];

  let activeFence: {
    char: "`" | "~";
    length: number;
    isMermaid: boolean;
    info: string;
    meta: string;
    startLine: number;
    codeLines: string[];
  } | null = null;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    const lineNumber = i + 1;

    if (activeFence) {
      const closeMatch = CLOSING_FENCE_RE.exec(line);
      const closeRun = closeMatch?.[1];
      if (
        closeRun &&
        closeRun[0] === activeFence.char &&
        closeRun.length >= activeFence.length
      ) {
        if (activeFence.isMermaid) {
          const code = activeFence.codeLines.join("\n");
          blocks.push({
            index: blocks.length,
            code,
            fence: activeFence.char,
            fenceLength: activeFence.length,
            info: activeFence.info,
            meta: activeFence.meta,
            startLine: activeFence.startLine,
            endLine: lineNumber,
            length: code.length,
          });
        }
        activeFence = null;
      } else if (activeFence.isMermaid) {
        activeFence.codeLines.push(line);
      }
      continue;
    }

    const openMatch = OPENING_FENCE_RE.exec(line);
    if (!openMatch) {
      continue;
    }

    const fenceRun = openMatch[1] ?? "";
    const rawInfo = openMatch[2] ?? "";
    const fenceChar = fenceRun[0] as "`" | "~";

    // CommonMark: backtick fence info strings may not contain backticks.
    if (fenceChar === "`" && rawInfo.includes("`")) {
      continue;
    }

    const trimmedInfo = rawInfo.trim();
    const firstSpace = trimmedInfo.search(/\s/u);
    const lang =
      firstSpace === -1 ? trimmedInfo : trimmedInfo.slice(0, firstSpace);
    const meta =
      firstSpace === -1 ? "" : trimmedInfo.slice(firstSpace).trim();

    activeFence = {
      char: fenceChar,
      length: fenceRun.length,
      isMermaid: lang.toLowerCase() === "mermaid",
      info: trimmedInfo,
      meta,
      startLine: lineNumber,
      codeLines: [],
    };
  }

  // CommonMark treats unclosed fenced blocks as extending to EOF.
  if (activeFence && activeFence.isMermaid) {
    const code = activeFence.codeLines.join("\n");
    blocks.push({
      index: blocks.length,
      code,
      fence: activeFence.char,
      fenceLength: activeFence.length,
      info: activeFence.info,
      meta: activeFence.meta,
      startLine: activeFence.startLine,
      endLine: lines.length,
      length: code.length,
    });
  }

  return blocks;
}

export type MermaidBudgetErrorCode = "BUDGET_EXCEEDED" | "SOURCE_TOO_LARGE";

export class MermaidBudgetExceededError extends Error {
  readonly code: MermaidBudgetErrorCode;
  readonly limit: number;
  readonly actual: number;

  constructor(
    code: MermaidBudgetErrorCode,
    limit: number,
    actual: number,
    message?: string,
  ) {
    super(
      message ??
        (code === "SOURCE_TOO_LARGE"
          ? `Mermaid diagram exceeds the ${limit.toLocaleString()} character limit (${actual.toLocaleString()} characters).`
          : `Mermaid render budget exceeded (limit: ${limit}).`),
    );
    this.name = "MermaidBudgetExceededError";
    this.code = code;
    this.limit = limit;
    this.actual = actual;
  }
}

export interface MermaidRenderQueueOptions {
  /**
   * Maximum concurrent Mermaid render operations.
   * Defaults to `1` because Mermaid mutates global config during `initialize()`.
   * @default 1
   */
  concurrency?: number;
  /**
   * Maximum number of Mermaid renders allowed by this queue before throwing
   * `MermaidBudgetExceededError`.
   * @default Infinity
   */
  maxRenders?: number;
  /**
   * Maximum source character length accepted per diagram.
   * @default 50000
   */
  maxSourceLength?: number;
}

export interface MermaidEnqueueOptions {
  signal?: AbortSignal;
  sourceLength?: number;
}

export interface MermaidRenderQueueStats {
  active: number;
  queued: number;
  completed: number;
  rejected: number;
  totalStarted: number;
  remainingBudget: number;
}

export interface MermaidRenderQueue {
  enqueue<T>(
    task: (signal: AbortSignal) => Promise<T>,
    options?: MermaidEnqueueOptions,
  ): Promise<T>;
  getStats(): MermaidRenderQueueStats;
  resetBudget(): void;
  clearPending(): void;
}

function createAbortError(signal?: AbortSignal): Error {
  if (signal?.reason instanceof Error) {
    return signal.reason;
  }
  const err = new Error(
    typeof signal?.reason === "string" ? signal.reason : "Render aborted",
  );
  err.name = "AbortError";
  return err;
}

interface PendingJob {
  run: () => void;
  cancel: (reason: Error) => void;
}

/**
 * Concurrency limiter and render-budget guard for Mermaid rendering.
 *
 * Serializes `mermaid.initialize()` + `mermaid.render()` calls by default so
 * concurrent diagrams with different themes cannot race on Mermaid's singleton
 * configuration, and optionally caps total renders per page/session.
 */
export function createMermaidRenderQueue(
  options: MermaidRenderQueueOptions = {},
): MermaidRenderQueue {
  if (
    options.concurrency !== undefined &&
    !Number.isFinite(options.concurrency)
  ) {
    throw new RangeError("concurrency must be a finite number");
  }
  if (options.maxRenders !== undefined && Number.isNaN(options.maxRenders)) {
    throw new RangeError("maxRenders must not be NaN");
  }
  if (
    options.maxSourceLength !== undefined &&
    Number.isNaN(options.maxSourceLength)
  ) {
    throw new RangeError("maxSourceLength must not be NaN");
  }

  const concurrency = Math.max(1, Math.floor(options.concurrency ?? 1));
  const maxRenders =
    options.maxRenders === undefined
      ? Number.POSITIVE_INFINITY
      : Math.max(0, Math.floor(options.maxRenders));
  const maxSourceLength =
    options.maxSourceLength === undefined
      ? 50_000
      : Math.max(0, Math.floor(options.maxSourceLength));

  let active = 0;
  let completed = 0;
  let rejected = 0;
  let totalStarted = 0;
  let reserved = 0;
  const queue: PendingJob[] = [];

  const pump = () => {
    while (active < concurrency && queue.length > 0) {
      const next = queue.shift();
      if (next) {
        next.run();
      }
    }
  };

  return {
    enqueue<T>(
      task: (signal: AbortSignal) => Promise<T>,
      enqueueOptions: MermaidEnqueueOptions = {},
    ): Promise<T> {
      const externalSignal = enqueueOptions.signal;

      if (externalSignal?.aborted) {
        return Promise.reject(createAbortError(externalSignal));
      }

      if (
        enqueueOptions.sourceLength !== undefined &&
        Number.isNaN(enqueueOptions.sourceLength)
      ) {
        return Promise.reject(
          new RangeError("sourceLength must not be NaN"),
        );
      }

      if (
        enqueueOptions.sourceLength !== undefined &&
        enqueueOptions.sourceLength > maxSourceLength
      ) {
        return Promise.reject(
          new MermaidBudgetExceededError(
            "SOURCE_TOO_LARGE",
            maxSourceLength,
            enqueueOptions.sourceLength,
          ),
        );
      }

      if (reserved >= maxRenders) {
        return Promise.reject(
          new MermaidBudgetExceededError(
            "BUDGET_EXCEEDED",
            maxRenders,
            reserved + 1,
          ),
        );
      }

      reserved += 1;

      return new Promise<T>((resolve, reject) => {
        let settled = false;
        let dispatched = false;
        let invoked = false;
        let slotReleased = false;
        const jobController = new AbortController();

        const cleanup = () => {
          externalSignal?.removeEventListener("abort", onExternalAbort);
        };

        const releaseSlot = () => {
          if (slotReleased) {
            return;
          }
          slotReleased = true;
          active = Math.max(0, active - 1);
          cleanup();
          pump();
        };

        const onExternalAbort = () => {
          const abortErr = createAbortError(externalSignal);
          jobController.abort(abortErr);
          if (!invoked && !settled) {
            settled = true;
            reserved = Math.max(0, reserved - 1);
            if (!dispatched) {
              const idx = queue.indexOf(job);
              if (idx !== -1) {
                queue.splice(idx, 1);
              }
              cleanup();
            } else {
              releaseSlot();
            }
            reject(abortErr);
          }
        };

        externalSignal?.addEventListener("abort", onExternalAbort, {
          once: true,
        });

        const job: PendingJob = {
          cancel(reason: Error) {
            if (settled) {
              return;
            }
            settled = true;
            reserved = Math.max(0, reserved - 1);
            jobController.abort(reason);
            cleanup();
            reject(reason);
          },
          run() {
            if (settled) {
              return;
            }
            if (externalSignal?.aborted) {
              settled = true;
              reserved = Math.max(0, reserved - 1);
              cleanup();
              reject(createAbortError(externalSignal));
              return;
            }

            dispatched = true;
            active += 1;

            Promise.resolve()
              .then(() => {
                if (settled) {
                  return;
                }
                if (externalSignal?.aborted) {
                  settled = true;
                  reserved = Math.max(0, reserved - 1);
                  const abortErr = createAbortError(externalSignal);
                  jobController.abort(abortErr);
                  releaseSlot();
                  reject(abortErr);
                  return;
                }

                invoked = true;
                totalStarted += 1;
                return task(jobController.signal);
              })
              .then(
                (value) => {
                  if (!settled) {
                    settled = true;
                    completed += 1;
                    releaseSlot();
                    resolve(value as T);
                  } else if (dispatched && !slotReleased) {
                    releaseSlot();
                  }
                },
                (err: unknown) => {
                  if (!settled) {
                    settled = true;
                    rejected += 1;
                    releaseSlot();
                    reject(err);
                  } else if (dispatched && !slotReleased) {
                    releaseSlot();
                  }
                },
              );
          },
        };

        queue.push(job);
        pump();
      });
    },

    getStats(): MermaidRenderQueueStats {
      return {
        active,
        queued: queue.length,
        completed,
        rejected,
        totalStarted,
        remainingBudget: Number.isFinite(maxRenders)
          ? Math.max(0, maxRenders - reserved)
          : Number.POSITIVE_INFINITY,
      };
    },

    resetBudget() {
      reserved = active + queue.length;
      totalStarted = active;
      completed = 0;
      rejected = 0;
    },

    clearPending() {
      const pending = queue.splice(0, queue.length);
      const err = new Error("Mermaid render queue cleared");
      err.name = "AbortError";
      for (const job of pending) {
        job.cancel(err);
      }
    },
  };
}

export interface MermaidAstNode {
  type: string;
  lang?: string | null;
  value?: string;
  data?: {
    hProperties?: Record<string, unknown>;
    [key: string]: unknown;
  };
  children?: MermaidAstNode[];
}

export interface MermaidBudgetOptions {
  /** Maximum number of Mermaid diagrams rendered in one document. @default 4 */
  maxDiagrams?: number;
  /** Maximum characters allowed in a single Mermaid block. @default 10000 */
  maxDiagramChars?: number;
  /** Maximum combined Mermaid characters across a document. @default 20000 */
  maxTotalChars?: number;
  /**
   * When `true`, excess Mermaid blocks have `node.lang` rewritten to `"text"`
   * instead of being marked with `data-mermaid-budget-exceeded`.
   * @default false
   */
  downgradeToText?: boolean;
}

/**
 * Walk a Markdown AST (mdast) and enforce per-document Mermaid diagram budgets.
 *
 * By default, excess or oversized Mermaid nodes receive
 * `data.hProperties["data-mermaid-budget-exceeded"] = "true"` so renderers can
 * show a budget-exceeded fallback without executing Mermaid. Set
 * `downgradeToText: true` to turn excess blocks into plain `text` code blocks.
 */
export function limitMermaidBlocks(
  root: MermaidAstNode,
  options: MermaidBudgetOptions = {},
): void {
  const maxDiagrams = options.maxDiagrams ?? 4;
  const maxDiagramChars = options.maxDiagramChars ?? 10_000;
  const maxTotalChars = options.maxTotalChars ?? 20_000;
  const downgradeToText = options.downgradeToText ?? false;

  let count = 0;
  let characters = 0;
  const stack: MermaidAstNode[] = [root];

  while (stack.length > 0) {
    const node = stack.pop();
    if (!node) {
      continue;
    }

    if (node.type === "code" && node.lang?.toLowerCase() === "mermaid") {
      const size = node.value?.length ?? 0;
      const exceedsCount = count >= maxDiagrams;
      const exceedsSingle = size > maxDiagramChars;
      const exceedsTotal = characters + size > maxTotalChars;

      if (exceedsCount || exceedsSingle || exceedsTotal) {
        if (downgradeToText) {
          node.lang = "text";
        } else {
          node.data = {
            ...node.data,
            hProperties: {
              ...node.data?.hProperties,
              "data-mermaid-budget-exceeded": "true",
              "data-mermaid-budget-reason": exceedsSingle
                ? "source-too-large"
                : "budget-exceeded",
            },
          };
        }
      } else {
        count += 1;
        characters += size;
      }
    }

    if (node.children && node.children.length > 0) {
      for (let i = node.children.length - 1; i >= 0; i -= 1) {
        const child = node.children[i];
        if (child) {
          stack.push(child);
        }
      }
    }
  }
}

/**
 * Create a remark plugin enforcing per-document Mermaid diagram budgets.
 */
export function createMermaidBudgetPlugin(options: MermaidBudgetOptions = {}) {
  return function remarkMermaidBudget() {
    return (tree: MermaidAstNode) => {
      limitMermaidBlocks(tree, options);
    };
  };
}
