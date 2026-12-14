import { describe, expect, it } from "vitest";
import {
  MAX_NOTES, PER_NOTE_CHARS, TOTAL_BUDGET_CHARS,
  orderCandidates, pickForRead, packBodies,
  citationLabel, MAX_CITATION_LABEL_CHARS, resolveCitations, buildSynthesisNote, disclosureLine,
  normalizeLeadingMarkdown,
} from "./retrospective";

const cand = (uri: string, title: string, fromBodyMatch = false) => ({ uri, title, fromBodyMatch });

describe("orderCandidates", () => {
  it("puts body matches first and dedupes by uri", () => {
    const out = orderCandidates(
      [cand("file:///v/Ideas/b.md", "B", true)],
      [cand("file:///v/Ideas/a.md", "A"), cand("file:///v/Ideas/b.md", "B")],
    );
    expect(out.map((c) => c.uri)).toEqual(["file:///v/Ideas/b.md", "file:///v/Ideas/a.md"]);
  });

  it("preserves indexed order among non-body matches", () => {
    const out = orderCandidates([], [cand("u1", "A"), cand("u2", "B"), cand("u3", "C")]);
    expect(out.map((c) => c.title)).toEqual(["A", "B", "C"]);
  });
});

describe("pickForRead", () => {
  it("caps at MAX_NOTES", () => {
    const many = Array.from({ length: MAX_NOTES + 5 }, (_, i) => cand(`u${i}`, `T${i}`));
    expect(pickForRead(many)).toHaveLength(MAX_NOTES);
  });
});

describe("packBodies", () => {
  it("truncates a note over PER_NOTE_CHARS and marks it truncated", () => {
    const picked = [cand("u1", "A")];
    const bodies = new Map([["u1", "x".repeat(PER_NOTE_CHARS + 100)]]);
    const [note] = packBodies(picked, bodies);
    expect(note.body).toHaveLength(PER_NOTE_CHARS);
    expect(note.truncated).toBe(true);
  });

  it("stops adding notes once TOTAL_BUDGET_CHARS is exhausted", () => {
    const picked = Array.from({ length: MAX_NOTES }, (_, i) => cand(`u${i}`, `T${i}`));
    const bodies = new Map(picked.map((c) => [c.uri, "y".repeat(PER_NOTE_CHARS)]));
    const out = packBodies(picked, bodies);
    const total = out.reduce((n, s) => n + s.body.length, 0);
    expect(total).toBeLessThanOrEqual(TOTAL_BUDGET_CHARS);
    expect(out.length).toBeLessThan(MAX_NOTES); // the total cap binds before the count cap
  });

  it("skips a uri with no body read (unreadable note)", () => {
    expect(packBodies([cand("u1", "A")], new Map())).toEqual([]);
  });

  it("skips a note whose body is empty or whitespace-only", () => {
    // A frontmatter-only note strips to "". Packing it ships an empty
    // <USER_INPUT> block the model can do nothing with, and — worse — counts
    // it in disclosureLine's "top N of M", inflating the numerator with a
    // note that contributed nothing. The disclosure's whole job is to be an
    // honest count of what the answer was actually built from.
    const out = packBodies(
      [cand("u1", "Empty"), cand("u2", "Real")],
      new Map([
        ["u1", "   \n\n  "],
        ["u2", "real body"],
      ]),
    );
    expect(out.map((n) => n.uri)).toEqual(["u2"]);
  });
});

const sel = (uri: string, title: string, body = "b") => ({ uri, title, body, truncated: false });

describe("resolveCitations", () => {
  const set = [sel("file:///v/Ideas/a.md", "Coffee roasting")];

  it("linkifies a citation that is in the retrieval set", () => {
    const out = resolveCitations("I wrote [[Coffee roasting]] about it.", set);
    expect(out.find((s) => s.linkUri)).toEqual({
      text: "Coffee roasting",
      linkUri: "file:///v/Ideas/a.md",
      accessibilityLabel: "Coffee roasting",
    });
  });

  it("leaves a citation NOT in the retrieval set as inert text", () => {
    const out = resolveCitations("See [[Invented note]].", set);
    expect(out.every((s) => s.linkUri === undefined)).toBe(true);
    expect(out.map((s) => s.text).join("")).toBe("See [[Invented note]].");
  });

  it("matches titles case-insensitively and ignores surrounding whitespace", () => {
    const out = resolveCitations("[[  coffee ROASTING  ]]", set);
    expect(out.find((s) => s.linkUri)?.linkUri).toBe("file:///v/Ideas/a.md");
  });

  it("uses the retrieved full title for accessibility while shortening a long inline label", () => {
    const title = "My family traveled to France via Strasbourg after arriving from the US.";
    const out = resolveCitations(`See [[${title}]].`, [sel("file:///v/Journal/a.md", title)]);
    expect(out.find((s) => s.linkUri)).toEqual({
      text: "My family traveled to France via Strasbourg after…",
      linkUri: "file:///v/Journal/a.md",
      accessibilityLabel: title,
    });
  });
});

describe("citationLabel", () => {
  it("keeps a short label unchanged", () => {
    expect(citationLabel("Coffee roasting")).toBe("Coffee roasting");
  });

  it("removes terminal sentence punctuation without altering the identity title", () => {
    expect(citationLabel("A daily note.")).toBe("A daily note");
  });

  it("cuts at a word boundary and uses an ellipsis over the limit", () => {
    const title = "word ".repeat(20).trim();
    const label = citationLabel(title);
    expect(label.endsWith("…")).toBe(true);
    expect(label.length).toBeLessThanOrEqual(MAX_CITATION_LABEL_CHARS + 1);
    expect(label).not.toMatch(/\s…$/);
  });

  it("still bounds one long Unicode token", () => {
    expect(citationLabel("é".repeat(MAX_CITATION_LABEL_CHARS + 1))).toBe(
      `${"é".repeat(MAX_CITATION_LABEL_CHARS)}…`,
    );
  });
  it("never leaves an unpaired surrogate when cutting astral characters", () => {
    const label = citationLabel("a" + "\u{1F600}".repeat(MAX_CITATION_LABEL_CHARS + 20));
    expect(label).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
    expect(label.endsWith("…")).toBe(true);
  });

  it("does not end on a bare combining mark", () => {
    const title = "x".repeat(MAX_CITATION_LABEL_CHARS - 1) + "e\u0301" + "y".repeat(10);
    const label = citationLabel(title);
    expect(label).toBe("x".repeat(MAX_CITATION_LABEL_CHARS - 1) + "…");
  });

  it("does not split a ZWJ sequence", () => {
    const fam = "\u{1F468}\u200D\u{1F469}";
    const label = citationLabel("x".repeat(MAX_CITATION_LABEL_CHARS - 1) + fam + "z".repeat(5));
    expect(label).not.toMatch(/\u200d…$/);
    expect(label).not.toContain("\u{1F468}");
  });

});

describe("buildSynthesisNote", () => {
  it("emits frontmatter, the answer, and a Sources list", () => {
    const md = buildSynthesisNote("what about coffee?", "You wrote a lot.", [
      sel("file:///v/Ideas/a.md", "Coffee roasting"),
    ], "2026-09-07");
    expect(md).toContain("tags: [synthesis]");
    expect(md).toContain('question: "what about coffee?"');
    expect(md).toContain("## Sources");
    expect(md).toContain("- [[Coffee roasting]]");
  });

  it("escapes a double quote in the question so frontmatter stays parseable", () => {
    const md = buildSynthesisNote('say "hi"', "a", [], "2026-09-07");
    expect(md).toContain('question: "say \\"hi\\""');
  });

  it("collapses a newline in the question so the frontmatter question value stays on one line", () => {
    const md = buildSynthesisNote("coffee\nmore", "a", [], "2026-09-07");
    const frontmatter = md.split("---")[1] ?? "";
    const questionLines = frontmatter.split("\n").filter((l) => l.trim().startsWith("question:"));
    expect(questionLines).toHaveLength(1);
    expect(questionLines[0]).toContain("coffee more");
  });

  it("does not let a question inject an extra tags: line into frontmatter", () => {
    const md = buildSynthesisNote("coffee\ntags: [injected]", "a", [], "2026-09-07");
    const frontmatter = md.split("---")[1] ?? "";
    const tagsLines = frontmatter.split("\n").filter((l) => l.trim().startsWith("tags:"));
    expect(tagsLines).toHaveLength(1);
    expect(tagsLines[0].trim()).toBe("tags: [synthesis]");
  });

  it("collapses a newline in the question so the heading is a single line", () => {
    const md = buildSynthesisNote("coffee\nmore", "a", [], "2026-09-07");
    const headingLines = md.split("\n").filter((l) => l.startsWith("# "));
    expect(headingLines).toHaveLength(1);
    expect(headingLines[0]).toBe("# coffee more");
  });
});

describe("disclosureLine", () => {
  it("stays silent when every match was sent", () => {
    expect(disclosureLine(5, 5)).toBeNull();
  });

  it("discloses the shortfall when fewer notes were sent than matched", () => {
    // The specific failure this avoids: a partial answer that reads as if it
    // considered everything on screen.
    expect(disclosureLine(9, 50)).toBe("Synthesized from the top 9 of 50 matches.");
  });

  it("counts what was PACKED, not what was picked", () => {
    // packBodies drops unreadable notes and stops at TOTAL_BUDGET_CHARS, so
    // 12 picked can pack to 9 — the honest line is "top 9 of 12", and a naive
    // picked-vs-candidates check would print nothing at all here.
    expect(disclosureLine(9, 12)).toBe("Synthesized from the top 9 of 12 matches.");
  });

  it("says nothing when nothing was matched at all", () => {
    expect(disclosureLine(0, 0)).toBeNull();
  });
});

describe("normalizeLeadingMarkdown", () => {
  it("strips heading markers at a line start", () => {
    expect(normalizeLeadingMarkdown("## About A\nprose")).toBe("About A\nprose");
    expect(normalizeLeadingMarkdown("###### deep")).toBe("deep");
  });

  it("turns a bullet marker into a real bullet character", () => {
    expect(normalizeLeadingMarkdown("- one\n* two")).toBe("• one\n• two");
  });

  it("leaves numbered lists intact — they read correctly as plain text", () => {
    expect(normalizeLeadingMarkdown("1. first\n2. second")).toBe("1. first\n2. second");
  });

  it("passes text with no leading markers through byte-identical", () => {
    const prose = "You wrote about [[A]] on Tuesday.\nIt mattered # a lot - really.";
    expect(normalizeLeadingMarkdown(prose)).toBe(prose);
  });

  it("preserves indentation so nested bullets keep their shape", () => {
    expect(normalizeLeadingMarkdown("- top\n  - nested")).toBe("• top\n  • nested");
  });

  it("does not eat a horizontal rule, a hashtag, or leading emphasis", () => {
    // Each of these lacks the whitespace that makes a marker a block marker.
    expect(normalizeLeadingMarkdown("---")).toBe("---");
    expect(normalizeLeadingMarkdown("#tag stays")).toBe("#tag stays");
    expect(normalizeLeadingMarkdown("*emphasis* leads")).toBe("*emphasis* leads");
  });

  it("leaves an empty string alone", () => {
    expect(normalizeLeadingMarkdown("")).toBe("");
  });
});
