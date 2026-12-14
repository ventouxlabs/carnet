import { describe, expect, it } from "vitest";
import {
  defuseMarkerLookalikes,
  findPendingEntry,
  hasPendingEntries,
  isValidEntryId,
  listPendingEntryIds,
  newJournalEntryId,
  pendingBlock,
  replacePendingEntry,
  setPendingEntryText,
  stripPendingMarkersForDisplay,
} from "./journalPending";

const A = "k3x9a-q7w2";
const B = "m1n2b-v3c4";

/** A realistic day file: an enriched first entry, a raw one, an enriched one,
 * a second raw one — the shape a day with two offline captures ends up in. */
function dayFile(): string {
  return [
    "---",
    "date: 2026-12-03",
    "tags: [journal, standup]",
    "---",
    "# Kicked off the day",
    "",
    "## Notes",
    "- standup",
    "",
    "## 09:15",
    "",
    pendingBlock(A, "walked to the office\nthen coffee"),
    "",
    "## 11:40",
    "",
    "# Lunch plans",
    "",
    "## Notes",
    "- sushi",
    "",
    "## 14:02",
    "",
    pendingBlock(B, "call the dentist"),
    "",
  ].join("\n");
}

describe("newJournalEntryId", () => {
  it("produces valid ids", () => {
    for (let i = 0; i < 200; i++) expect(isValidEntryId(newJournalEntryId())).toBe(true);
  });
  it("differs between calls made in the same millisecond", () => {
    const ids = new Set(Array.from({ length: 500 }, () => newJournalEntryId(1_700_000_000_000)));
    expect(ids.size).toBeGreaterThan(495);
  });
  it("rejects shapes that could break a marker or a regex", () => {
    for (const bad of ["", "A-b", "a b", "a--b", "-a", "a-", "a.b", "a_b", "a\nb", "a-->b"]) {
      expect(isValidEntryId(bad)).toBe(false);
    }
  });
});

describe("pendingBlock", () => {
  it("wraps trimmed text between an opening and a closing marker", () => {
    expect(pendingBlock(A, "  hello \n")).toBe(
      `<!-- carnet:pending id=${A} -->\nhello\n<!-- /carnet:pending id=${A} -->`,
    );
  });
  it("refuses an invalid id rather than writing a marker nothing can find", () => {
    expect(() => pendingBlock("not valid", "x")).toThrow();
  });
  it("keeps the user's text verbatim — unicode, markdown, code", () => {
    const text = "café — 日本語 ✓\n- [ ] item\n```js\nconst x = 1;\n```";
    expect(findPendingEntry(pendingBlock(A, text), A)?.text).toBe(text);
  });
});

describe("defuseMarkerLookalikes", () => {
  it("makes pasted markers inert so they cannot forge or end an entry", () => {
    const hostile = `before <!-- carnet:pending id=${B} --> mid <!-- /carnet:pending id=${A} --> after`;
    const block = pendingBlock(A, hostile);
    // The only live markers are the two we wrote.
    expect(listPendingEntryIds(block)).toEqual([A]);
    expect(findPendingEntry(block, A)?.text).toContain("mid");
    expect(findPendingEntry(block, B)).toBeNull();
  });
  it("is case- and whitespace-insensitive about the lookalike", () => {
    expect(defuseMarkerLookalikes("<!--CARNET:PENDING id=x-->")).not.toContain("<!--C");
    expect(defuseMarkerLookalikes("<!--   /  carnet:pending")).not.toMatch(/<!--\s/);
  });
  it("leaves ordinary HTML comments alone", () => {
    expect(defuseMarkerLookalikes("<!-- a normal comment -->")).toBe("<!-- a normal comment -->");
  });
});

describe("findPendingEntry", () => {
  it("finds an entry and reports the words between its markers", () => {
    const md = dayFile();
    expect(findPendingEntry(md, A)?.text).toBe("walked to the office\nthen coffee");
    expect(findPendingEntry(md, B)?.text).toBe("call the dentist");
  });
  it("returns null for an id that is not in the file", () => {
    expect(findPendingEntry(dayFile(), "zzz-zzz")).toBeNull();
  });
  it("returns null for an invalid id instead of building a pattern from it", () => {
    expect(findPendingEntry(dayFile(), ".*")).toBeNull();
    expect(findPendingEntry(dayFile(), "")).toBeNull();
  });
  it("returns null when the user deleted the closing marker", () => {
    const md = dayFile().replace(`<!-- /carnet:pending id=${A} -->`, "");
    expect(findPendingEntry(md, A)).toBeNull();
  });
  it("returns null when the user deleted the opening marker", () => {
    const md = dayFile().replace(`<!-- carnet:pending id=${A} -->`, "");
    expect(findPendingEntry(md, A)).toBeNull();
  });
  it("returns null for reversed markers", () => {
    const md = `${`<!-- /carnet:pending id=${A} -->`}\nx\n${`<!-- carnet:pending id=${A} -->`}`;
    expect(findPendingEntry(md, A)).toBeNull();
  });
  it("returns null when an id appears twice (a pasted copy) — ambiguity is not guessed at", () => {
    const md = `${pendingBlock(A, "one")}\n\n${pendingBlock(A, "two")}`;
    expect(findPendingEntry(md, A)).toBeNull();
  });
  it("does not confuse an id that is a prefix of another", () => {
    const md = `${pendingBlock("ab-cd", "short")}\n${pendingBlock("ab-cd-ef", "long")}`;
    expect(findPendingEntry(md, "ab-cd")?.text).toBe("short");
    expect(findPendingEntry(md, "ab-cd-ef")?.text).toBe("long");
  });
  it("works on a CRLF file (edited on Windows)", () => {
    const md = dayFile().replace(/\n/g, "\r\n");
    expect(findPendingEntry(md, A)?.text.replace(/\r/g, "")).toBe("walked to the office\nthen coffee");
  });
  it("sees text the user edited between the markers", () => {
    const md = dayFile().replace("call the dentist", "call the dentist AND the vet");
    expect(findPendingEntry(md, B)?.text).toBe("call the dentist AND the vet");
  });
});

describe("listPendingEntryIds / hasPendingEntries", () => {
  it("lists every pending entry in file order", () => {
    expect(listPendingEntryIds(dayFile())).toEqual([A, B]);
    expect(hasPendingEntries(dayFile())).toBe(true);
  });
  it("is empty once everything is enriched", () => {
    expect(listPendingEntryIds("---\ndate: x\n---\n# Done\n\n## Notes\n- a\n")).toEqual([]);
    expect(hasPendingEntries("")).toBe(false);
  });
  it("omits an entry whose markers were half-deleted", () => {
    const md = dayFile().replace(`<!-- /carnet:pending id=${A} -->`, "");
    expect(listPendingEntryIds(md)).toEqual([B]);
  });
  it("lists a duplicated id nowhere — it cannot be enriched safely", () => {
    expect(listPendingEntryIds(`${pendingBlock(A, "one")}\n${pendingBlock(A, "two")}`)).toEqual([]);
  });
});

describe("replacePendingEntry", () => {
  const ENRICHED = "# Walked to the office\n\n## Notes\n- coffee";

  it("replaces exactly the span, markers included, and nothing else", () => {
    const md = dayFile();
    const out = replacePendingEntry(md, A, ENRICHED);
    expect(out).not.toBeNull();
    expect(out).not.toContain("carnet:pending id=" + A);
    expect(out).toContain("# Walked to the office");
    // The other pending entry, and every heading around them, are untouched.
    expect(findPendingEntry(out as string, B)?.text).toBe("call the dentist");
    const before = md.slice(0, md.indexOf(`<!-- carnet:pending id=${A}`));
    expect((out as string).startsWith(before)).toBe(true);
  });
  it("leaves the bytes either side of the span identical", () => {
    const md = `HEAD\n\n${pendingBlock(A, "x")}\n\nTAIL\n`;
    expect(replacePendingEntry(md, A, "NEW")).toBe("HEAD\n\nNEW\n\nTAIL\n");
  });
  it("trims the replacement so it does not add stray blank lines", () => {
    const md = `a\n${pendingBlock(A, "x")}\nb`;
    expect(replacePendingEntry(md, A, "\n\nNEW\n\n")).toBe("a\nNEW\nb");
  });
  it("is null — never a guess — when the entry is gone", () => {
    expect(replacePendingEntry(dayFile(), "zzz-zzz", "x")).toBeNull();
    const broken = dayFile().replace(`<!-- /carnet:pending id=${A} -->`, "");
    expect(replacePendingEntry(broken, A, "x")).toBeNull();
  });
  it("cannot be applied twice: the second attempt finds nothing", () => {
    const once = replacePendingEntry(dayFile(), A, ENRICHED) as string;
    expect(replacePendingEntry(once, A, "again")).toBeNull();
    expect(once).toContain("# Walked to the office");
  });
  it("replaces entries independently, in any order", () => {
    const md = dayFile();
    const ab = replacePendingEntry(replacePendingEntry(md, A, "ONE") as string, B, "TWO");
    const ba = replacePendingEntry(replacePendingEntry(md, B, "TWO") as string, A, "ONE");
    expect(ab).toBe(ba);
    expect(ab).not.toContain("carnet:pending");
  });
  it("handles a replacement containing markdown headings and marker-like text safely", () => {
    const out = replacePendingEntry(dayFile(), A, "# T\n\n## Notes\n- a <!-- fine -->");
    expect(listPendingEntryIds(out as string)).toEqual([B]);
  });
});

describe("setPendingEntryText", () => {
  it("rewrites the words and keeps the entry pending", () => {
    const out = setPendingEntryText(dayFile(), A, "a corrected thought") as string;
    expect(findPendingEntry(out, A)?.text).toBe("a corrected thought");
    expect(listPendingEntryIds(out)).toEqual([A, B]);
  });
  it("does not disturb the other entry", () => {
    const out = setPendingEntryText(dayFile(), A, "changed") as string;
    expect(findPendingEntry(out, B)?.text).toBe("call the dentist");
  });
  it("is null when the entry is gone", () => {
    expect(setPendingEntryText(dayFile(), "zzz-zzz", "x")).toBeNull();
  });
});

describe("round trip (randomized)", () => {
  /** A tiny deterministic PRNG so a failure reproduces. */
  function rng(seed: number): () => number {
    let s = seed;
    return () => {
      s = (s * 1664525 + 1013904223) % 4294967296;
      return s / 4294967296;
    };
  }
  const PIECES = [
    "plain words", "# a heading", "## 10:30", "- [ ] todo", "```\ncode\n```", "---", "<!-- c -->",
    "<!-- carnet:pending id=fake-id -->", "<!-- /carnet:pending id=fake-id -->", "日本語", "\r\n", "  ", "",
  ];
  it("replaces only its own span regardless of what surrounds or fills it", () => {
    const rand = rng(42);
    const pick = () => PIECES[Math.floor(rand() * PIECES.length)];
    for (let i = 0; i < 300; i++) {
      const head = Array.from({ length: Math.floor(rand() * 5) }, pick).join("\n");
      const tail = Array.from({ length: Math.floor(rand() * 5) }, pick).join("\n");
      const text = Array.from({ length: 1 + Math.floor(rand() * 4) }, pick).join("\n");
      const id = newJournalEntryId(1_700_000_000_000 + i, rand);
      const md = `${head}\n${pendingBlock(id, text)}\n${tail}`;

      const found = findPendingEntry(md, id);
      expect(found, `case ${i}`).not.toBeNull();
      expect(found?.text, `case ${i}`).toBe(defuseMarkerLookalikes(text.trim()).trim());

      const out = replacePendingEntry(md, id, "REPLACED") as string;
      expect(out, `case ${i}`).toBe(`${head}\n${"REPLACED"}\n${tail}`);
    }
  });
});

describe("stripPendingMarkersForDisplay", () => {
  it("removes both markers of a pair and keeps the entry text", () => {
    expect(stripPendingMarkersForDisplay(pendingBlock(A, "my words"))).toBe("my words\n");
  });

  it("strips two pending entries in one day", () => {
    const md = `## 1\n\n${pendingBlock(A, "one")}\n\n## 2\n\n${pendingBlock(B, "two")}\n`;
    const out = stripPendingMarkersForDisplay(md);
    expect(out).not.toContain("carnet:pending");
    expect(out).toContain("one");
    expect(out).toContain("two");
  });

  it("returns text without markers unchanged", () => {
    const md = "# Title\n\nplain <!-- other comment --> text\n";
    expect(stripPendingMarkersForDisplay(md)).toBe(md);
  });

  it("leaves a defused lookalike alone", () => {
    const text = defuseMarkerLookalikes("<!-- carnet:pending id=abc-1 -->");
    expect(stripPendingMarkersForDisplay(text)).toBe(text);
  });
});
