import { beforeEach, describe, expect, it, vi } from "vitest";

// Real writer + real journalPending over an in-memory expo-file-system, so what
// is asserted is what would land in the vault. Only the model is faked.

const _files = new Map<string, { content: string }>();

vi.mock("./settings", () => ({
  getSettings: vi.fn().mockResolvedValue({ captureFolderPath: "" }),
}));

vi.mock("expo-file-system/legacy", () => ({
  documentDirectory: "file:///data/",
  EncodingType: { UTF8: "utf8", Base64: "base64" },
  getInfoAsync: vi.fn(async (uri: string) => {
    if (_files.has(uri)) return { exists: true, uri, isDirectory: false };
    const dirPrefix = uri.replace(/\/$/, "") + "/";
    const isDir = [..._files.keys()].some((u) => u.startsWith(dirPrefix));
    return { exists: isDir, uri, isDirectory: isDir };
  }),
  makeDirectoryAsync: vi.fn(async () => undefined),
  readDirectoryAsync: vi.fn(async (parentUri: string) => {
    const prefix = parentUri.replace(/\/$/, "") + "/";
    const out: string[] = [];
    for (const uri of _files.keys()) {
      if (uri.startsWith(prefix)) {
        const rest = uri.slice(prefix.length);
        if (!rest.includes("/")) out.push(rest);
      }
    }
    return out;
  }),
  readAsStringAsync: vi.fn(async (uri: string) => {
    const entry = _files.get(uri);
    if (!entry) throw new Error(`File not found: ${uri}`);
    return entry.content;
  }),
  writeAsStringAsync: vi.fn(async (uri: string, content: string) => {
    _files.set(uri, { content });
  }),
  deleteAsync: vi.fn(async (uri: string) => {
    _files.delete(uri);
  }),
  StorageAccessFramework: {
    readDirectoryAsync: vi.fn(),
    makeDirectoryAsync: vi.fn(),
    createFileAsync: vi.fn(),
    readAsStringAsync: vi.fn(),
    writeAsStringAsync: vi.fn(),
  },
}));

const enrichJournalMock = vi.fn();
const permanentMock = vi.fn(() => false);
const notConfiguredMock = vi.fn(() => false);
const insecureMock = vi.fn(() => false);
vi.mock("./dispatcher", () => ({
  enrichJournal: (...args: unknown[]) => enrichJournalMock(...args),
  isPermanentError: () => permanentMock(),
  isNotConfiguredError: () => notConfiguredMock(),
  isInsecureTransportError: () => insecureMock(),
}));

import {
  applyEnrichedJournalEntry,
  buildRawJournalEntryMarkdown,
  editRawJournalEntry,
  enrichPendingJournalEntry,
  finishAllPendingJournalEntries,
  finishJournalEntry,
  journalDateFromFilepath,
  readPendingEntryText,
  saveRawJournalEntry,
} from "./journalRawEntry";
import { findPendingEntry, listPendingEntryIds } from "./journalPending";
import { appendJournal } from "./writer";

const DAY = "2026-12-03";
const BASE = { date: DAY, refs: [], tags: [] as string[], location: null as string | null };

const ENRICHED = (title: string, tags = "journal, errands") =>
  `---\ndate: ${DAY}\ntags: [${tags}]\npeople: [[[Ada]]]\nideas: []\n---\n# ${title}\n\n## Notes\n- ${title.toLowerCase()}\n`;

function dayFile(filepath: string): string {
  return _files.get(filepath)!.content;
}

beforeEach(() => {
  _files.clear();
  enrichJournalMock.mockReset();
  permanentMock.mockReturnValue(false);
  notConfiguredMock.mockReturnValue(false);
  insecureMock.mockReturnValue(false);
  enrichJournalMock.mockResolvedValue({ markdown: ENRICHED("Walked to the office"), model: "m" });
});

describe("journalDateFromFilepath", () => {
  it("reads the date from a file:// path", () => {
    expect(journalDateFromFilepath("file:///vault/Journal/2026-12-03.md")).toBe(DAY);
  });
  it("reads it from a SAF document URI with an encoded last segment", () => {
    expect(
      journalDateFromFilepath(
        "content://com.android.externalstorage.documents/tree/primary%3AVault/document/primary%3AVault%2FJournal%2F2026-12-03.md",
      ),
    ).toBe(DAY);
  });
  it("is null for anything that is not a day file", () => {
    expect(journalDateFromFilepath("file:///vault/Ideas/x.md")).toBeNull();
    expect(journalDateFromFilepath("file:///vault/Journal/notes.md")).toBeNull();
    expect(journalDateFromFilepath("file:///vault/Journal/2026-12-03.md.bak")).toBeNull();
    expect(journalDateFromFilepath("%E0%A4%A")).toBeNull();
  });
});

describe("buildRawJournalEntryMarkdown", () => {
  it("composes frontmatter, tags, location, places and attachments in the online order", () => {
    const md = buildRawJournalEntryMarkdown(
      {
        ...BASE,
        text: "walked to the office",
        tags: ["errands"],
        location: "47.2,10.1",
        refs: [{ kind: "image", rel: "../Photos/a.jpg", filename: "a.jpg" }],
        places: [{ name: "Office", coords: { lat: 47.2, lon: 10.1 } }],
      },
      "k3x9a-q7w2",
    );
    expect(md).toContain(`date: ${DAY}`);
    expect(md).toMatch(/tags: \[journal, errands\]/);
    expect(md).toContain("location: 47.2,10.1");
    expect(md).toContain("![](../Photos/a.jpg)");
    expect(md).toContain("<!-- carnet:pending id=k3x9a-q7w2 -->");
    // Places go LAST, after the entry's closing marker, so enrichment's span
    // replacement never swallows them.
    expect(md.indexOf("## Places")).toBeGreaterThan(md.indexOf("<!-- /carnet:pending"));
  });
});

describe("saveRawJournalEntry", () => {
  it("creates the day file with the raw words between markers and returns the id", async () => {
    const saved = await saveRawJournalEntry({ ...BASE, text: "walked to the office" });
    expect(saved.filepath).toMatch(/Journal\/2026-12-03\.md$/);
    const md = dayFile(saved.filepath);
    expect(md).toContain("walked to the office");
    expect(findPendingEntry(md, saved.id)?.text).toBe("walked to the office");
    expect(md.startsWith("---\n")).toBe(true);
    expect(saved.markdown).toBe(md);
  });

  it("appends a second same-day entry after a time heading, unioning tags", async () => {
    const a = await saveRawJournalEntry({ ...BASE, text: "first", tags: ["morning"] });
    const b = await saveRawJournalEntry({ ...BASE, text: "second", tags: ["errand"] });
    const md = dayFile(a.filepath);
    expect(listPendingEntryIds(md)).toEqual([a.id, b.id]);
    expect(md).toMatch(/## \d{2}:\d{2}/);
    expect(md).toMatch(/tags: \[journal, morning, errand\]/);
    expect(md.match(/^date:/gm)?.length).toBe(1);
  });

  it("appends to a day file that already holds an enriched entry, leaving it intact", async () => {
    await appendJournal(DAY, ENRICHED("Kicked off the day"));
    const saved = await saveRawJournalEntry({ ...BASE, text: "later thought" });
    const md = dayFile(saved.filepath);
    expect(md).toContain("# Kicked off the day");
    expect(md).toContain("- kicked off the day");
    expect(findPendingEntry(md, saved.id)?.text).toBe("later thought");
  });
});

describe("enrichPendingJournalEntry", () => {
  it("replaces the entry with the enriched one and unions tags", async () => {
    const saved = await saveRawJournalEntry({ ...BASE, text: "walked to the office", tags: ["mine"] });
    const out = await enrichPendingJournalEntry({ date: DAY, id: saved.id });
    expect(out.kind).toBe("updated");
    const md = dayFile(saved.filepath);
    expect(md).not.toContain("carnet:pending");
    expect(md).toContain("# Walked to the office");
    expect(md).toContain("- walked to the office");
    expect(md).toMatch(/tags: \[journal, mine, errands\]/);
    // The first entry of the day carries people/ideas, as it does online.
    expect(md).toContain("people: [[[Ada]]]");
    expect(md.match(/^date:/gm)?.length).toBe(1);
  });

  it("feeds the model the words as the user left them, not a stale copy", async () => {
    const saved = await saveRawJournalEntry({ ...BASE, text: "original words" });
    // The user fixes a typo in Obsidian before enrichment runs.
    _files.set(saved.filepath, {
      content: dayFile(saved.filepath).replace("original words", "corrected words"),
    });
    await enrichPendingJournalEntry({ date: DAY, id: saved.id });
    expect(enrichJournalMock).toHaveBeenCalledWith(
      { transcript: "corrected words", notes: "" },
      expect.anything(),
    );
  });

  it("keeps an entry appended while the model was thinking", async () => {
    const a = await saveRawJournalEntry({ ...BASE, text: "first" });
    enrichJournalMock.mockImplementationOnce(async () => {
      // A second capture lands mid-enrichment.
      await saveRawJournalEntry({ ...BASE, text: "arrived during the model call" });
      return { markdown: ENRICHED("First"), model: "m" };
    });
    const out = await enrichPendingJournalEntry({ date: DAY, id: a.id });
    expect(out.kind).toBe("updated");
    const md = dayFile(a.filepath);
    expect(md).toContain("# First");
    expect(md).toContain("arrived during the model call");
    expect(listPendingEntryIds(md)).toHaveLength(1);
  });

  it("keeps a hand edit made elsewhere in the file while the model was thinking", async () => {
    const a = await saveRawJournalEntry({ ...BASE, text: "first" });
    enrichJournalMock.mockImplementationOnce(async () => {
      _files.set(a.filepath, { content: `${dayFile(a.filepath)}\nA note I added in Obsidian.\n` });
      return { markdown: ENRICHED("First"), model: "m" };
    });
    await enrichPendingJournalEntry({ date: DAY, id: a.id });
    expect(dayFile(a.filepath)).toContain("A note I added in Obsidian.");
    expect(dayFile(a.filepath)).toContain("# First");
  });

  it("does nothing, and says so, when the entry was deleted — the file is untouched", async () => {
    const a = await saveRawJournalEntry({ ...BASE, text: "first" });
    const b = await saveRawJournalEntry({ ...BASE, text: "second" });
    // Remove entry A's whole block (markers and text) as a user would.
    const stripped = dayFile(a.filepath).replace(
      new RegExp(`<!-- carnet:pending id=${a.id} -->[\\s\\S]*?<!-- /carnet:pending id=${a.id} -->`),
      "",
    );
    _files.set(a.filepath, { content: stripped });
    const before = dayFile(a.filepath);

    const out = await enrichPendingJournalEntry({ date: DAY, id: a.id });
    expect(out).toEqual({ kind: "missing" });
    expect(enrichJournalMock).not.toHaveBeenCalled();
    expect(dayFile(a.filepath)).toBe(before);
    expect(findPendingEntry(dayFile(a.filepath), b.id)?.text).toBe("second");
  });

  it("leaves the file alone when the markers are damaged during the model call", async () => {
    const a = await saveRawJournalEntry({ ...BASE, text: "first" });
    let damaged = "";
    enrichJournalMock.mockImplementationOnce(async () => {
      damaged = dayFile(a.filepath).replace(`<!-- /carnet:pending id=${a.id} -->`, "");
      _files.set(a.filepath, { content: damaged });
      return { markdown: ENRICHED("First"), model: "m" };
    });
    const out = await enrichPendingJournalEntry({ date: DAY, id: a.id });
    expect(out).toEqual({ kind: "missing" });
    expect(dayFile(a.filepath)).toBe(damaged);
  });

  it("returns missing when the day file does not exist at all", async () => {
    expect(await enrichPendingJournalEntry({ date: DAY, id: "no-such-id" })).toEqual({ kind: "missing" });
  });

  it("returns empty, without calling the model, for an entry with no words", async () => {
    const a = await saveRawJournalEntry({ ...BASE, text: "first" });
    _files.set(a.filepath, { content: dayFile(a.filepath).replace("first", "   ") });
    expect(await enrichPendingJournalEntry({ date: DAY, id: a.id })).toEqual({ kind: "empty" });
    expect(enrichJournalMock).not.toHaveBeenCalled();
  });

  it("cannot double-apply: a second enrich (manual tap after the drain) is a no-op", async () => {
    const a = await saveRawJournalEntry({ ...BASE, text: "first" });
    await enrichPendingJournalEntry({ date: DAY, id: a.id });
    const once = dayFile(a.filepath);
    enrichJournalMock.mockClear();
    expect(await enrichPendingJournalEntry({ date: DAY, id: a.id })).toEqual({ kind: "missing" });
    expect(dayFile(a.filepath)).toBe(once);
    expect(enrichJournalMock).not.toHaveBeenCalled();
  });

  it("enriches several pending entries in parallel without losing any", async () => {
    const ids: string[] = [];
    let filepath = "";
    for (let i = 0; i < 5; i++) {
      const s = await saveRawJournalEntry({ ...BASE, text: `thought ${i}` });
      ids.push(s.id);
      filepath = s.filepath;
    }
    enrichJournalMock.mockImplementation(async (input: { transcript: string }) => ({
      markdown: ENRICHED(`Done ${input.transcript}`, "journal"),
      model: "m",
    }));
    await Promise.all(ids.map((id) => enrichPendingJournalEntry({ date: DAY, id })));
    const md = dayFile(filepath);
    expect(md).not.toContain("carnet:pending");
    for (let i = 0; i < 5; i++) expect(md, `entry ${i}`).toContain(`# Done thought ${i}`);
  });

  it("propagates the model's typed error (the queue classifies on it) and writes nothing", async () => {
    const a = await saveRawJournalEntry({ ...BASE, text: "first" });
    const before = dayFile(a.filepath);
    const boom = new Error("network down");
    enrichJournalMock.mockRejectedValueOnce(boom);
    await expect(enrichPendingJournalEntry({ date: DAY, id: a.id })).rejects.toBe(boom);
    expect(dayFile(a.filepath)).toBe(before);
  });

  it("does not write a reply that has no body", async () => {
    const a = await saveRawJournalEntry({ ...BASE, text: "first" });
    const before = dayFile(a.filepath);
    enrichJournalMock.mockResolvedValueOnce({ markdown: "---\ndate: x\n---\n", model: "m" });
    expect(await enrichPendingJournalEntry({ date: DAY, id: a.id })).toEqual({ kind: "missing" });
    expect(dayFile(a.filepath)).toBe(before);
  });
});

describe("applyEnrichedJournalEntry", () => {
  const RAW = "---\ndate: d\ntags: [journal]\npeople: []\n---\n\nPENDING\n";
  it("does not overwrite people the day already has (a later entry never rewrites them)", () => {
    const current = "---\ndate: d\ntags: [journal]\npeople: [[[Bob]]]\n---\n\nPENDING\n";
    // Re-point the placeholder at a real marker pair.
    const withEntry = current.replace("PENDING", "<!-- carnet:pending id=a-b -->\nx\n<!-- /carnet:pending id=a-b -->");
    const out = applyEnrichedJournalEntry(withEntry, "a-b", ENRICHED("T")) as string;
    expect(out).toContain("people: [[[Bob]]]");
    expect(out).not.toContain("[[[Ada]]]");
  });
  it("returns null when the entry is not there", () => {
    expect(applyEnrichedJournalEntry(RAW, "a-b", ENRICHED("T"))).toBeNull();
  });
});

describe("finishJournalEntry", () => {
  it("flattens a network failure into a transient outcome", async () => {
    const a = await saveRawJournalEntry({ ...BASE, text: "first" });
    enrichJournalMock.mockRejectedValueOnce(new Error("OmniRoute network error — no connection"));
    expect(await finishJournalEntry({ date: DAY, id: a.id })).toEqual({
      kind: "failed",
      transient: true,
      reason: "OmniRoute network error — no connection",
    });
  });
  it.each([
    ["permanent", permanentMock],
    ["not configured", notConfiguredMock],
    ["insecure transport", insecureMock],
  ])("classifies a %s failure as non-transient", async (_label, mock) => {
    const a = await saveRawJournalEntry({ ...BASE, text: "first" });
    mock.mockReturnValue(true);
    enrichJournalMock.mockRejectedValueOnce(new Error("nope"));
    const out = await finishJournalEntry({ date: DAY, id: a.id });
    expect(out).toMatchObject({ kind: "failed", transient: false });
  });
  it("passes a successful outcome through", async () => {
    const a = await saveRawJournalEntry({ ...BASE, text: "first" });
    expect((await finishJournalEntry({ date: DAY, id: a.id })).kind).toBe("updated");
  });
});

describe("editRawJournalEntry / readPendingEntryText", () => {
  it("rewrites the words and keeps the entry pending", async () => {
    const a = await saveRawJournalEntry({ ...BASE, text: "teh original" });
    const out = await editRawJournalEntry({ date: DAY, id: a.id, text: "the original" });
    expect(out).not.toBeNull();
    expect(await readPendingEntryText({ date: DAY, id: a.id })).toBe("the original");
    expect(listPendingEntryIds(dayFile(a.filepath))).toEqual([a.id]);
  });
  it("is null when the entry is gone", async () => {
    await saveRawJournalEntry({ ...BASE, text: "x" });
    expect(await editRawJournalEntry({ date: DAY, id: "no-such-id", text: "y" })).toBeNull();
    expect(await readPendingEntryText({ date: DAY, id: "no-such-id" })).toBeNull();
  });
  it("reading never writes", async () => {
    const a = await saveRawJournalEntry({ ...BASE, text: "x" });
    const fs = await import("expo-file-system/legacy");
    vi.mocked(fs.writeAsStringAsync).mockClear();
    await readPendingEntryText({ date: DAY, id: a.id });
    expect(fs.writeAsStringAsync).not.toHaveBeenCalled();
  });
});

describe("editRawJournalEntry — tags and location added while editing", () => {
  it("unions added tags into the day's and takes a newly set location", async () => {
    const a = await saveRawJournalEntry({ ...BASE, text: "first", tags: ["mine"] });
    await editRawJournalEntry({
      date: DAY,
      id: a.id,
      text: "first, corrected",
      tags: ["added"],
      location: "47.2,10.1",
    });
    const md = dayFile(a.filepath);
    expect(md).toMatch(/tags: \[journal, mine, added\]/);
    expect(md).toContain("location: 47.2,10.1");
    expect(findPendingEntry(md, a.id)?.text).toBe("first, corrected");
  });
  it("leaves tags and location alone when none are given", async () => {
    const a = await saveRawJournalEntry({ ...BASE, text: "first", tags: ["mine"] });
    await editRawJournalEntry({ date: DAY, id: a.id, text: "changed" });
    expect(dayFile(a.filepath)).toMatch(/tags: \[journal, mine\]/);
    expect(dayFile(a.filepath)).not.toContain("location:");
  });
});

describe("finishAllPendingJournalEntries", () => {
  async function threePending() {
    const ids: string[] = [];
    let filepath = "";
    for (const text of ["one", "two", "three"]) {
      const s = await saveRawJournalEntry({ ...BASE, text });
      ids.push(s.id);
      filepath = s.filepath;
    }
    return { ids, filepath };
  }
  const echo = (input: { transcript: string }) => ({
    markdown: ENRICHED(`Done ${input.transcript}`, "journal"),
    model: "m",
  });

  it("enriches every pending entry, in order, and returns the whole day file", async () => {
    const { filepath } = await threePending();
    enrichJournalMock.mockImplementation(async (i: { transcript: string }) => echo(i));
    const out = await finishAllPendingJournalEntries({ filepath });
    expect(out.kind).toBe("updated");
    const md = dayFile(filepath);
    expect(md).not.toContain("carnet:pending");
    expect(md.indexOf("# Done one")).toBeLessThan(md.indexOf("# Done two"));
    expect(md.indexOf("# Done two")).toBeLessThan(md.indexOf("# Done three"));
    expect(out).toMatchObject({ kind: "updated", markdown: md });
    expect(enrichJournalMock).toHaveBeenCalledTimes(3);
  });

  it("leaves enriched entries and the rest of the day exactly as they were", async () => {
    await appendJournal(DAY, ENRICHED("Kicked off the day"));
    const s = await saveRawJournalEntry({ ...BASE, text: "later" });
    enrichJournalMock.mockImplementation(async (i: { transcript: string }) => echo(i));
    await finishAllPendingJournalEntries({ filepath: s.filepath });
    const md = dayFile(s.filepath);
    expect(md).toContain("# Kicked off the day");
    expect(md).toContain("- kicked off the day");
    expect(enrichJournalMock).toHaveBeenCalledTimes(1);
  });

  it("stops at the first failure; with nothing landed that is a failure", async () => {
    const { filepath } = await threePending();
    const before = dayFile(filepath);
    enrichJournalMock.mockRejectedValue(new Error("network down"));
    const out = await finishAllPendingJournalEntries({ filepath });
    expect(out).toEqual({ kind: "failed", reason: "network down" });
    expect(enrichJournalMock).toHaveBeenCalledTimes(1);
    expect(dayFile(filepath)).toBe(before);
  });

  it("keeps entries that landed before a later one failed, and reports why", async () => {
    const { filepath } = await threePending();
    enrichJournalMock
      .mockImplementationOnce(async (i: { transcript: string }) => echo(i))
      .mockRejectedValueOnce(new Error("went offline"));
    const out = await finishAllPendingJournalEntries({ filepath });
    expect(out).toMatchObject({ kind: "updated", reason: "went offline" });
    const md = dayFile(filepath);
    expect(md).toContain("# Done one");
    expect(listPendingEntryIds(md)).toHaveLength(2); // two and three still pending
  });

  it("skips an entry that vanished and carries on with the rest", async () => {
    const { ids, filepath } = await threePending();
    enrichJournalMock.mockImplementation(async (i: { transcript: string }) => {
      if (i.transcript === "one") {
        // The user deletes entry two while entry one is being enriched.
        const md = dayFile(filepath).replace(
          new RegExp(`<!-- carnet:pending id=${ids[1]} -->[\\s\\S]*?<!-- /carnet:pending id=${ids[1]} -->`),
          "",
        );
        _files.set(filepath, { content: md });
      }
      return echo(i);
    });
    const out = await finishAllPendingJournalEntries({ filepath });
    expect(out.kind).toBe("updated");
    const md = dayFile(filepath);
    expect(md).toContain("# Done one");
    expect(md).not.toContain("# Done two");
    expect(md).toContain("# Done three");
  });

  it("fails clearly for a file that is not a day file", async () => {
    expect(await finishAllPendingJournalEntries({ filepath: "file:///v/Ideas/x.md" })).toEqual({
      kind: "failed",
      reason: "This is not a Journal day file.",
    });
  });

  it("fails clearly when there is nothing waiting", async () => {
    const { filepath } = await threePending();
    enrichJournalMock.mockImplementation(async (i: { transcript: string }) => echo(i));
    await finishAllPendingJournalEntries({ filepath });
    enrichJournalMock.mockClear();
    const again = await finishAllPendingJournalEntries({ filepath });
    expect(again).toEqual({
      kind: "failed",
      reason: "This day has no entries waiting for enrichment.",
    });
    expect(enrichJournalMock).not.toHaveBeenCalled();
  });
});

describe("shouldApply — abandoning an enrichment", () => {
  it("discards the reply and leaves the file untouched when the caller withdrew", async () => {
    const a = await saveRawJournalEntry({ ...BASE, text: "first" });
    const before = dayFile(a.filepath);
    let withdrawn = false;
    enrichJournalMock.mockImplementationOnce(async () => {
      withdrawn = true; // the user tapped Edit while the model was thinking
      return { markdown: ENRICHED("First"), model: "m" };
    });
    const out = await enrichPendingJournalEntry({
      date: DAY,
      id: a.id,
      shouldApply: () => !withdrawn,
    });
    expect(out).toEqual({ kind: "cancelled" });
    expect(dayFile(a.filepath)).toBe(before);
    // The entry is still pending, so the edit-and-resubmit can rewrite it.
    expect(listPendingEntryIds(dayFile(a.filepath))).toEqual([a.id]);
  });

  it("applies the reply when the caller has not withdrawn", async () => {
    const a = await saveRawJournalEntry({ ...BASE, text: "first" });
    const out = await enrichPendingJournalEntry({ date: DAY, id: a.id, shouldApply: () => true });
    expect(out.kind).toBe("updated");
  });

  it("is passed through finishJournalEntry", async () => {
    const a = await saveRawJournalEntry({ ...BASE, text: "first" });
    const out = await finishJournalEntry({ date: DAY, id: a.id, shouldApply: () => false });
    expect(out).toEqual({ kind: "cancelled" });
  });
});
