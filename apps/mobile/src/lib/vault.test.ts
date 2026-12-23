import { beforeEach, describe, expect, it, vi } from "vitest";

// ── Mocks ─────────────────────────────────────────────────────────────────────
// vault.ts reads notes through ./writer (native: expo-file-system) and caches
// through AsyncStorage (native). Replace both with in-memory fakes so the index
// logic is exercised in plain Node. ./frontmatter is pure and used for real.

interface FakeNote {
  uri: string;
  name: string;
  subdir: "Ideas" | "Journal" | "People" | "Notes";
}

const _notes: Map<string, string> = new Map(); // uri -> markdown
let _listRefs: FakeNote[] = [];
const _unreadable: Set<string> = new Set();

vi.mock("./writer", () => ({
  listNoteFiles: vi.fn(async () => _listRefs),
  listNoteFilesInRoot: vi.fn(async () => _listRefs),
  readNote: vi.fn(async (uri: string) => {
    if (_unreadable.has(uri)) throw new Error(`unreadable: ${uri}`);
    const md = _notes.get(uri);
    if (md === undefined) throw new Error(`not found: ${uri}`);
    return md;
  }),
}));

vi.mock("./settings", () => ({
  getSettings: vi.fn(async () => ({ captureFolderPath: "file:///v" })),
}));

const _store: Map<string, string> = new Map();
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: vi.fn(async (k: string) => _store.get(k) ?? null),
    setItem: vi.fn(async (k: string, v: string) => {
      _store.set(k, v);
    }),
    removeItem: vi.fn(async (k: string) => {
      _store.delete(k);
    }),
  },
}));

import {
  buildNoteIndex,
  getNoteIndex,
  refreshNoteIndex,
  buildTagIndex,
  getAllTodos,
  getTagIndex,
  inferNoteMode,
  invalidateTagIndex,
  loadCachedNoteIndex,
  loadCachedTagIndex,
  notesForTag,
  readNoteBodies,
  refreshTagIndex,
  suggestTags,
  synthesizeEntry,
  tagsForNote,
  upsertNoteInIndex,
  scanPossibleSafStaleTails,
  type NoteIndex,
  type TagIndex,
} from "./vault";
import { listNoteFiles, listNoteFilesInRoot, readNote } from "./writer";
import { getSettings } from "./settings";
import { noteIndexKey } from "./vaultStorageKeys";
import { resolveContextRoot } from "./vaultRoot";

// ── Helpers ───────────────────────────────────────────────────────────────────

function addNote(uri: string, subdir: FakeNote["subdir"], markdown: string): void {
  _notes.set(uri, markdown);
  _listRefs.push({ uri, name: uri.split("/").pop()!, subdir });
}

function reset(): void {
  _notes.clear();
  _store.clear();
  _unreadable.clear();
  _listRefs = [];
  vi.clearAllMocks();
  vi.mocked(getSettings).mockResolvedValue({ captureFolderPath: "file:///v" } as Awaited<ReturnType<typeof getSettings>>);
}

beforeEach(reset);

// ── buildNoteIndex titles ─────────────────────────────────────────────────────

describe("buildNoteIndex titles", () => {
  it("derives the title from the body, not the frontmatter delimiter", async () => {
    // A save-first raw note: frontmatter but no H1. The regression this
    // guards: deriveTitle on the FULL file falls back to its first line,
    // which is the literal "---" delimiter.
    addNote(
      "file:///v/Ideas/raw.md",
      "Ideas",
      "---\ncreated: 2026-07-08T00:00:00.000Z\nstatus: pending-enrich\ntags: [qa-test]\n---\ndraft survival test\n",
    );
    const index = await buildNoteIndex();
    expect(index.notes[0].title).toBe("draft survival test");
    expect(index.notes[0].status).toBe("pending-enrich");
  });

  it("prefers the H1 when present", async () => {
    addNote("file:///v/Ideas/h1.md", "Ideas", "---\ntags: [x]\n---\n# Real Title\n\nbody\n");
    const index = await buildNoteIndex();
    expect(index.notes[0].title).toBe("Real Title");
  });

  it("falls back to the filename when the body is empty", async () => {
    addNote("file:///v/Ideas/empty-note.md", "Ideas", "---\ncreated: x\n---\n");
    const index = await buildNoteIndex();
    expect(index.notes[0].title.length).toBeGreaterThan(0);
    expect(index.notes[0].title).not.toBe("---");
  });

  it("strips embed markdown from excerpts, keeping link labels", async () => {
    addNote(
      "file:///v/Ideas/photo-first.md",
      "Ideas",
      "---\ncreated: x\n---\n# Jack's Baseball Team\n\n![](../Photos/pxl-1.jpg) Jack made the team. See [the roster](https://example.com/roster).\n",
    );
    const index = await buildNoteIndex();
    expect(index.notes[0].excerpt).toBe(
      "Jack made the team. See the roster.",
    );
  });
});

describe("scanPossibleSafStaleTails", () => {
  it("returns only conservative candidates and skips unreadable notes", async () => {
    addNote(
      "file:///v/Ideas/candidate.md",
      "Ideas",
      "# Candidate\n\nThe old line ends in a distinctive leftover fragment\nShort replacement\ndistinctive leftover fragment",
    );
    addNote(
      "file:///v/Notes/ordinary.md",
      "Notes",
      "# Ordinary\n\nA normal note ending with a newline.\n",
    );
    addNote("file:///v/Ideas/unreadable.md", "Ideas", "ignored");
    _unreadable.add("file:///v/Ideas/unreadable.md");

    const result = await scanPossibleSafStaleTails();

    expect(result).toEqual({
      candidates: [
        {
          uri: "file:///v/Ideas/candidate.md",
          name: "candidate.md",
          subdir: "Ideas",
        },
      ],
      scanned: 3,
      unreadable: 1,
    });
    expect(readNote).toHaveBeenCalledTimes(3);
  });
});

// ── buildNoteIndex todos ──────────────────────────────────────────────────────

describe("buildNoteIndex todos", () => {
  it("populates todos from checklist lines in the body", async () => {
    addNote(
      "file:///v/Ideas/todo.md",
      "Ideas",
      "---\ntags: [x]\n---\n# T\n\n- [ ] buy milk\n- [x] done thing\n",
    );
    const index = await buildNoteIndex();
    expect(index.notes[0].todos).toEqual([
      { text: "buy milk", checked: false },
      { text: "done thing", checked: true },
    ]);
  });

  it("omits the todos key entirely when there are no checklist lines (not an empty array)", async () => {
    addNote(
      "file:///v/Ideas/plain.md",
      "Ideas",
      "---\ntags: [x]\n---\n# T\n\nno checklist here\n",
    );
    const index = await buildNoteIndex();
    expect(index.notes[0]).not.toHaveProperty("todos");
  });
});

// ── buildTagIndex ─────────────────────────────────────────────────────────────

describe("buildTagIndex", () => {
  it("counts each tag once per note across the vault", async () => {
    addNote("file:///v/Ideas/a.md", "Ideas", "---\ntags: [work, idea]\n---\n# A\n");
    addNote("file:///v/Ideas/b.md", "Ideas", "---\ntags: [work]\n---\n# B\n");
    addNote("file:///v/Journal/c.md", "Journal", "---\ntags:\n  - idea\n---\n# C\n");

    const index = await buildTagIndex();
    const byTag = Object.fromEntries(index.tags.map((t) => [t.tag, t.count]));
    expect(byTag).toEqual({ work: 2, idea: 2 });
  });

  it("sorts by count desc, then tag asc", async () => {
    addNote("file:///v/Ideas/a.md", "Ideas", "---\ntags: [zebra, alpha, common]\n---\n");
    addNote("file:///v/Ideas/b.md", "Ideas", "---\ntags: [common]\n---\n");
    const index = await buildTagIndex();
    expect(index.tags.map((t) => t.tag)).toEqual(["common", "alpha", "zebra"]);
  });

  it("normalizes tags before counting (case/space folded together)", async () => {
    addNote("file:///v/Ideas/a.md", "Ideas", "---\ntags: ['My Tag']\n---\n");
    addNote("file:///v/Ideas/b.md", "Ideas", "---\ntags: [my-tag]\n---\n");
    const index = await buildTagIndex();
    expect(index.tags).toEqual([
      { tag: "my-tag", count: 2, files: ["file:///v/Ideas/a.md", "file:///v/Ideas/b.md"] },
    ]);
  });

  it("ignores notes with no frontmatter / no tags", async () => {
    addNote("file:///v/Ideas/a.md", "Ideas", "# Just a title\n\nbody\n");
    addNote("file:///v/Ideas/b.md", "Ideas", "---\nkind: idea\n---\n# B\n");
    const index = await buildTagIndex();
    expect(index.tags).toEqual([]);
  });

  it("skips unreadable notes instead of failing the whole scan", async () => {
    addNote("file:///v/Ideas/ok.md", "Ideas", "---\ntags: [keep]\n---\n");
    addNote("file:///v/Ideas/gone.md", "Ideas", "---\ntags: [lost]\n---\n");
    _unreadable.add("file:///v/Ideas/gone.md");

    const index = await buildTagIndex();
    expect(index.tags.map((t) => t.tag)).toEqual(["keep"]);
  });

  it("records the carrying note URIs per tag", async () => {
    addNote("file:///v/Ideas/a.md", "Ideas", "---\ntags: [shared]\n---\n");
    addNote("file:///v/People/b.md", "People", "---\ntags: [shared]\n---\n");
    const index = await buildTagIndex();
    expect(index.tags[0].files.sort()).toEqual([
      "file:///v/Ideas/a.md",
      "file:///v/People/b.md",
    ]);
  });

  it("reads every note even when the count exceeds the concurrency limit", async () => {
    for (let i = 0; i < 25; i++) {
      addNote(`file:///v/Ideas/n${i}.md`, "Ideas", `---\ntags: [t${i % 3}]\n---\n`);
    }
    const index = await buildTagIndex();
    expect(readNote).toHaveBeenCalledTimes(25);
    const total = index.tags.reduce((sum, t) => sum + t.count, 0);
    expect(total).toBe(25);
  });

  it("returns an empty index for an empty vault", async () => {
    const index = await buildTagIndex();
    expect(index.tags).toEqual([]);
    expect(listNoteFiles).toHaveBeenCalledOnce();
  });
});

// ── caching ───────────────────────────────────────────────────────────────────

describe("tag index cache", () => {
  it("loadCachedTagIndex returns null before any build", async () => {
    expect(await loadCachedTagIndex()).toBeNull();
  });

  it("refreshTagIndex persists and is read back by loadCachedTagIndex", async () => {
    addNote("file:///v/Ideas/a.md", "Ideas", "---\ntags: [work]\n---\n");
    const built = await refreshTagIndex();
    const cached = await loadCachedTagIndex();
    expect(cached).toEqual(built);
    expect(cached!.tags[0].tag).toBe("work");
  });

  it("getTagIndex builds + caches on a cold miss, then serves the cache", async () => {
    addNote("file:///v/Ideas/a.md", "Ideas", "---\ntags: [work]\n---\n");
    const first = await getTagIndex();
    expect(listNoteFilesInRoot).toHaveBeenCalledOnce();

    // Second call should hit the cache — no further vault scan.
    const second = await getTagIndex();
    expect(listNoteFilesInRoot).toHaveBeenCalledOnce();
    expect(second).toEqual(first);
  });

  it("loadCachedTagIndex tolerates corrupt cache JSON", async () => {
    _store.set("carnet:tagindex:v1", "{not json");
    expect(await loadCachedTagIndex()).toBeNull();
  });

  it("invalidateTagIndex drops the cache so the next read rebuilds", async () => {
    addNote("file:///v/Ideas/a.md", "Ideas", "---\ntags: [work]\n---\n");
    await refreshTagIndex();
    expect(await loadCachedTagIndex()).not.toBeNull();

    await invalidateTagIndex();
    expect(await loadCachedTagIndex()).toBeNull();
  });
});

// ── suggestTags ───────────────────────────────────────────────────────────────

describe("suggestTags", () => {
  const index: TagIndex = {
    builtAt: 0,
    tags: [
      { tag: "work", count: 5, files: [] },
      { tag: "workout", count: 3, files: [] },
      { tag: "homework", count: 2, files: [] },
      { tag: "idea", count: 1, files: [] },
    ],
  };

  it("returns most-used tags for an empty query", () => {
    expect(suggestTags(index, "", 2)).toEqual(["work", "workout"]);
  });

  it("prefix matches rank ahead of substring matches", () => {
    expect(suggestTags(index, "work")).toEqual(["work", "workout", "homework"]);
  });

  it("normalizes the query before matching", () => {
    expect(suggestTags(index, "  WORK ")).toEqual(["work", "workout", "homework"]);
  });

  it("respects the limit", () => {
    expect(suggestTags(index, "work", 1)).toEqual(["work"]);
  });

  it("returns [] when nothing matches", () => {
    expect(suggestTags(index, "zzz")).toEqual([]);
  });
});

// ── tagsForNote ───────────────────────────────────────────────────────────────

describe("tagsForNote", () => {
  it("returns distinct normalized tags for a note", () => {
    expect(tagsForNote("---\ntags: ['My Tag', my-tag, Work]\n---\n# T\n")).toEqual([
      "my-tag",
      "work",
    ]);
  });

  it("returns [] for a note with no tags", () => {
    expect(tagsForNote("# Just prose\n")).toEqual([]);
  });
});

// ── inferNoteMode ─────────────────────────────────────────────────────────────

describe("inferNoteMode", () => {
  it("maps file:// subdirs to capture modes", () => {
    expect(inferNoteMode("file:///v/Ideas/a.md")).toBe("idea");
    expect(inferNoteMode("file:///v/Journal/2026-05-16.md")).toBe("journal");
    expect(inferNoteMode("file:///v/People/Jane-Doe.md")).toBe("person");
  });

  it("decodes SAF document URIs before matching the subdir", () => {
    const saf =
      "content://com.android.externalstorage.documents/tree/primary%3ACarnet/document/primary%3ACarnet%2FJournal%2F2026-05-16.md";
    expect(inferNoteMode(saf)).toBe("journal");
  });

  it("defaults to idea for an unrecognized location", () => {
    expect(inferNoteMode("file:///v/Misc/x.md")).toBe("idea");
  });

  it("matches the immediate parent dir, not any path segment", () => {
    // Vault rooted under a folder named "Journal" must not misclassify Ideas.
    expect(inferNoteMode("file:///storage/Journal/carnet/Ideas/note.md")).toBe("idea");
    expect(inferNoteMode("file:///mnt/People/vault/Journal/2026-01-01.md")).toBe("journal");
  });
});

// subdirForUri now lives in noteSubdirs.ts, tested in noteSubdirs.test.ts —
// vault.ts only re-exports it for existing callers.

// ── synthesizeEntry ───────────────────────────────────────────────────────────

describe("synthesizeEntry", () => {
  it("derives title from the H1, mode from the subdir, date from frontmatter", () => {
    const md = "---\ncreated: 2026-05-08\n---\n# My Idea\n\nbody\n";
    const entry = synthesizeEntry("file:///v/Ideas/my-idea.md", md);
    expect(entry).toEqual({
      id: "vault:file:///v/Ideas/my-idea.md",
      mode: "idea",
      title: "My Idea",
      filepath: "file:///v/Ideas/my-idea.md",
      createdAt: Date.parse("2026-05-08"),
    });
  });

  it("falls back to the filename title and createdAt 0 for an empty note", () => {
    const entry = synthesizeEntry("file:///v/Journal/2026-05-16.md", "");
    expect(entry.title).toBe("2026-05-16");
    expect(entry.mode).toBe("journal");
    expect(entry.createdAt).toBe(0);
  });

  it("uses an unknown id no recents helper will match (no history corruption)", () => {
    const entry = synthesizeEntry("file:///v/Ideas/a.md", "# A\n");
    expect(entry.id.startsWith("vault:")).toBe(true);
  });
});

// ── notesForTag ───────────────────────────────────────────────────────────────

describe("notesForTag", () => {
  it("resolves a tag's notes into entries, newest first", async () => {
    addNote("file:///v/Ideas/a.md", "Ideas", "---\ncreated: 2026-01-01\ntags: [work]\n---\n# A\n");
    addNote("file:///v/Ideas/b.md", "Ideas", "---\ncreated: 2026-03-01\ntags: [work]\n---\n# B\n");
    const index = await buildTagIndex();

    const notes = await notesForTag(index, "work");
    expect(notes.map((n) => n.title)).toEqual(["B", "A"]); // 2026-03 before 2026-01
  });

  it("normalizes the tag argument", async () => {
    addNote("file:///v/Ideas/a.md", "Ideas", "---\ntags: [my-tag]\n---\n# A\n");
    const index = await buildTagIndex();
    expect(await notesForTag(index, "My Tag")).toHaveLength(1);
  });

  it("returns [] for an unknown tag", async () => {
    const index = await buildTagIndex();
    expect(await notesForTag(index, "nope")).toEqual([]);
  });

  it("skips notes that became unreadable after indexing", async () => {
    addNote("file:///v/Ideas/a.md", "Ideas", "---\ntags: [x]\n---\n# A\n");
    addNote("file:///v/Ideas/b.md", "Ideas", "---\ntags: [x]\n---\n# B\n");
    const index = await buildTagIndex();
    _unreadable.add("file:///v/Ideas/b.md");

    const notes = await notesForTag(index, "x");
    expect(notes.map((n) => n.title)).toEqual(["A"]);
  });
});

// ── upsertNoteInIndex + todos ─────────────────────────────────────────────────

describe("upsertNoteInIndex picks up todos with no extra wiring", () => {
  it("reflects a note's new checklist lines on an incremental upsert, without a full rescan", async () => {
    addNote("file:///v/Ideas/a.md", "Ideas", "---\ntags: [x]\n---\n# A\n\nno checklist yet\n");
    await refreshTagIndex(); // builds + persists the note index cache
    const before = await loadCachedNoteIndex();
    expect(before!.notes[0].todos).toBeUndefined();
    expect(listNoteFilesInRoot).toHaveBeenCalledOnce();

    await upsertNoteInIndex(
      "file:///v/Ideas/a.md",
      "---\ntags: [x]\n---\n# A\n\n- [ ] new task\n",
    );

    const after = await loadCachedNoteIndex();
    expect(after!.notes[0].todos).toEqual([{ text: "new task", checked: false }]);
    // Still just the one vault scan (from refreshTagIndex) — upsert never rescans.
    expect(listNoteFilesInRoot).toHaveBeenCalledOnce();
  });

  it("records a Notes/ note under its real subdir, so it survives the next rebuild", async () => {
    // The upsert path used to derive the subdir from the note's MODE, and
    // subdirForMode only knows Journal/People/Ideas — so a saved synthesis
    // note in Notes/ landed as "Ideas". A full rebuild takes the subdir from
    // the NoteFileRef instead and records "Notes", so the same note's subdir
    // flipped on the next pull-to-refresh, changing its TodosScreen label and
    // whether searchNotes' subdir filter matched it. The uri is authoritative
    // here, which is exactly what subdirForUri exists for.
    addNote("file:///v/Ideas/a.md", "Ideas", "---\ntags: [x]\n---\n# A\n\nbody\n");
    await refreshTagIndex(); // builds + persists the note index cache

    await upsertNoteInIndex(
      "file:///v/Notes/what-did-i-write.md",
      "---\ncreated: 2026-09-08\ntags: [synthesis]\n---\n# What did I write\n\nYou wrote about it.\n",
    );

    const after = await loadCachedNoteIndex();
    const entry = after!.notes.find((n) => n.uri === "file:///v/Notes/what-did-i-write.md");
    expect(entry?.subdir).toBe("Notes");
  });
});

// ── getAllTodos ───────────────────────────────────────────────────────────────

describe("getAllTodos", () => {
  it("flattens every note's todos, newest-note-first, ties broken by note title", () => {
    const index: NoteIndex = {
      builtAt: 0,
      notes: [
        {
          uri: "file:///v/Ideas/b.md",
          subdir: "Ideas",
          title: "B Note",
          createdOrDate: 100,
          tags: [],
          mode: "idea",
          excerpt: "",
          todos: [{ text: "t1", checked: false }],
        },
        {
          uri: "file:///v/Ideas/a.md",
          subdir: "Ideas",
          title: "A Note",
          createdOrDate: 100,
          tags: [],
          mode: "idea",
          excerpt: "",
          todos: [{ text: "t2", checked: true }],
        },
        {
          uri: "file:///v/Journal/c.md",
          subdir: "Journal",
          title: "C Note",
          createdOrDate: 200,
          tags: [],
          mode: "journal",
          excerpt: "",
          todos: [
            { text: "t3", checked: false },
            { text: "t4", checked: false },
          ],
        },
        {
          uri: "file:///v/Ideas/d.md",
          subdir: "Ideas",
          title: "D Note",
          createdOrDate: 50,
          tags: [],
          mode: "idea",
          excerpt: "",
          // no `todos` key at all — must contribute nothing, not throw.
        },
      ],
    };

    expect(getAllTodos(index)).toEqual([
      { text: "t3", checked: false, uri: "file:///v/Journal/c.md", noteTitle: "C Note", subdir: "Journal", mode: "journal", createdOrDate: 200, ordinal: 0 },
      { text: "t4", checked: false, uri: "file:///v/Journal/c.md", noteTitle: "C Note", subdir: "Journal", mode: "journal", createdOrDate: 200, ordinal: 1 },
      { text: "t2", checked: true, uri: "file:///v/Ideas/a.md", noteTitle: "A Note", subdir: "Ideas", mode: "idea", createdOrDate: 100, ordinal: 0 },
      { text: "t1", checked: false, uri: "file:///v/Ideas/b.md", noteTitle: "B Note", subdir: "Ideas", mode: "idea", createdOrDate: 100, ordinal: 0 },
    ]);
  });

  it("getAllTodos > assigns ordinal by position within each note's own todos array", () => {
    const index: NoteIndex = {
      builtAt: 1,
      notes: [
        {
          uri: "file:///v/Ideas/dup.md",
          subdir: "Ideas",
          title: "Dup Note",
          createdOrDate: 100,
          tags: [],
          mode: "idea",
          excerpt: "",
          todos: [
            { text: "same text", checked: false },
            { text: "same text", checked: false },
          ],
        },
      ],
    };

    const todos = getAllTodos(index);
    expect(todos.map((t) => t.ordinal)).toEqual([0, 1]);
    // Ordinal is what makes these two otherwise-identical rows addressable
    // independently (e.g. TodosScreen's flipInIndex) without touching text.
    expect(todos[0].text).toBe(todos[1].text);
  });

  it("returns [] and doesn't throw for an index with no todos at all", () => {
    const index: NoteIndex = {
      builtAt: 0,
      notes: [
        {
          uri: "file:///v/Ideas/a.md",
          subdir: "Ideas",
          title: "A",
          createdOrDate: 1,
          tags: [],
          mode: "idea",
          excerpt: "",
        },
      ],
    };
    expect(() => getAllTodos(index)).not.toThrow();
    expect(getAllTodos(index)).toEqual([]);
  });

  it("doesn't throw on a cached index loaded from a pre-todos blob (no todos key on any entry)", async () => {
    _store.set(
      noteIndexKey("default", "file:///v"),
      JSON.stringify({
        builtAt: 0,
        notes: [
          {
            uri: "file:///v/Ideas/old.md",
            subdir: "Ideas",
            title: "Old",
            createdOrDate: 1,
            tags: [],
            mode: "idea",
            excerpt: "old note",
            // pre-todos v1 blob: no `todos` key.
          },
        ],
      }),
    );
    const cached = await loadCachedNoteIndex();
    expect(() => getAllTodos(cached!)).not.toThrow();
    expect(getAllTodos(cached!)).toEqual([]);
  });
});

// ── readNoteBodies ────────────────────────────────────────────────────────────

describe("readNoteBodies", () => {
  it("returns bodies keyed by uri with frontmatter stripped", async () => {
    // Frontmatter is stripped here, not by the caller: buildRetrospectivePrompt
    // renders `note.body` verbatim, and PER_NOTE_CHARS is a tight budget that
    // must not be spent on YAML the model has no use for.
    addNote(
      "file:///v/Ideas/a.md",
      "Ideas",
      "---\ncreated: 2026-01-01\ntags: [x]\n---\n# A\n\nbody of a\n",
    );
    addNote("file:///v/Ideas/b.md", "Ideas", "no frontmatter here\n");

    const bodies = await readNoteBodies([
      "file:///v/Ideas/a.md",
      "file:///v/Ideas/b.md",
    ]);

    expect(bodies.get("file:///v/Ideas/a.md")).toBe("# A\n\nbody of a\n");
    expect(bodies.get("file:///v/Ideas/a.md")).not.toContain("tags: [x]");
    expect(bodies.get("file:///v/Ideas/b.md")).toBe("no frontmatter here\n");
  });

  it("skips unreadable notes instead of rejecting, like buildNoteIndex", async () => {
    // A note deleted mid-scan or with permission revoked must not sink the
    // whole retrospective read — packBodies already treats an absent uri as
    // "not selected".
    addNote("file:///v/Ideas/ok.md", "Ideas", "readable\n");
    addNote("file:///v/Ideas/gone.md", "Ideas", "unreadable\n");
    _unreadable.add("file:///v/Ideas/gone.md");

    const bodies = await readNoteBodies([
      "file:///v/Ideas/ok.md",
      "file:///v/Ideas/gone.md",
    ]);

    expect(bodies.get("file:///v/Ideas/ok.md")).toBe("readable\n");
    expect(bodies.has("file:///v/Ideas/gone.md")).toBe(false);
    expect(bodies.size).toBe(1);
  });

  it("starts no new reads once the signal aborts", async () => {
    for (let i = 0; i < 40; i += 1) {
      addNote(`file:///v/Ideas/n${i}.md`, "Ideas", `body ${i}\n`);
    }
    const uris = Array.from({ length: 40 }, (_, i) => `file:///v/Ideas/n${i}.md`);
    const controller = new AbortController();
    controller.abort();

    const bodies = await readNoteBodies(uris, controller.signal);

    expect(bodies.size).toBe(0);
    expect(vi.mocked(readNote)).not.toHaveBeenCalled();
  });
});

describe("profile-scoped note-index cache", () => {
  it("reads the active profile's cache and never treats v1 as another profile's data", async () => {
    const personal: NoteIndex = { builtAt: 1, notes: [] };
    const work: NoteIndex = { builtAt: 2, notes: [] };
    _store.set("carnet:noteindex:v2:default", JSON.stringify(personal));
    _store.set(noteIndexKey("work", "file:///work"), JSON.stringify(work));
    _store.set("carnet:noteindex:v1", JSON.stringify({ builtAt: 0, notes: [{ uri: "legacy" }] }));
    vi.mocked(getSettings).mockResolvedValue({
      captureFolderPath: "file:///work",
      vaultProfiles: [
        { id: "default", name: "Personal", rootUri: "file:///personal", createdAt: 0 },
        { id: "work", name: "Work", rootUri: "file:///work", createdAt: 1 },
      ],
      activeVaultProfileId: "work",
    } as Awaited<ReturnType<typeof getSettings>>);

    expect(await loadCachedNoteIndex()).toEqual(work);
    expect(_store.get(noteIndexKey("work", "file:///work"))).toBe(JSON.stringify(work));
  });
});

// ── Notes/ → note (note capture mode) ────────────────────────────────────────

describe("inferNoteMode — Notes/", () => {
  it("maps a Notes/ uri (file:// or SAF) to the note mode", () => {
    expect(inferNoteMode("file:///v/Notes/weekend-errands.md")).toBe("note");
    const saf =
      "content://com.android.externalstorage.documents/tree/primary%3ACarnet/document/primary%3ACarnet%2FNotes%2Fweekend-errands.md";
    expect(inferNoteMode(saf)).toBe("note");
  });

  it("reports a saved answer in Notes/ as note too — only frontmatter tells them apart", () => {
    // Why Task 7 gates Re-enrich on isSynthesisNote(body), not on mode.
    const md = '---\ncreated: 2026-09-13\ntags: [synthesis]\nquestion: "q"\n---\n# q\n';
    expect(synthesizeEntry("file:///v/Notes/q.md", md).mode).toBe("note");
  });

  it("indexes a Notes/ note with mode note, its real subdir, and its todos", async () => {
    addNote("file:///v/Ideas/a.md", "Ideas", "---\ntags: [x]\n---\n# A\n\nbody\n");
    await refreshTagIndex(); // builds + persists the note index cache
    await upsertNoteInIndex(
      "file:///v/Notes/weekend-errands.md",
      "---\ncreated: 2026-09-27\ntags: [note, errands]\n---\n# Weekend errands\n\n- [ ] call the dentist\n",
    );
    const after = await loadCachedNoteIndex();
    const entry = after!.notes.find((n) => n.uri === "file:///v/Notes/weekend-errands.md");
    expect(entry?.mode).toBe("note");
    expect(entry?.subdir).toBe("Notes");
    expect(entry?.todos).toEqual([{ text: "call the dentist", checked: false }]);
  });
});

describe("same-profile root-scoped note index", () => {
  const root = (uri: string) => resolveContextRoot({ profileId: "default", rootUri: uri });
  const activate = (uri: string) => vi.mocked(getSettings).mockResolvedValue({
    captureFolderPath: uri,
  } as Awaited<ReturnType<typeof getSettings>>);

  it("ignores old root-unknown caches rather than showing their tasks in the selected folder", async () => {
    _store.set("carnet:noteindex:v1", JSON.stringify({ builtAt: 1, notes: [{ uri: "old" }] }));
    _store.set("carnet:noteindex:v2:default", JSON.stringify({ builtAt: 1, notes: [{ uri: "old" }] }));
    expect(await loadCachedNoteIndex()).toBeNull();
  });

  it("immediately replaces A tasks with empty B and preserves A's own cache on return", async () => {
    addNote("file:///a/Notes/tasks.md", "Notes", "# A\n- [ ] A task\n");
    activate("file:///a");
    const a = await getNoteIndex();
    _listRefs = [];
    activate("file:///b");
    expect(await loadCachedNoteIndex()).toBeNull();
    expect(getAllTodos(await getNoteIndex())).toEqual([]);
    expect(await getNoteIndex("default", root("file:///a"))).toEqual(a);
    activate("file:///a");
    expect(await getNoteIndex()).toEqual(a);
  });

  it("a delayed A scan and concurrent A upsert cannot merge into or overwrite B", async () => {
    const aRoot = root("file:///a");
    const bRoot = root("file:///b");
    _store.set(noteIndexKey("default", aRoot.uri), JSON.stringify({ builtAt: 1, notes: [] }));
    let release!: (refs: FakeNote[]) => void;
    vi.mocked(listNoteFilesInRoot).mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
    const aScan = refreshNoteIndex("default", aRoot);
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    await upsertNoteInIndex("file:///a/Notes/new.md", "# New\n- [ ] A only\n", "default", aRoot);
    activate("file:///b");
    const b = await refreshNoteIndex("default", bRoot);
    expect(b.notes).toEqual([]);
    release([]);
    await aScan;
    expect(await loadCachedNoteIndex()).toEqual(b);
    expect(getAllTodos((await loadCachedNoteIndex("default", aRoot))!).map((todo) => todo.text)).toEqual(["A only"]);
    // A delayed capture with only its profile id must not add its old URI to B.
    await upsertNoteInIndex("file:///a/Notes/late.md", "- [ ] stale\n", "default");
    expect(await loadCachedNoteIndex()).toEqual(b);
  });

  it("a write during the very first scan (no cache yet) survives that scan", async () => {
    const root = { uri: "file:///first", fs: {} } as never;
    const uri = "file:///first/Ideas/a.md";
    _listRefs = [{ uri, name: "a.md", subdir: "Ideas" }];
    _notes.set(uri, "---\nstatus: pending-enrich\n---\n# A\n");
    let release!: () => void;
    vi.mocked(readNote).mockImplementationOnce(async () => {
      const before = _notes.get(uri)!;
      await new Promise<void>((r) => { release = r; });
      return before;
    });
    const scan = refreshNoteIndex("first", root);
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    expect(await upsertNoteInIndex(uri, "# A\n\nenriched\n", "first", root)).toBe(true);
    release();
    expect((await scan).notes[0].status).toBeUndefined();
  });

  it("updates a root-scanned opaque SAF document while rejecting an unknown document", async () => {
    const selected = root("content://provider/tree/opaque-root");
    const member = "content://provider/document/opaque-member";
    addNote(member, "Notes", "# Before\n- [ ] original\n");
    await refreshNoteIndex("default", selected);
    await upsertNoteInIndex(member, "# After\n- [x] original\n", "default", selected);
    await upsertNoteInIndex("content://provider/document/opaque-foreign", "- [ ] foreign\n", "default", selected);
    const cached = (await loadCachedNoteIndex("default", selected))!;
    expect(cached.notes).toHaveLength(1);
    expect(cached.notes[0].title).toBe("After");
    expect(getAllTodos(cached)[0].checked).toBe(true);
  });

  it.each([
    [
      "content://provider/tree/primary%3A",
      "content://provider/tree/primary%3A/document/primary%3ANotes%2Ftask.md",
      "content://provider/tree/secondary%3A/document/secondary%3ANotes%2Ftask.md",
    ],
    ["file:///vault/B/", "file:///vault/B/Notes/task.md", "file:///vault/B2/Notes/task.md"],
    [
      "content://provider/tree/primary%3AVault/document/primary%3AVault%2FB",
      "content://provider/tree/primary%3AVault/document/primary%3AVault%2FB%2FNotes%2Ftask.md",
      "content://provider/tree/primary%3AVault/document/primary%3AVault%2FB2%2FNotes%2Ftask.md",
    ],
    [
      "content://provider/tree/primary%3AVault%2FB",
      "content://provider/tree/primary%3AVault%2FB/document/primary%3AVault%2FB%2FNotes%2Ftask.md",
      "content://provider/tree/primary%3AVault%2FB/document/primary%3AVault%2FA%2FNotes%2Ftask.md",
    ],
  ])("accepts a real child and rejects shared-prefix or tree-only membership: %s", async (rootUri, child, foreign) => {
    activate(rootUri);
    await refreshNoteIndex();
    await upsertNoteInIndex(child, "# Child\n- [ ] valid\n");
    await upsertNoteInIndex(foreign, "# Foreign\n- [ ] invalid\n");
    expect((await loadCachedNoteIndex())!.notes.map((note) => note.uri)).toEqual([child]);
  });
});

// ── legacy embed-above-frontmatter notes (v0.3.0–v0.11.0) ─────────────────────

describe("legacy embeds above frontmatter are repaired in every vault reader", () => {
  const URI = "file:///v/Ideas/legacy.md";
  const LEGACY =
    "![](../Photos/a.jpg)\n\n---\ncreated: 2026-01-01\ntags: [garden]\n---\nthe ferns need water\n";

  it("buildTagIndex sees the tags of a legacy note", async () => {
    addNote(URI, "Ideas", LEGACY);
    const index = await buildTagIndex();
    expect(index.tags.map((t) => t.tag)).toEqual(["garden"]);
  });

  it("notesForTag resolves a legacy note's created date", async () => {
    addNote(URI, "Ideas", LEGACY);
    const index = await buildTagIndex();
    const notes = await notesForTag(index, "garden");
    expect(notes[0]?.createdAt).toBe(Date.parse("2026-01-01"));
  });

  it("upsertNoteInIndex keeps a legacy note's tags and created date (no flip after a todo toggle)", async () => {
    addNote(URI, "Ideas", LEGACY);
    await refreshTagIndex(); // full rebuild: repaired
    await upsertNoteInIndex(URI, LEGACY); // incremental row rebuilt from the raw file
    const after = await loadCachedNoteIndex();
    expect(after!.notes[0].tags).toEqual(["garden"]);
    expect(after!.notes[0].createdOrDate).toBe(Date.parse("2026-01-01"));
  });

  it("readNoteBodies strips the real frontmatter of a legacy note", async () => {
    addNote(URI, "Ideas", LEGACY);
    const bodies = await readNoteBodies([URI]);
    expect(bodies.get(URI)).not.toContain("created:");
    expect(bodies.get(URI)).toContain("the ferns need water");
  });
});

// ── a journal day with raw (offline) entries ──────────────────────────────────

describe("a journal day file with entries awaiting enrichment", () => {
  const PENDING_DAY =
    "---\ndate: 2026-12-04\ntags: [journal]\n---\n\n# Morning\n\n## 14:02\n\n" +
    "<!-- carnet:pending id=k3x9a-q7w2 -->\ncall the dentist\n<!-- /carnet:pending id=k3x9a-q7w2 -->\n";
  const ENRICHED_DAY = "---\ndate: 2026-12-04\ntags: [journal]\n---\n\n# Morning\n\n## Notes\n- call the dentist\n";

  beforeEach(reset);

  it("is reported pending-enrich, so the existing Home/Search badge lights up", async () => {
    addNote("file:///v/Journal/2026-12-04.md", "Journal", PENDING_DAY);
    const index = await buildNoteIndex();
    expect(index.notes[0].status).toBe("pending-enrich");
  });

  it("keeps the marker comments out of the excerpt but still reports pending", async () => {
    addNote("file:///v/Journal/2026-12-04.md", "Journal", PENDING_DAY);
    const index = await buildNoteIndex();
    expect(index.notes[0].excerpt).not.toContain("carnet:pending");
    expect(index.notes[0].excerpt).toContain("call the dentist");
    expect(index.notes[0].status).toBe("pending-enrich");
  });

  it("carries no badge once every entry is enriched", async () => {
    addNote("file:///v/Journal/2026-12-04.md", "Journal", ENRICHED_DAY);
    const index = await buildNoteIndex();
    expect(index.notes[0].status).toBeUndefined();
  });

  it("carries no badge when the user damaged the markers (nothing left to enrich)", async () => {
    addNote(
      "file:///v/Journal/2026-12-04.md",
      "Journal",
      PENDING_DAY.replace("<!-- /carnet:pending id=k3x9a-q7w2 -->", ""),
    );
    const index = await buildNoteIndex();
    expect(index.notes[0].status).toBeUndefined();
  });

  it("an explicit frontmatter status still wins", async () => {
    addNote(
      "file:///v/Journal/2026-12-04.md",
      "Journal",
      PENDING_DAY.replace("tags: [journal]", "tags: [journal]\nstatus: archived"),
    );
    const index = await buildNoteIndex();
    expect(index.notes[0].status).toBe("archived");
  });

  it("the incremental upsert agrees with the full scan, on save and after enrichment", async () => {
    addNote("file:///v/Journal/2026-12-04.md", "Journal", ENRICHED_DAY);
    await refreshTagIndex(); // builds + persists the cache the upsert updates
    await upsertNoteInIndex("file:///v/Journal/2026-12-04.md", PENDING_DAY);
    let cached = await loadCachedNoteIndex();
    expect(cached?.notes.find((n) => n.uri.endsWith("2026-12-04.md"))?.status).toBe("pending-enrich");

    // Enrichment rewrites the day file; the same upsert must clear the badge.
    await upsertNoteInIndex("file:///v/Journal/2026-12-04.md", ENRICHED_DAY);
    cached = await loadCachedNoteIndex();
    expect(cached?.notes.find((n) => n.uri.endsWith("2026-12-04.md"))?.status).toBeUndefined();
  });
});
