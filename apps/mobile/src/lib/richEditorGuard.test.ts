import { describe, expect, it } from "vitest";
import { richEditorBlocker, type RichEditorBlocker } from "./richEditorGuard";

const BLOCKED: [string, string, RichEditorBlocker][] = [
  ["table", "| a | b |\n|---|---|\n| 1 | 2 |\n", "table"],
  ["script block", "<script>alert(1)</script>\n", "html"],
  ["inline kbd", "press <kbd>Ctrl</kbd> now\n", "html"],
  ["html comment", "a\n<!-- hidden -->\nb\n", "html"],
  ["pending marker", "<!-- carnet:pending id=x -->\nbody\n<!-- /carnet:pending -->\n", "html"],
  ["reference link", "[the plan][plan]\n\n[plan]: https://x.y \"T\"\n", "reference-link"],
  ["footnote", "text[^1]\n\n[^1]: note\n", "footnote"],
  ["nbsp entity", "a&nbsp;b\n", "entity"],
  ["copy entity", "&copy; 2026\n", "entity"],
  ["4-backtick fence", "````\n```\ninner\n```\n````\n", "long-fence"],
  ["4-space nested", "- a\n    - b\n", "list-indent"],
  ["tab nested", "- a\n\t- b\n", "list-indent"],
];

const SAFE: [string, string][] = [
  ["wikilink", "see [[Note Name]]\n"],
  ["aliased wikilink", "see [[Note|alias]]\n"],
  ["embed", "![[img.png]]\n"],
  ["callout", "> [!note] Callout\n> body\n"],
  ["inline formatting", "# H\n\n**bold** *it* `code`\n"],
  ["3-backtick fence", "```ts\nconst x = 1;\n```\n"],
  ["inline link", "[text](https://x.y)\n"],
  ["image", "![a](../Photos/x.png)\n"],
  ["2-space nesting", "- a\n  - b\n    - c\n"],
  ["ordered parent", "1. a\n   - b\n"],
  ["task nesting", "- [ ] a\n  - [x] b\n"],
  ["plain prose", "a < b and c > d\n"],
  [
    "carnet note",
    "# Meeting notes\n\nTalked to **Sam** about the `carnet` roadmap.\n\n- [ ] follow up\n- [x] merge PR #32\n  - nested detail\n\n1. first\n2. second\n\n![diagram](../Photos/roadmap.png)\n\nSee [the plan](https://example.com/plan).\n\n```bash\nnpm run android:release\n```\n",
  ],
];

describe("richEditorBlocker", () => {
  it.each(BLOCKED)("blocks %s", (_n, md, reason) => {
    expect(richEditorBlocker(md)).toBe(reason);
  });

  it.each(SAFE)("allows %s", (_n, md) => {
    expect(richEditorBlocker(md)).toBeNull();
  });

  it("ignores frontmatter when looking for bare URLs", () => {
    expect(richEditorBlocker("---\nsource: https://a.b\n---\n# T\n")).toBeNull();
  });

  it("no longer blocks bare URLs, www hosts, emails or autolinks", () => {
    for (const md of ["see https://x.y\n", "see www.x.y\n", "mail me@x.org\n", "see <https://x.y>\n"]) {
      expect(richEditorBlocker(md), md).toBeNull();
    }
  });

  it("stays fast on pathological input", () => {
    const big = "a".repeat(200_000);
    const t = Date.now();
    for (const s of [big, "[".repeat(50_000), "<a ".repeat(50_000), "- ".repeat(50_000)]) {
      richEditorBlocker(s);
    }
    expect(Date.now() - t).toBeLessThan(3000);
  });
});

describe('horizontal rules the editor cannot write back safely', () => {
  it.each([
    ['in a list item', '- item\n\n  ---\n\nnext'],
    ['in a quoted list item', '> - a\n>\n>   ---'],
    ['opening a note with no frontmatter', '***\nquote\n***'],
  ])('blocks a rule %s', (_name, markdown) => {
    expect(richEditorBlocker(markdown)).toBe('rule');
  });

  it.each([
    ['between paragraphs', 'a\n\n---\n\nb'],
    ['first in the body, after frontmatter', '---\ntags: [a]\n---\n***\n\nb'],
    ['inside a quote', '> a\n>\n> ---'],
  ])('allows a rule %s', (_name, markdown) => {
    expect(richEditorBlocker(markdown)).toBeNull();
  });
});
