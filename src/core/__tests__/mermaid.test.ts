import { describe, expect, it } from "vitest";

import {
  createMermaidRenderQueue,
  extractMermaidBlocks,
  limitMermaidBlocks,
  MermaidBudgetExceededError,
  type MermaidAstNode,
} from "../mermaid";

describe("extractMermaidBlocks", () => {
  it("extracts backtick and tilde mermaid blocks with metadata and line ranges", () => {
    const markdown = [
      "# Architecture",
      "",
      '```mermaid title="Request Flow"',
      "graph TD",
      "  A[Client] --> B[API]",
      "```",
      "",
      "```ts",
      "const x = 1;",
      "```",
      "",
      "~~~MERMAID theme=dark",
      "sequenceDiagram",
      "  Alice->>Bob: Hi",
      "~~~",
    ].join("\n");

    const blocks = extractMermaidBlocks(markdown);
    expect(blocks).toHaveLength(2);

    expect(blocks[0]).toEqual({
      index: 0,
      code: "graph TD\n  A[Client] --> B[API]",
      fence: "`",
      fenceLength: 3,
      info: 'mermaid title="Request Flow"',
      meta: 'title="Request Flow"',
      startLine: 3,
      endLine: 6,
      length: "graph TD\n  A[Client] --> B[API]".length,
    });

    expect(blocks[1]).toEqual({
      index: 1,
      code: "sequenceDiagram\n  Alice->>Bob: Hi",
      fence: "~",
      fenceLength: 3,
      info: "MERMAID theme=dark",
      meta: "theme=dark",
      startLine: 12,
      endLine: 15,
      length: "sequenceDiagram\n  Alice->>Bob: Hi".length,
    });
  });

  it("ignores mermaid fences nested inside outer non-mermaid fences", () => {
    const markdown = [
      "````markdown",
      "```mermaid",
      "graph LR",
      "  A --> B",
      "```",
      "````",
      "",
      "```mermaid",
      "graph TD",
      "  Real --> Diagram",
      "```",
    ].join("\n");

    const blocks = extractMermaidBlocks(markdown);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.code).toBe("graph TD\n  Real --> Diagram");
  });

  it("handles CRLF and unclosed fences at EOF", () => {
    const markdown = "```mermaid\r\ngraph LR\r\n  A --> B";
    const blocks = extractMermaidBlocks(markdown);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.code).toBe("graph LR\n  A --> B");
  });
});

describe("createMermaidRenderQueue", () => {
  it("serializes renders with concurrency 1 and tracks stats", async () => {
    const queue = createMermaidRenderQueue({ concurrency: 1 });
    let activeNow = 0;
    let maxObserved = 0;
    const order: string[] = [];

    const makeTask = (label: string, delayMs: number) =>
      queue.enqueue(async () => {
        activeNow += 1;
        maxObserved = Math.max(maxObserved, activeNow);
        order.push(`start:${label}`);
        await new Promise((r) => setTimeout(r, delayMs));
        order.push(`end:${label}`);
        activeNow -= 1;
        return label;
      });

    const results = await Promise.all([
      makeTask("a", 25),
      makeTask("b", 10),
      makeTask("c", 5),
    ]);

    expect(results).toEqual(["a", "b", "c"]);
    expect(maxObserved).toBe(1);
    expect(order).toEqual([
      "start:a",
      "end:a",
      "start:b",
      "end:b",
      "start:c",
      "end:c",
    ]);
    expect(queue.getStats().completed).toBe(3);
    expect(queue.getStats().active).toBe(0);
  });

  it("enforces maxRenders budget and maxSourceLength", async () => {
    const queue = createMermaidRenderQueue({
      concurrency: 1,
      maxRenders: 2,
      maxSourceLength: 20,
    });

    await expect(
      queue.enqueue(async () => "ok", { sourceLength: 21 }),
    ).rejects.toMatchObject({
      name: "MermaidBudgetExceededError",
      code: "SOURCE_TOO_LARGE",
    });

    const first = queue.enqueue(async () => "one");
    const second = queue.enqueue(async () => "two");
    const third = queue.enqueue(async () => "three");

    await expect(first).resolves.toBe("one");
    await expect(second).resolves.toBe("two");
    await expect(third).rejects.toBeInstanceOf(MermaidBudgetExceededError);
    await expect(third).rejects.toMatchObject({ code: "BUDGET_EXCEEDED" });

    queue.resetBudget();
    await expect(queue.enqueue(async () => "after-reset")).resolves.toBe(
      "after-reset",
    );
  });

  it("cancels queued tasks via AbortSignal without consuming budget and continues after failures", async () => {
    const queue = createMermaidRenderQueue({ concurrency: 1, maxRenders: 2 });
    const controller = new AbortController();

    let releaseFirst!: () => void;
    const first = queue.enqueue(
      () =>
        new Promise<string>((_resolve, reject) => {
          releaseFirst = () => reject(new Error("boom"));
        }),
    );

    const abortedTask = queue.enqueue(async () => "never", {
      signal: controller.signal,
    });

    controller.abort();
    await expect(abortedTask).rejects.toMatchObject({ name: "AbortError" });

    // Budget slot from aborted queued job was released, so a new job fits.
    const third = queue.enqueue(async () => "survived");
    releaseFirst();

    await expect(first).rejects.toThrow("boom");
    await expect(third).resolves.toBe("survived");
  });

  it("releases execution slots before settling public promises so resetBudget works immediately", async () => {
    const queue = createMermaidRenderQueue({ concurrency: 1, maxRenders: 1 });

    await expect(queue.enqueue(async () => "first")).resolves.toBe("first");
    expect(queue.getStats().active).toBe(0);

    queue.resetBudget();
    await expect(queue.enqueue(async () => "second")).resolves.toBe("second");
    expect(queue.getStats().active).toBe(0);

    queue.resetBudget();
    await expect(
      queue.enqueue(async () => {
        throw new Error("fail");
      }),
    ).rejects.toThrow("fail");
    expect(queue.getStats().active).toBe(0);

    queue.resetBudget();
    await expect(queue.enqueue(async () => "third")).resolves.toBe("third");
  });

  it("releases budget when an immediately dispatched job is aborted before its task runs", async () => {
    const queue = createMermaidRenderQueue({ concurrency: 1, maxRenders: 1 });
    const controller = new AbortController();
    let invoked = 0;

    const abortedPromise = queue.enqueue(
      async () => {
        invoked += 1;
        return "should-not-run";
      },
      { signal: controller.signal },
    );

    // Abort synchronously right after enqueue (simulating StrictMode cleanup).
    controller.abort();

    await expect(abortedPromise).rejects.toMatchObject({ name: "AbortError" });
    expect(invoked).toBe(0);
    expect(queue.getStats().active).toBe(0);
    expect(queue.getStats().remainingBudget).toBe(1);

    await expect(queue.enqueue(async () => "ran")).resolves.toBe("ran");
  });

  it("rejects invalid numeric queue configuration immediately", async () => {
    expect(() =>
      createMermaidRenderQueue({ concurrency: Number.NaN }),
    ).toThrow(RangeError);
    expect(() =>
      createMermaidRenderQueue({ concurrency: Number.POSITIVE_INFINITY }),
    ).toThrow(RangeError);
    expect(() =>
      createMermaidRenderQueue({ concurrency: Number.NEGATIVE_INFINITY }),
    ).toThrow(RangeError);
    expect(() =>
      createMermaidRenderQueue({ maxRenders: Number.NaN }),
    ).toThrow(RangeError);
    expect(() =>
      createMermaidRenderQueue({ maxSourceLength: Number.NaN }),
    ).toThrow(RangeError);

    // Explicit Infinity budgets remain supported.
    const unlimited = createMermaidRenderQueue({
      maxRenders: Number.POSITIVE_INFINITY,
      maxSourceLength: Number.POSITIVE_INFINITY,
    });
    await expect(unlimited.enqueue(async () => "ok")).resolves.toBe("ok");
    await expect(
      unlimited.enqueue(async () => "bad", { sourceLength: Number.NaN }),
    ).rejects.toThrow(RangeError);
  });
});

describe("limitMermaidBlocks", () => {
  it("marks excess and oversized mermaid nodes with budget attributes", () => {
    const tree: MermaidAstNode = {
      type: "root",
      children: [
        { type: "code", lang: "mermaid", value: "graph TD\nA-->B" },
        { type: "code", lang: "mermaid", value: "graph TD\nC-->D" },
        { type: "code", lang: "mermaid", value: "graph TD\nE-->F" },
      ],
    };

    limitMermaidBlocks(tree, { maxDiagrams: 2 });
    expect(tree.children?.[0]?.data?.hProperties).toBeUndefined();
    expect(tree.children?.[1]?.data?.hProperties).toBeUndefined();
    expect(
      tree.children?.[2]?.data?.hProperties?.["data-mermaid-budget-exceeded"],
    ).toBe("true");
  });

  it("can downgrade excess blocks to text when downgradeToText is true", () => {
    const tree: MermaidAstNode = {
      type: "root",
      children: [
        { type: "code", lang: "mermaid", value: "A-->B" },
        { type: "code", lang: "mermaid", value: "C-->D" },
      ],
    };

    limitMermaidBlocks(tree, { maxDiagrams: 1, downgradeToText: true });
    expect(tree.children?.[0]?.lang).toBe("mermaid");
    expect(tree.children?.[1]?.lang).toBe("text");
  });
});
