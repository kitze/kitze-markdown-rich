import { describe, expect, it } from "vitest";

import {
  extractHashtags,
  extractMentions,
  splitMentionsAndHashtags,
} from "../mentions-hashtags";

describe("splitMentionsAndHashtags", () => {
  it("splits mentions and hashtags cleanly while preserving surrounding punctuation", () => {
    const tokens = splitMentionsAndHashtags(
      "Hey @kitze and (@jane.doe), shipping #React and #next-js! Ask @alex.",
    );

    expect(tokens).toEqual([
      { type: "text", value: "Hey " },
      { type: "mention", username: "kitze", value: "@kitze" },
      { type: "text", value: " and (" },
      { type: "mention", username: "jane.doe", value: "@jane.doe" },
      { type: "text", value: "), shipping " },
      { type: "hashtag", tag: "React", slug: "react", value: "#React" },
      { type: "text", value: " and " },
      { type: "hashtag", tag: "next-js", slug: "next-js", value: "#next-js" },
      { type: "text", value: "! Ask " },
      { type: "mention", username: "alex", value: "@alex" },
      { type: "text", value: "." },
    ]);
  });

  it("never matches emails, URLs, inline code, fenced code blocks, numeric refs, or HTML entities", () => {
    const text = [
      "Contact kitze@example.com or dev+ops@sub.domain.io.",
      "Visit https://example.com/docs#section and https://x.com/@thekitze.",
      "Inline `@fakeUser #fakeTag` and double ``@alsoFake #nope``.",
      "Issue #42, entity &#x27;, double @@everyone, heading ##notTag.",
      "```ts",
      "const mention = '@insideCode';",
      "const tag = '#insideCode';",
      "```",
      "Real @realUser and #web3.",
    ].join("\n");

    expect(extractMentions(text)).toEqual(["realUser"]);
    expect(extractHashtags(text)).toEqual(["web3"]);
  });

  it("supports toggling mentions or hashtags independently", () => {
    const input = "Hi @kitze #react";

    expect(
      splitMentionsAndHashtags(input, { mentions: true, hashtags: false }),
    ).toEqual([
      { type: "text", value: "Hi " },
      { type: "mention", username: "kitze", value: "@kitze" },
      { type: "text", value: " #react" },
    ]);

    expect(
      splitMentionsAndHashtags(input, { mentions: false, hashtags: true }),
    ).toEqual([
      { type: "text", value: "Hi @kitze " },
      { type: "hashtag", tag: "react", slug: "react", value: "#react" },
    ]);
  });

  it("handles CRLF fences, indented fences (1-3 spaces), and longer closing fences", () => {
    const crlf = [
      "Before @before #beforeTag",
      "```ts",
      "const a = '@insideCrlf #insideCrlf';",
      "```",
      "After @afterCrlf #afterCrlf",
    ].join("\r\n");

    expect(extractMentions(crlf)).toEqual(["before", "afterCrlf"]);
    expect(extractHashtags(crlf)).toEqual(["beforetag", "aftercrlf"]);

    const indentedAndLongClose = [
      "   ```ts",
      "const b = '@insideIndent #insideIndent';",
      "  `````",
      "Real @outsideIndent and #outsideTag",
    ].join("\n");

    expect(extractMentions(indentedAndLongClose)).toEqual(["outsideIndent"]);
    expect(extractHashtags(indentedAndLongClose)).toEqual(["outsidetag"]);

    const tildeCrlf = [
      " ~~`not-fence",
      "  ~~~js",
      "@insideTilde #insideTilde",
      "   ~~~~~",
      "@afterTilde #afterTilde",
    ].join("\r\n");

    expect(extractMentions(tildeCrlf)).toEqual(["afterTilde"]);
    expect(extractHashtags(tildeCrlf)).toEqual(["aftertilde"]);
  });
});
