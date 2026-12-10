import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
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
});
