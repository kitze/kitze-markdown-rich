import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CodeBlock } from "../CodeBlock";

describe("CodeBlock", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("renders language badge, copies code to clipboard, and resets copied state", async () => {
    vi.useFakeTimers();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    const onCopy = vi.fn();
    render(
      <CodeBlock
        code="const answer = 42;"
        language="typescript"
        copiedDurationMs={1500}
        onCopy={onCopy}
        classNames={{
          root: "custom-root",
          language: "custom-lang",
          copyButton: "custom-copy",
        }}
      />,
    );

    expect(screen.getByText("typescript").className).toContain("custom-lang");
    expect(screen.getByText("const answer = 42;")).toBeTruthy();

    const button = screen.getByRole("button", { name: "Copy code" });
    expect(button.textContent).toBe("Copy");

    await act(async () => {
      fireEvent.click(button);
      await Promise.resolve();
    });

    expect(writeText).toHaveBeenCalledWith("const answer = 42;");
    expect(onCopy).toHaveBeenCalledWith("const answer = 42;", "typescript");
    expect(button.textContent).toBe("Copied");
    expect(button.getAttribute("data-copied")).toBe("true");

    act(() => {
      vi.advanceTimersByTime(1500);
    });

    expect(button.textContent).toBe("Copy");
    expect(button.getAttribute("data-copied")).toBe("false");
  });

  it("supports custom renderCode highlighter hook while keeping copy button", () => {
    const renderCode = vi.fn((code: string, lang?: string) => (
      <div data-testid="highlighted" data-lang={lang}>
        {code.toUpperCase()}
      </div>
    ));

    render(
      <CodeBlock code="echo hi" language="bash" renderCode={renderCode} />,
    );

    expect(renderCode).toHaveBeenCalledWith("echo hi", "bash");
    expect(screen.getByTestId("highlighted").textContent).toBe("ECHO HI");
    expect(screen.getByRole("button", { name: "Copy code" })).toBeTruthy();
  });

  it("can hide header when copyable and showLanguage are disabled", () => {
    const { container } = render(
      <CodeBlock code="plain" language="txt" copyable={false} showLanguage={false} />,
    );

    expect(container.querySelector("[data-kitze-md-code-header]")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
