import { describe, expect, it } from "vitest";

import { sanitizeAndNormalize, sanitizeMarkdown, sanitizeReplyBody } from "./enrichSanitize";
import { resolveInlineQueryPrefixes } from "./inlineQueryPrefixes";
import { makeCodeBlockQueriesInert } from "./sanitizeCodeBlocks";
import { makeInlineQueriesInert } from "./sanitizeInlineCode";

const DV = { inlineQueryPrefixes: ["dv:"] };

describe("resolveInlineQueryPrefixes", () => {
  it("always keeps the defaults and adds valid custom ones", () => {
    expect(resolveInlineQueryPrefixes()).toEqual(["=", "$="]);
    expect(resolveInlineQueryPrefixes({ inlineQueryPrefixes: ["dv:", "="] })).toEqual(["=", "$=", "dv:"]);
  });

  it("drops invalid prefixes", () => {
    const bad = ["", " ", "123456789", "a`b", "a b", "\t", "i", "inert:"];
    expect(resolveInlineQueryPrefixes({ inlineQueryPrefixes: bad })).toEqual(["=", "$="]);
  });

  it("accepts an 8-character prefix", () => {
    expect(resolveInlineQueryPrefixes({ inlineQueryPrefixes: ["12345678"] })).toContain("12345678");
  });
});

describe("custom prefixes: inline spans", () => {
  it("makes a custom-prefix span inert and keeps defaults", () => {
    expect(sanitizeMarkdown("a `dv: this.file.name` b", DV)).toBe("a `inert: dv: this.file.name` b");
    expect(sanitizeMarkdown("a `= x` b", DV)).toBe("a `inert: = x` b");
  });

  it("leaves a custom prefix alone when not configured", () => {
    expect(sanitizeMarkdown("a `dv: x` b")).toBe("a `dv: x` b");
    expect(makeInlineQueriesInert("`dv: x`")).toBe("`dv: x`");
  });

  it("ignores invalid prefixes", () => {
    const o = { inlineQueryPrefixes: ["", " ", "abcdefghi", "a`"] };
    const text = "`abcdefghi x` `a`x` `y`";
    expect(sanitizeMarkdown(text, o)).toBe(sanitizeMarkdown(text));
  });

  it("applies in frontmatter values and reply bodies", () => {
    expect(sanitizeMarkdown("---\ntitle: `dv: x`\n---\nbody", DV)).toContain("`inert: dv: x`");
    expect(sanitizeReplyBody("see `dv: x`", DV)).toBe("see `inert: dv: x`");
  });
});

describe("custom prefixes: code blocks", () => {
  it("makes a fenced block starting with a custom prefix inert", () => {
    const md = "```\ndv: this.file.name\n```";
    expect(sanitizeMarkdown(md, DV)).toBe("```\ninert: dv: this.file.name\n```");
    expect(sanitizeMarkdown("```\n= x\n```", DV)).toBe("```\ninert: = x\n```");
    expect(sanitizeMarkdown(md)).toBe(md);
    expect(makeCodeBlockQueriesInert(["```", "dv: x", "```"])).toEqual(["```", "dv: x", "```"]);
  });
});

describe("custom prefixes: idempotence", () => {
  const samples = [
    "`dv: x` and `= y` and `$= z`",
    "```\ndv: x\n```\n\n> ```\n> dv:q\n> ```",
    "---\ntitle: `dv:x`\n---\n`dv:` `inert:x` `i`",
    "    dv: indented\n\n`  dv: sp`",
  ];
  const opts = [DV, { inlineQueryPrefixes: ["inert:", "i", "dv:", "x"] }, { inlineQueryPrefixes: ["ine"] }];
  for (const o of opts) {
    for (const s of samples) {
      it(`sanitize is a fixed point: ${JSON.stringify(o.inlineQueryPrefixes)} ${JSON.stringify(s).slice(0, 30)}`, () => {
        const once = sanitizeMarkdown(s, o);
        expect(sanitizeMarkdown(once, o)).toBe(once);
        const reply = sanitizeReplyBody(s, o);
        expect(sanitizeReplyBody(reply, o)).toBe(reply);
      });
    }
  }

  it("sanitizeAndNormalize threads options", () => {
    const note = "---\ntype: idea\ntitle: T\n---\n`dv: x`\n";
    const out = sanitizeAndNormalize(note, "idea", DV);
    if (out !== null) expect(out).toContain("inert: dv: x");
  });
});
