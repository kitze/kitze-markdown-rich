import { describe, expect, it } from "vitest";

import {
  formatPrettyLinkLabel,
  isBareUrlLink,
  parsePrettyLink,
  shortUrl,
} from "../pretty-links";

describe("formatPrettyLinkLabel", () => {
  it("formats GitHub PRs, issues, commits, files, and repositories", () => {
    expect(
      formatPrettyLinkLabel("https://github.com/kitze/kitze-hotkeys/pull/42"),
    ).toBe("kitze/kitze-hotkeys#42");
    expect(
      formatPrettyLinkLabel("https://github.com/vercel/next.js/issues/1234"),
    ).toBe("vercel/next.js#1234");
    expect(
      formatPrettyLinkLabel(
        "https://github.com/kitze/kitze-hotkeys/commit/abcdef1234567890",
      ),
    ).toBe("kitze/kitze-hotkeys@abcdef1");
    expect(
      formatPrettyLinkLabel("https://github.com/kitze/kitze-hotkeys"),
    ).toBe("github.com/kitze/kitze-hotkeys");
    expect(
      formatPrettyLinkLabel(
        "https://github.com/kitze/kitze-hotkeys/blob/main/src/index.ts",
      ),
    ).toBe("kitze/kitze-hotkeys/src/index.ts");
  });

  it("formats X/Twitter and YouTube URLs cleanly", () => {
    expect(
      formatPrettyLinkLabel("https://x.com/thekitze/status/1900000000000"),
    ).toBe("@thekitze on X");
    expect(
      formatPrettyLinkLabel("https://twitter.com/thekitze/status/1900000000000"),
    ).toBe("@thekitze on X");
    expect(formatPrettyLinkLabel("https://x.com/thekitze")).toBe(
      "x.com/@thekitze",
    );
    expect(formatPrettyLinkLabel("https://x.com/explore")).toBe("x.com/explore");

    expect(
      formatPrettyLinkLabel("https://www.youtube.com/watch?v=dQw4w9WgXcQ"),
    ).toBe("youtu.be/dQw4w9WgXcQ");
    expect(formatPrettyLinkLabel("https://youtu.be/dQw4w9WgXcQ")).toBe(
      "youtu.be/dQw4w9WgXcQ",
    );
    expect(
      formatPrettyLinkLabel("https://www.youtube.com/shorts/abc123XYZ"),
    ).toBe("youtu.be/abc123XYZ");
    expect(formatPrettyLinkLabel("https://www.youtube.com/@kitze")).toBe(
      "youtube.com/@kitze",
    );
  });

  it("strips tracking params, www, trailing slash, and truncates long paths", () => {
    expect(
      formatPrettyLinkLabel(
        "https://www.example.com/docs/intro/?utm_source=twitter&ref=abc&tab=api",
      ),
    ).toBe("example.com/docs/intro?tab=api");

    const truncated = formatPrettyLinkLabel(
      "https://docs.example.com/guides/very/deeply/nested/documentation/article-slug",
      { maxLength: 36 },
    );
    expect(truncated.length).toBeLessThanOrEqual(36);
    expect(truncated.endsWith("…")).toBe(true);
    expect(truncated.startsWith("docs.example.com/")).toBe(true);
  });

  it("supports custom formatters and exposes provider metadata via parsePrettyLink", () => {
    const info = parsePrettyLink("https://github.com/kitze/kitze-hotkeys/pull/7");
    expect(info).toEqual({
      href: "https://github.com/kitze/kitze-hotkeys/pull/7",
      label: "kitze/kitze-hotkeys#7",
      host: "github.com",
      provider: "github",
      isExternal: true,
    });

    const custom = formatPrettyLinkLabel("https://linear.app/team/issue/ENG-42", {
      customFormatters: [
        (url) =>
          url.hostname === "linear.app"
            ? `Linear ${url.pathname.split("/").at(-1)}`
            : null,
      ],
    });
    expect(custom).toBe("Linear ENG-42");
  });

  it("detects bare URL link text via shortUrl and isBareUrlLink", () => {
    expect(shortUrl("https://www.kitze.io/projects/")).toBe("kitze.io/projects");
    expect(
      isBareUrlLink(
        "https://github.com/kitze/kitze-hotkeys",
        "https://github.com/kitze/kitze-hotkeys",
      ),
    ).toBe(true);
    expect(
      isBareUrlLink(
        "https://www.kitze.io/about/",
        "kitze.io/about",
      ),
    ).toBe(true);
    expect(
      isBareUrlLink("https://kitze.io", "Visit Kitze"),
    ).toBe(false);
  });

  it("truncates pretty link labels without splitting Unicode surrogate pairs or combining marks", () => {
    const isWellFormedUtf16 = (s: string): boolean => {
      for (let i = 0; i < s.length; i += 1) {
        const code = s.charCodeAt(i);
        if (code >= 0xd800 && code <= 0xdbff) {
          const next = s.charCodeAt(i + 1);
          if (!(next >= 0xdc00 && next <= 0xdfff)) {
            return false;
          }
          i += 1;
        } else if (code >= 0xdc00 && code <= 0xdfff) {
          return false;
        }
      }
      return true;
    };

    const emojiUrl = "https://example.com/🚀🔥✨🎉";
    for (let maxLength = 1; maxLength <= 24; maxLength += 1) {
      const label = formatPrettyLinkLabel(emojiUrl, { maxLength });
      expect(label.length).toBeLessThanOrEqual(maxLength);
      expect(isWellFormedUtf16(label)).toBe(true);
    }

    const combiningLabel = formatPrettyLinkLabel("https://example.com/cafe", {
      maxLength: 5,
      customFormatters: [() => "cafe\u0301s"],
    });
    expect(combiningLabel.length).toBeLessThanOrEqual(5);
    expect(isWellFormedUtf16(combiningLabel)).toBe(true);
    expect(combiningLabel).toBe("caf…");
  });
});
