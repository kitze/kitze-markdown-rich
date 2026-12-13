import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import * as React from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createMermaidRenderQueue } from "../../core/mermaid";
import { MermaidDiagram } from "../MermaidDiagram";
import {
  MermaidNotInstalledError,
  type MermaidApi,
  type MermaidInitConfig,
  type SafeMermaidInitConfig,
} from "../mermaid-runtime";

describe("MermaidDiagram", () => {
  afterEach(() => {
    cleanup();
    document.documentElement.className = "";
    document.documentElement.removeAttribute("data-theme");
    document.documentElement.removeAttribute("data-color-scheme");
    vi.restoreAllMocks();
  });

  it("lazy loads mermaid on render, enforces strict securityLevel, and sanitizes SVG", async () => {
    const initialize = vi.fn();
    const renderFn = vi.fn().mockResolvedValue({
      svg: '<svg data-testid="rendered-svg" onload="alert(1)"><script>evil()</script><g><text>Hello</text></g></svg>',
    });
    const loadMermaid = vi.fn(async (): Promise<MermaidApi> => ({
      initialize,
      render: renderFn,
    }));

    const { container } = render(
      <MermaidDiagram
        code={"graph TD\n  A --> B"}
        theme="dark"
        loadMermaid={loadMermaid}
      />,
    );

    await waitFor(() => {
      const figure = container.querySelector("[data-kitze-md-mermaid]");
      expect(figure?.getAttribute("data-kitze-md-mermaid-state")).toBe("ready");
    });

    expect(loadMermaid).toHaveBeenCalledTimes(1);
    expect(initialize).toHaveBeenCalledTimes(1);
    const config = initialize.mock.calls[0]?.[0] as MermaidInitConfig;
    expect(config.securityLevel).toBe("strict");
    expect(config.startOnLoad).toBe(false);
    expect((config.flowchart as { htmlLabels?: boolean })?.htmlLabels).toBe(
      false,
    );
    expect(config.themeVariables?.background).toBe("#18181b");

    const svgWrapper = container.querySelector("[data-kitze-md-mermaid-svg]");
    expect(svgWrapper?.innerHTML).toContain("Hello");
    expect(svgWrapper?.innerHTML).not.toContain("<script");
    expect(svgWrapper?.innerHTML).not.toContain("onload");
  });

  it("cannot be overridden out of strict securityLevel or htmlLabels=false via mermaidConfig", async () => {
    const initialize = vi.fn();
    const loadMermaid = vi.fn(async (): Promise<MermaidApi> => ({
      initialize,
      render: vi.fn().mockResolvedValue({ svg: "<svg><text>Strict</text></svg>" }),
    }));

    // Compile-time guard: securityLevel and htmlLabels are omitted from SafeMermaidInitConfig.
    const _disallowedSecurity: SafeMermaidInitConfig = {
      // @ts-expect-error securityLevel must not be caller-configurable
      securityLevel: "loose",
    };
    const _disallowedHtmlLabels: SafeMermaidInitConfig = {
      // @ts-expect-error htmlLabels must not be caller-configurable
      htmlLabels: true,
    };
    const _disallowedFlowchartHtmlLabels: SafeMermaidInitConfig = {
      flowchart: {
        // @ts-expect-error flowchart.htmlLabels must not be caller-configurable
        htmlLabels: true,
      },
    };
    void _disallowedSecurity;
    void _disallowedHtmlLabels;
    void _disallowedFlowchartHtmlLabels;

    // Runtime guard: even untyped/cast callers cannot downgrade strict settings.
    const maliciousConfig = {
      securityLevel: "loose",
      htmlLabels: true,
      flowchart: {
        htmlLabels: true,
        curve: "basis",
      },
    } as unknown as SafeMermaidInitConfig;

    const { container } = render(
      <MermaidDiagram
        code={"graph TD\n  A --> B"}
        loadMermaid={loadMermaid}
        mermaidConfig={maliciousConfig}
      />,
    );

    await waitFor(() => {
      const figure = container.querySelector("[data-kitze-md-mermaid]");
      expect(figure?.getAttribute("data-kitze-md-mermaid-state")).toBe("ready");
    });

    const config = initialize.mock.calls[0]?.[0] as MermaidInitConfig;
    expect(config.securityLevel).toBe("strict");
    expect(config.htmlLabels).toBe(false);
    expect(config.flowchart?.htmlLabels).toBe(false);
    expect(config.flowchart?.curve).toBe("basis");
  });

  it("does not load mermaid in lazy mode until user clicks trigger", async () => {
    const loadMermaid = vi.fn(async (): Promise<MermaidApi> => ({
      initialize: vi.fn(),
      render: vi.fn().mockResolvedValue({ svg: "<svg><text>Lazy OK</text></svg>" }),
    }));

    const { container } = render(
      <MermaidDiagram
        code="graph LR\nA-->B"
        lazy
        loadMermaid={loadMermaid}
      />,
    );

    expect(loadMermaid).not.toHaveBeenCalled();
    const button = screen.getByRole("button", { name: "Render Mermaid diagram" });
    await act(async () => {
      fireEvent.click(button);
    });

    await waitFor(() => {
      expect(
        container
          .querySelector("[data-kitze-md-mermaid]")
          ?.getAttribute("data-kitze-md-mermaid-state"),
      ).toBe("ready");
    });

    expect(loadMermaid).toHaveBeenCalledTimes(1);
  });

  it("enforces queue serialization and per-queue render budget with raw source fallback", async () => {
    const queue = createMermaidRenderQueue({ concurrency: 1, maxRenders: 2 });
    let activeRenders = 0;
    let peakActive = 0;

    const loadMermaid = vi.fn(async (): Promise<MermaidApi> => ({
      initialize: vi.fn(),
      render: vi.fn(async (_id, text) => {
        activeRenders += 1;
        peakActive = Math.max(peakActive, activeRenders);
        await new Promise((r) => setTimeout(r, 15));
        activeRenders -= 1;
        return { svg: `<svg><text>${text}</text></svg>` };
      }),
    }));

    const { container } = render(
      <div>
        <MermaidDiagram code="graph TD\nA-->B" queue={queue} loadMermaid={loadMermaid} />
        <MermaidDiagram code="graph TD\nC-->D" queue={queue} loadMermaid={loadMermaid} />
        <MermaidDiagram code="graph TD\nE-->F" queue={queue} loadMermaid={loadMermaid} />
      </div>,
    );

    await waitFor(() => {
      const figures = container.querySelectorAll("[data-kitze-md-mermaid]");
      expect(figures[0]?.getAttribute("data-kitze-md-mermaid-state")).toBe("ready");
      expect(figures[1]?.getAttribute("data-kitze-md-mermaid-state")).toBe("ready");
      expect(figures[2]?.getAttribute("data-kitze-md-mermaid-state")).toBe(
        "budget-exceeded",
      );
    });

    expect(peakActive).toBe(1);
    expect(loadMermaid).toHaveBeenCalledTimes(2);
    const third = container.querySelectorAll("[data-kitze-md-mermaid]")[2];
    expect(third?.textContent).toContain("E-->F");
  });

  it("skips loading mermaid completely when budgetExceeded prop is true or source exceeds maxSourceLength", () => {
    const loadMermaid = vi.fn();
    const { container } = render(
      <div>
        <MermaidDiagram
          code="graph TD\nX-->Y"
          budgetExceeded
          loadMermaid={loadMermaid}
        />
        <MermaidDiagram
          code="graph TD\nVeryLongSourceHere"
          maxSourceLength={10}
          loadMermaid={loadMermaid}
        />
      </div>,
    );

    expect(loadMermaid).not.toHaveBeenCalled();
    const figures = container.querySelectorAll("[data-kitze-md-mermaid]");
    expect(figures[0]?.getAttribute("data-kitze-md-mermaid-state")).toBe(
      "budget-exceeded",
    );
    expect(figures[0]?.textContent).toContain("X-->Y");
    expect(figures[1]?.getAttribute("data-kitze-md-mermaid-state")).toBe(
      "budget-exceeded",
    );
    expect(figures[1]?.textContent).toContain("VeryLongSourceHere");
  });

  it("renders syntax error fallback with raw source code", async () => {
    const loadMermaid = vi.fn(async (): Promise<MermaidApi> => ({
      initialize: vi.fn(),
      render: vi.fn().mockRejectedValue(new Error("Parse error on line 2")),
    }));

    const { container } = render(
      <MermaidDiagram code="graph INVALID" loadMermaid={loadMermaid} />,
    );

    await waitFor(() => {
      expect(
        container
          .querySelector("[data-kitze-md-mermaid]")
          ?.getAttribute("data-kitze-md-mermaid-state"),
      ).toBe("error");
    });

    expect(container.textContent).toContain("Parse error on line 2");
    expect(container.textContent).toContain("graph INVALID");
  });

  it("renders helpful fallback with raw source when mermaid peer package is not installed", async () => {
    const loadMermaid = vi
      .fn()
      .mockRejectedValue(new MermaidNotInstalledError());

    const { container } = render(
      <MermaidDiagram code="graph TD\nA-->B" loadMermaid={loadMermaid} />,
    );

    await waitFor(() => {
      expect(
        container
          .querySelector("[data-kitze-md-mermaid]")
          ?.getAttribute("data-kitze-md-mermaid-state"),
      ).toBe("missing-dependency");
    });

    expect(container.textContent).toContain("pnpm add mermaid");
    expect(container.textContent).toContain("A-->B");
  });

  it("maps module-not-found errors in defaultLoadMermaid to MermaidNotInstalledError", async () => {
    vi.resetModules();
    vi.doMock("mermaid", () => {
      const err = new Error("Cannot find package 'mermaid'") as Error & {
        code?: string;
      };
      err.code = "ERR_MODULE_NOT_FOUND";
      throw err;
    });

    try {
      const { defaultLoadMermaid, MermaidNotInstalledError: MissingErr } =
        await import("../mermaid-runtime");
      await expect(defaultLoadMermaid()).rejects.toBeInstanceOf(MissingErr);
    } finally {
      vi.doUnmock("mermaid");
      vi.resetModules();
    }
  });

  it("syncs theme auto live via documentElement class, data-theme, and prefers-color-scheme", async () => {
    const seenBackgrounds: string[] = [];
    const loadMermaid = vi.fn(async (): Promise<MermaidApi> => ({
      initialize: (cfg) => {
        if (cfg.themeVariables?.background) {
          seenBackgrounds.push(cfg.themeVariables.background);
        }
      },
      render: vi.fn().mockResolvedValue({ svg: "<svg><text>Themed</text></svg>" }),
    }));

    const { container } = render(
      <MermaidDiagram
        code="graph TD\nA-->B"
        theme="auto"
        loadMermaid={loadMermaid}
      />,
    );

    await waitFor(() => {
      const figure = container.querySelector("[data-kitze-md-mermaid]");
      expect(figure?.getAttribute("data-kitze-md-mermaid-state")).toBe("ready");
      expect(figure?.getAttribute("data-kitze-md-mermaid-theme")).toBe("light");
    });

    await act(async () => {
      document.documentElement.classList.add("dark");
    });

    await waitFor(() => {
      const figure = container.querySelector("[data-kitze-md-mermaid]");
      expect(figure?.getAttribute("data-kitze-md-mermaid-theme")).toBe("dark");
      expect(figure?.getAttribute("data-kitze-md-mermaid-state")).toBe("ready");
    });

    await act(async () => {
      document.documentElement.classList.remove("dark");
      document.documentElement.setAttribute("data-theme", "dark");
    });

    expect(
      container
        .querySelector("[data-kitze-md-mermaid]")
        ?.getAttribute("data-kitze-md-mermaid-theme"),
    ).toBe("dark");

    await act(async () => {
      document.documentElement.setAttribute("data-theme", "light");
    });

    await waitFor(() => {
      expect(
        container
          .querySelector("[data-kitze-md-mermaid]")
          ?.getAttribute("data-kitze-md-mermaid-theme"),
      ).toBe("light");
    });

    expect(seenBackgrounds).toContain("#ffffff");
    expect(seenBackgrounds).toContain("#18181b");
  });

  it("reads prefers-color-scheme dark via matchMedia when no document class is set", async () => {
    let listener: (() => void) | undefined;
    let matchesDark = true;
    const matchMediaSpy = vi.fn().mockImplementation(() => ({
      get matches() {
        return matchesDark;
      },
      media: "(prefers-color-scheme: dark)",
      addEventListener: (_event: string, cb: () => void) => {
        listener = cb;
      },
      removeEventListener: vi.fn(),
    }));
    vi.stubGlobal("matchMedia", matchMediaSpy);

    const loadMermaid = vi.fn(async (): Promise<MermaidApi> => ({
      initialize: vi.fn(),
      render: vi.fn().mockResolvedValue({ svg: "<svg><text>Media</text></svg>" }),
    }));

    try {
      const { container } = render(
        <MermaidDiagram
          code="graph TD\nA-->B"
          theme="auto"
          loadMermaid={loadMermaid}
        />,
      );

      await waitFor(() => {
        const figure = container.querySelector("[data-kitze-md-mermaid]");
        expect(figure?.getAttribute("data-kitze-md-mermaid-state")).toBe("ready");
        expect(figure?.getAttribute("data-kitze-md-mermaid-theme")).toBe("dark");
      });

      matchesDark = false;
      await act(async () => {
        listener?.();
      });

      await waitFor(() => {
        const figure = container.querySelector("[data-kitze-md-mermaid]");
        expect(figure?.getAttribute("data-kitze-md-mermaid-theme")).toBe("light");
        expect(figure?.getAttribute("data-kitze-md-mermaid-state")).toBe("ready");
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("does not exhaust render budget under React.StrictMode with maxRenders: 1", async () => {
    const queue = createMermaidRenderQueue({ concurrency: 1, maxRenders: 1 });
    const loadMermaid = vi.fn(async (): Promise<MermaidApi> => ({
      initialize: vi.fn(),
      render: vi.fn().mockResolvedValue({
        svg: "<svg><text>StrictMode OK</text></svg>",
      }),
    }));

    const { container } = render(
      <React.StrictMode>
        <MermaidDiagram
          code="graph TD\nA-->B"
          queue={queue}
          loadMermaid={loadMermaid}
        />
      </React.StrictMode>,
    );

    await waitFor(() => {
      const figure = container.querySelector("[data-kitze-md-mermaid]");
      expect(figure?.getAttribute("data-kitze-md-mermaid-state")).toBe("ready");
    });

    expect(loadMermaid).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain("StrictMode OK");
  });

  it("transitions pending mounted diagrams out of loading when queue.clearPending() is called", async () => {
    const queue = createMermaidRenderQueue({ concurrency: 1 });
    let resolveFirst!: (out: { svg: string }) => void;

    const loadMermaid = vi.fn(async (): Promise<MermaidApi> => ({
      initialize: vi.fn(),
      render: vi.fn((_id, source) => {
        if (source.includes("First")) {
          return new Promise<{ svg: string }>((resolve) => {
            resolveFirst = resolve;
          });
        }
        return Promise.resolve({ svg: "<svg><text>Second</text></svg>" });
      }),
    }));

    const { container } = render(
      <div>
        <MermaidDiagram
          code="graph TD\nFirst-->One"
          queue={queue}
          loadMermaid={loadMermaid}
        />
        <MermaidDiagram
          code="graph TD\nSecond-->Two"
          queue={queue}
          loadMermaid={loadMermaid}
        />
      </div>,
    );

    // Wait until both diagrams have been admitted to the queue (1 active, 1 queued).
    await waitFor(() => {
      const stats = queue.getStats();
      expect(stats.active).toBe(1);
      expect(stats.queued).toBe(1);
    });

    await act(async () => {
      queue.clearPending();
    });

    await waitFor(() => {
      const figures = container.querySelectorAll("[data-kitze-md-mermaid]");
      const second = figures[1];
      expect(second?.getAttribute("data-kitze-md-mermaid-state")).toBe("error");
      expect(second?.getAttribute("aria-busy")).toBeNull();
      expect(second?.textContent).toContain("Second-->Two");
    });

    await act(async () => {
      resolveFirst({ svg: "<svg><text>First Ready</text></svg>" });
    });

    await waitFor(() => {
      const figures = container.querySelectorAll("[data-kitze-md-mermaid]");
      expect(figures[0]?.getAttribute("data-kitze-md-mermaid-state")).toBe(
        "ready",
      );
    });
  });

  it("enters error state instead of infinite loading when Mermaid returns empty or non-SVG output", async () => {
    const loadEmpty = vi.fn(async (): Promise<MermaidApi> => ({
      initialize: vi.fn(),
      render: vi.fn().mockResolvedValue({ svg: "" }),
    }));
    const loadNonSvg = vi.fn(async (): Promise<MermaidApi> => ({
      initialize: vi.fn(),
      render: vi.fn().mockResolvedValue({ svg: "<div>not an svg</div>" }),
    }));

    const { container } = render(
      <div>
        <MermaidDiagram code="graph TD\nEmpty-->Out" loadMermaid={loadEmpty} />
        <MermaidDiagram code="graph TD\nNonSvg-->Out" loadMermaid={loadNonSvg} />
      </div>,
    );

    await waitFor(() => {
      const figures = container.querySelectorAll("[data-kitze-md-mermaid]");
      expect(figures[0]?.getAttribute("data-kitze-md-mermaid-state")).toBe("error");
      expect(figures[0]?.getAttribute("aria-busy")).toBeNull();
      expect(figures[0]?.textContent).toContain("Empty-->Out");

      expect(figures[1]?.getAttribute("data-kitze-md-mermaid-state")).toBe("error");
      expect(figures[1]?.getAttribute("aria-busy")).toBeNull();
      expect(figures[1]?.textContent).toContain("NonSvg-->Out");
    });
  });

  it("resets lazy activation when code changes or lazy switches from false to true", async () => {
    const loadMermaid = vi.fn(async (): Promise<MermaidApi> => ({
      initialize: vi.fn(),
      render: vi.fn(async (_id, src) => ({
        svg: `<svg><text>${src}</text></svg>`,
      })),
    }));

    const { container, rerender } = render(
      <MermaidDiagram
        code="graph TD\nFirst-->Diagram"
        lazy
        loadMermaid={loadMermaid}
      />,
    );

    expect(loadMermaid).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Render Mermaid diagram" }),
      );
    });

    await waitFor(() => {
      expect(
        container
          .querySelector("[data-kitze-md-mermaid]")
          ?.getAttribute("data-kitze-md-mermaid-state"),
      ).toBe("ready");
    });
    expect(loadMermaid).toHaveBeenCalledTimes(1);

    // Replacing `code` while lazy must return to idle and not auto-render.
    rerender(
      <MermaidDiagram
        code="graph TD\nSecond-->Diagram"
        lazy
        loadMermaid={loadMermaid}
      />,
    );

    expect(
      container
        .querySelector("[data-kitze-md-mermaid]")
        ?.getAttribute("data-kitze-md-mermaid-state"),
    ).toBe("idle");
    expect(loadMermaid).toHaveBeenCalledTimes(1);

    // Switching eager -> lazy must also require explicit click.
    rerender(
      <MermaidDiagram
        code="graph TD\nThird-->Diagram"
        lazy={false}
        loadMermaid={loadMermaid}
      />,
    );
    await waitFor(() => {
      expect(
        container
          .querySelector("[data-kitze-md-mermaid]")
          ?.getAttribute("data-kitze-md-mermaid-state"),
      ).toBe("ready");
    });
    expect(loadMermaid).toHaveBeenCalledTimes(2);

    rerender(
      <MermaidDiagram
        code="graph TD\nThird-->Diagram"
        lazy
        loadMermaid={loadMermaid}
      />,
    );
    expect(
      container
        .querySelector("[data-kitze-md-mermaid]")
        ?.getAttribute("data-kitze-md-mermaid-state"),
    ).toBe("idle");
  });

  it("hydrates cleanly without SSR mismatch on dark documents and updates to dark theme", async () => {
    const loadMermaid = vi.fn(async (): Promise<MermaidApi> => ({
      initialize: vi.fn(),
      render: vi.fn().mockResolvedValue({
        svg: "<svg><text>Hydrated</text></svg>",
      }),
    }));

    // Simulate SSR (server snapshot uses "light" for theme="auto").
    const html = renderToString(
      <MermaidDiagram
        code="graph TD\nA-->B"
        theme="auto"
        lazy
        loadMermaid={loadMermaid}
      />,
    );
    expect(html).toContain('data-kitze-md-mermaid-theme="light"');

    // Client document is already in dark mode before hydration.
    document.documentElement.classList.add("dark");
    const host = document.createElement("div");
    host.innerHTML = html;
    document.body.appendChild(host);

    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    let root: ReturnType<typeof hydrateRoot> | undefined;
    try {
      await act(async () => {
        root = hydrateRoot(
          host,
          <MermaidDiagram
            code="graph TD\nA-->B"
            theme="auto"
            lazy
            loadMermaid={loadMermaid}
          />,
        );
      });

      await waitFor(() => {
        const figure = host.querySelector("[data-kitze-md-mermaid]");
        expect(figure?.getAttribute("data-kitze-md-mermaid-theme")).toBe("dark");
      });

      expect(consoleErrorSpy).not.toHaveBeenCalled();
    } finally {
      await act(async () => {
        root?.unmount();
      });
      host.remove();
    }
  });

  it("distinguishes unresolved mermaid from network chunk errors and transitive missing deps", async () => {
    const captureError = async (fn: () => Promise<unknown>): Promise<Error> => {
      try {
        await fn();
      } catch (err) {
        return err as Error;
      }
      throw new Error("Expected promise to reject");
    };

    // 1. Network/chunk-loading failure must NOT be misclassified as missing dependency.
    vi.resetModules();
    vi.doMock("mermaid", () => {
      throw new TypeError(
        "Failed to fetch dynamically imported module: https://cdn.example.com/assets/mermaid-abc123.js",
      );
    });
    try {
      const { defaultLoadMermaid, MermaidNotInstalledError: MissingErr } =
        await import("../mermaid-runtime");
      const err = await captureError(() => defaultLoadMermaid());
      expect(err).not.toBeInstanceOf(MissingErr);
      const underlying = (err.cause instanceof Error ? err.cause : err);
      expect(underlying.message).toMatch(
        /Failed to fetch dynamically imported module/,
      );
    } finally {
      vi.doUnmock("mermaid");
      vi.resetModules();
    }

    // 2. Missing transitive dependency inside mermaid must NOT be misclassified as mermaid not installed.
    vi.resetModules();
    vi.doMock("mermaid", () => {
      const err = new Error(
        "Cannot find package 'd3' imported from '/app/node_modules/mermaid/dist/mermaid.mjs'",
      ) as Error & { code?: string };
      err.code = "ERR_MODULE_NOT_FOUND";
      throw err;
    });
    try {
      const { defaultLoadMermaid, MermaidNotInstalledError: MissingErr } =
        await import("../mermaid-runtime");
      const err = await captureError(() => defaultLoadMermaid());
      expect(err).not.toBeInstanceOf(MissingErr);
      const underlying = (err.cause instanceof Error ? err.cause : err);
      expect(underlying.message).toMatch(/Cannot find package 'd3'/);
    } finally {
      vi.doUnmock("mermaid");
      vi.resetModules();
    }

    // 3. Unresolved browser module specifier for "mermaid" IS classified as MermaidNotInstalledError.
    vi.resetModules();
    vi.doMock("mermaid", () => {
      throw new TypeError('Failed to resolve module specifier "mermaid"');
    });
    try {
      const { defaultLoadMermaid, MermaidNotInstalledError: MissingErr } =
        await import("../mermaid-runtime");
      await expect(defaultLoadMermaid()).rejects.toBeInstanceOf(MissingErr);
    } finally {
      vi.doUnmock("mermaid");
      vi.resetModules();
    }
  });

  it("applies validated theme presentation attributes to Mermaid flowcharts and sequence diagrams after stripping <style>", async () => {
    const flowchartSvg = [
      '<svg viewBox="0 0 200 100">',
      "<style>.flowchart-link{stroke:red;fill:none;} .node rect{fill:yellow;}</style>",
      '<g class="edgePaths"><path class="flowchart-link edge-pattern-solid" d="M10,10 L100,10" /></g>',
      '<g class="node"><rect class="basic label-container" width="80" height="40" /><text>Node A</text></g>',
      "</svg>",
    ].join("");

    const sequenceSvg = [
      '<svg viewBox="0 0 200 100">',
      "<style>.actor{fill:blue;} .messageLine0{stroke:green;}</style>",
      '<rect class="actor" width="60" height="30" />',
      '<text class="actor"><tspan>Alice</tspan></text>',
      '<line class="messageLine0" x1="10" y1="50" x2="150" y2="50" />',
      "</svg>",
    ].join("");

    const loadFlow = vi.fn(async (): Promise<MermaidApi> => ({
      initialize: vi.fn(),
      render: vi.fn().mockResolvedValue({ svg: flowchartSvg }),
    }));
    const loadSeq = vi.fn(async (): Promise<MermaidApi> => ({
      initialize: vi.fn(),
      render: vi.fn().mockResolvedValue({ svg: sequenceSvg }),
    }));

    const { container } = render(
      <div>
        <MermaidDiagram code="graph TD\nA-->B" theme="dark" loadMermaid={loadFlow} />
        <MermaidDiagram code="sequenceDiagram\nAlice->>Bob: Hi" theme="light" loadMermaid={loadSeq} />
      </div>,
    );

    await waitFor(() => {
      const figures = container.querySelectorAll("[data-kitze-md-mermaid]");
      expect(figures[0]?.getAttribute("data-kitze-md-mermaid-state")).toBe("ready");
      expect(figures[1]?.getAttribute("data-kitze-md-mermaid-state")).toBe("ready");
    });

    const flowFigure = container.querySelectorAll("[data-kitze-md-mermaid]")[0]!;
    expect(flowFigure.querySelector("style")).toBeNull();
    const edgePath = flowFigure.querySelector("path.flowchart-link");
    expect(edgePath?.getAttribute("fill")).toBe("none");
    expect(edgePath?.getAttribute("stroke")).toBe("#a1a1aa");
    const nodeRect = flowFigure.querySelector(".node rect");
    expect(nodeRect?.getAttribute("fill")).toBe("#27272a");
    expect(nodeRect?.getAttribute("stroke")).toBe("#71717a");
    const flowText = flowFigure.querySelector("text");
    expect(flowText?.getAttribute("fill")).toBe("#f4f4f5");

    const seqFigure = container.querySelectorAll("[data-kitze-md-mermaid]")[1]!;
    expect(seqFigure.querySelector("style")).toBeNull();
    const actorRect = seqFigure.querySelector("rect.actor");
    expect(actorRect?.getAttribute("fill")).toBe("#f4f4f5");
    expect(actorRect?.getAttribute("stroke")).toBe("#a1a1aa");
    const msgLine = seqFigure.querySelector("line.messageLine0");
    expect(msgLine?.getAttribute("stroke")).toBe("#52525b");
    const actorTspan = seqFigure.querySelector("text.actor tspan");
    expect(actorTspan?.getAttribute("fill")).toBe("#18181b");
  });

  it("recognizes structural MermaidBudgetExceededError across bundle boundaries", async () => {
    const crossRealmBudgetErr = Object.assign(
      new Error("Mermaid render budget exceeded (limit: 0)."),
      {
        name: "MermaidBudgetExceededError",
        code: "BUDGET_EXCEEDED",
        limit: 0,
        actual: 1,
      },
    );

    const queue = {
      enqueue: vi.fn().mockRejectedValue(crossRealmBudgetErr),
      getStats: vi.fn(),
      resetBudget: vi.fn(),
      clearPending: vi.fn(),
    };

    const { container } = render(
      <MermaidDiagram code="graph TD\nA-->B" queue={queue} />,
    );

    await waitFor(() => {
      const figure = container.querySelector("[data-kitze-md-mermaid]");
      expect(figure?.getAttribute("data-kitze-md-mermaid-state")).toBe(
        "budget-exceeded",
      );
    });
  });
});
