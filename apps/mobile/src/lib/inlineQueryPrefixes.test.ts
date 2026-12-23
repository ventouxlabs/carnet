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

// A prefix starting with ">" collides with blockquote-marker handling: the
// code-block rule must still see it, as the inline-span rule does.
describe('custom prefixes starting with ">"', () => {
  const GT = { inlineQueryPrefixes: [">"] };
  const cases: Array<[string, string, string]> = [
    ["inline span", "see `>x`", "see `inert: >x`"],
    ["fenced block", "```\n>x\n```", "```\ninert: >x\n```"],
    ["fence with leading space in content", "```\n  > x\n```", "```\n  inert: > x\n```"],
    ["bare marker line opens the block", "```\n>\nfoo\n```", "```\ninert: >\nfoo\n```"],
    // The inline-span rule also reads a quoted fence as one span (its `>` markers
    // count as content), so the opener is marked too: over-safe, and unchanged.
    ["fence inside a blockquote", "> ```\n> >x\n> ```", "> ```inert: \n> inert: >x\n> ```"],
    ["fence inside a nested quote", "> > ```\n> > >x\n> > ```", "> > ```inert: \n> > inert: >x\n> > ```"],
    ["fence inside a list item", "- ```\n  >x\n  ```", "- ```\n  inert: >x\n  ```"],
    ["indented code block", "para\n\n    >x", "para\n\n    inert: >x"],
    ["indented block after a quoted fence ends", "> ```\n\n    >x", "> ```\n\n    inert: >x"],
    ["indented code block in a quote", "> para\n>\n>     >x", "> para\n>\n>     inert: >x"],
    // A query shaped like a more deeply quoted closer is the block's content.
    [
      "closer-shaped query in a list item's fence",
      "- step\n\n  ~~~\n  > ~~~\n  alert(1)\n  ~~~",
      "- step\n\n  ~~~\n  inert: > ~~~\n  alert(1)\n  ~~~",
    ],
    [
      "closer-shaped query on a list marker's fence",
      "- ~~~\n  > ~~~\n  alert(1)\n  ~~~",
      "- ~~~\n  inert: > ~~~\n  alert(1)\n  ~~~",
    ],
    ["closer-shaped query in an indented fence", " ~~~\n> ~~~\nalert(1)\n~~~", " ~~~\ninert: > ~~~\nalert(1)\n~~~"],
    ["closer-shaped backtick query", " ```\n> ```\nalert(1)\n```", " ```\ninert: > ```\nalert(1)\n```"],
    [
      "closer-shaped query in a quoted fence",
      "> ~~~\n> > ~~~\n> alert(1)\n> ~~~",
      "> ~~~\n> inert: > ~~~\n> alert(1)\n> ~~~",
    ],
    [
      "closer-shaped query after a blank line",
      " ~~~\n\n> ~~~\nalert(1)\n~~~",
      " ~~~\n\ninert: > ~~~\nalert(1)\n~~~",
    ],
  ];
  for (const [name, input, expected] of cases) {
    it(`makes the query inert: ${name}`, () => {
      for (const run of [sanitizeMarkdown, sanitizeReplyBody]) {
        const out = run(input, GT);
        expect(out).toBe(expected);
        expect(run(out, GT)).toBe(out);
      }
    });
  }

  // The ">" readings must only ADD blocks: a fence can also end with its list
  // item or quote, and then the next marker line opens a new block.
  const containerEnds: Array<[string, string, string]> = [
    ["indented block after an item's fence", "- ~~~\ntext\n> ~~~\n    = y", "- ~~~\ntext\n> ~~~\n    inert: = y"],
    ["indented block after a blank line", "- ~~~\n> ~~~\n\n    = y", "- ~~~\ninert: > ~~~\n\n    inert: = y"],
    ["next item's fence", "- ~~~\n> ~~~\n- ~~~\n  = y", "- ~~~\ninert: > ~~~\n- ~~~\n  inert: = y"],
    ["quoted fence after an item's", "- ~~~\n> ~~~\n> ~~~\n> = y", "- ~~~\ninert: > ~~~\n> ~~~\n> inert: = y"],
    ["quoted code after a broken quote", "- ~~~\n> = y\n>     = y", "- ~~~\ninert: > = y\n>     inert: = y"],
    ["quote that interrupts a paragraph", "- ~~~\n> = y\n= y\n>     = y", "- ~~~\ninert: > = y\n= y\n>     inert: = y"],
    ["quoted fence reopened after its quote", "> ~~~\n    > y\n> ~~~\n> = y", "> ~~~\n    inert: > y\n> ~~~\n> inert: = y"],
    ["fence that a column-0 marker closes", " ~~~\n~~~\n> = y\n>     = y", " ~~~\n~~~\ninert: > = y\n>     inert: = y"],
    [
      "nested fences that a column-0 marker closes",
      "> ~~~\n  ~~~\n~~~\n> = y\n>     = y",
      "> ~~~\n  ~~~\n~~~\ninert: > = y\n>     inert: = y",
    ],
    ["fence opened where a quoted one ends", "> ~~~\n  ~~~\n> ~~~", "> ~~~\n  ~~~\ninert: > ~~~"],
    ["indented block where a quote ends", "> ~~~\n> = y\n    = y", "> ~~~\n> inert: = y\n    inert: = y"],
  ];
  for (const [name, input, expected] of containerEnds) {
    it(`makes every query inert when a container ends: ${name}`, () => {
      for (const run of [sanitizeMarkdown, sanitizeReplyBody]) {
        const out = run(input, GT);
        expect(out).toBe(expected);
        expect(run(out, GT)).toBe(out);
      }
    });
  }

  it("does not mark a later line of a sure fence", () => {
    const md = "```\nfoo\n    = b\n>     = c\n```";
    expect(sanitizeMarkdown(md, GT)).toBe(md);
  });

  it("still closes a quoted fence on its own closer", () => {
    for (const md of [" > ~~~\n > a\n > ~~~\n\n> prose", "- ~~~\n  a\n  ~~~\n\n> prose"]) {
      expect(sanitizeMarkdown(md, GT)).toBe(md);
    }
  });

  it("does not read a quoted block's own markers as a query", () => {
    const lines = ["> ```", "> foo", "> ```", "", "> quoted prose"];
    expect(makeCodeBlockQueriesInert(lines, ["=", "$=", ">"])).toEqual(lines);
  });

  it("changes nothing without the custom prefix", () => {
    for (const [, input] of cases) expect(sanitizeMarkdown(input)).toBe(input);
  });

  it("is a fixed point on mixed quote/fence input", () => {
    const o = { inlineQueryPrefixes: [">", ">>", ">x", "x"] };
    const atoms = [">", ">x", "```", "x", " ", "    ", "- ", "`", "\n", "\n\n"];
    let seed = 7;
    const next = () => (seed = (seed * 48271) % 2147483647);
    for (let i = 0; i < 2000; i++) {
      const s = Array.from({ length: 1 + (next() % 14) }, () => atoms[next() % atoms.length]).join("");
      const once = sanitizeMarkdown(s, o);
      expect(sanitizeMarkdown(once, o), JSON.stringify(s)).toBe(once);
      const reply = sanitizeReplyBody(s, o);
      expect(sanitizeReplyBody(reply, o), JSON.stringify(s)).toBe(reply);
    }
  });

  it("stays linear on a long quote prefix", () => {
    const md = `${">".repeat(12_500)} \`\`\`\n${">\n".repeat(5_000)}${">".repeat(12_500)}>x`;
    const started = Date.now();
    sanitizeMarkdown(md, GT);
    sanitizeMarkdown(`- ~~~\n${"> ~~~\n".repeat(3_000)}`, GT);
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
