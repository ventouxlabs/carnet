// @vitest-environment jsdom
//
// Open-screen refresh, end to end below the screen: the real refresh service,
// vault index, queue and writer over an in-memory file system. App.tsx runs
// refreshActiveVault() and drainQueue() on foreground; these tests call the
// same two functions while a screen stays mounted and FOCUSED (no navigation
// event) and assert that the screen follows.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PaperProvider } from "react-native-paper";
import type { ComponentType, ReactElement, ReactNode } from "react";

import { carnetLight } from "../lib/theme";

const mem = vi.hoisted(() => {
  const state = {
    files: new Map<string, string>(),
    store: new Map<string, string>(),
    secure: new Map<string, string>(),
    settings: {} as Record<string, unknown>,
    clock: 0,
    /** Set to hold every directory listing until released (a slow SAF walk). */
    listGate: null as Promise<void> | null,
    listings: 0,
    /** Set to hold every note write until released. */
    writeGate: null as Promise<void> | null,
  };
  // Patched before any import: the refresh coordinator captures Date.now once.
  const realNow = Date.now;
  Date.now = () => realNow() + state.clock;
  return state;
});

vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: async (k: string) => mem.store.get(k) ?? null,
    setItem: async (k: string, v: string) => void mem.store.set(k, v),
    removeItem: async (k: string) => void mem.store.delete(k),
  },
}));
vi.mock("expo-crypto", () => ({
  getRandomBytesAsync: async (n: number) => new Uint8Array(n).fill(7),
}));
vi.mock("expo-secure-store", () => ({
  getItemAsync: async (k: string) => mem.secure.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void mem.secure.set(k, v),
  deleteItemAsync: async (k: string) => void mem.secure.delete(k),
}));
vi.mock("expo-haptics", () => ({
  impactAsync: async () => {},
  ImpactFeedbackStyle: { Light: "light" },
}));
vi.mock("expo-file-system/legacy", () => {
  const childrenOf = (dir: string) => {
    const base = `${dir.replace(/\/$/, "")}/`;
    return [...new Set(
      [...mem.files.keys()].filter((k) => k.startsWith(base)).map((k) => k.slice(base.length).split("/")[0]),
    )];
  };
  return {
    documentDirectory: "file:///data/",
    EncodingType: { UTF8: "utf8", Base64: "base64" },
    StorageAccessFramework: {},
    getInfoAsync: async (uri: string) => {
      const file = mem.files.has(uri);
      return { exists: file || childrenOf(uri).length > 0, uri, isDirectory: !file, modificationTime: 1 };
    },
    readDirectoryAsync: async (uri: string) => {
      mem.listings += 1;
      await mem.listGate;
      return childrenOf(uri);
    },
    makeDirectoryAsync: async () => {},
    readAsStringAsync: async (uri: string) => {
      const content = mem.files.get(uri);
      if (content === undefined) throw new Error(`no such file: ${uri}`);
      return content;
    },
    writeAsStringAsync: async (uri: string, content: string) => {
      await mem.writeGate;
      mem.files.set(uri, content);
    },
    deleteAsync: async (uri: string) => void mem.files.delete(uri),
  };
});
vi.mock("../lib/settings", () => ({
  getSettings: async () => mem.settings,
  getPromptOverrides: async () => ({}),
}));
vi.mock("../lib/dispatcher", () => ({
  enrichIdea: vi.fn(async () => ({ markdown: "---\nstatus: seedling\ntags: [drained]\n---\n# Kite\n\nEnriched body\n", model: "t" })),
  enrichNote: vi.fn(),
  enrichJournal: vi.fn(),
  enrichPerson: vi.fn(),
  FALLBACK_PROVIDER_FIELD: "fallback",
  isPermanentError: () => false,
  isNotConfiguredError: () => false,
  isInsecureTransportError: () => false,
}));
vi.mock("../lib/pendingSync", () => ({
  enqueuePendingExport: async () => {},
  getPendingExportCount: async () => 0,
  subscribePendingSyncChanges: () => () => {},
}));
vi.mock("../lib/pendingSyncRunner", () => ({ drainPendingKarakeepExports: async () => {} }));
vi.mock("../voice/VoiceButton", async () => {
  const { forwardRef } = await import("react");
  return { VoiceButton: forwardRef(() => null) };
});
vi.mock("../components/PhotoAttachModal", () => ({ PhotoAttachModal: () => null }));
vi.mock("react-native-markdown-display", () => ({ default: ({ children }: { children?: string }) => children }));
vi.mock("expo-av", () => ({ Audio: { Sound: { createAsync: vi.fn() } } }));
vi.mock("expo-sharing", () => ({ isAvailableAsync: async () => false, shareAsync: vi.fn() }));
vi.mock("../lib/karakeepExport", () => ({
  pushNoteAttachments: async () => ({ error: null, imageUrlByRel: new Map(), unsupportedFilenames: [] }),
}));
vi.mock("../lib/karakeep", () => ({
  attachTags: async () => {},
  createTextBookmark: vi.fn(),
  updateTextBookmark: vi.fn(),
  KarakeepError: class KarakeepError extends Error {},
}));
vi.mock("../components/WysiwygEditor", () => ({ WysiwygEditor: () => null }));
vi.mock("../components/CardScannerModal", () => ({ CardScannerModal: () => null }));
vi.mock("../voice/VoiceReadinessBanner", () => ({ VoiceReadinessBanner: () => null }));
vi.mock("../lib/startupTiming", () => ({ reportColdStart: () => {} }));
vi.mock("@react-navigation/native", async () => {
  const { useEffect } = await import("react");
  return { useFocusEffect: (cb: () => void | (() => void)) => useEffect(() => cb(), [cb]) };
});

import CaptureScreen from "./CaptureScreen";
import HomeScreen from "./HomeScreen";
import RecentDetailScreen from "./RecentDetailScreen";
import SearchScreen from "./SearchScreen";
import TagBrowserScreen from "./TagBrowserScreen";
import TodosScreen from "./TodosScreen";
import { enrichIdea, enrichJournal } from "../lib/dispatcher";
import { saveRawJournalEntry } from "../lib/journalRawEntry";
import { createTextBookmark } from "../lib/karakeep";
import { drainQueue, enqueue, getQueueDepth } from "../lib/queue";
import { recordCapture } from "../lib/storage";
import { refreshActiveVault } from "../lib/vaultRefreshService";

const PENDING = "---\nstatus: pending-enrich\n---\n# Kite\n\nraw words\n";
const headerRights: Array<() => ReactNode> = [];

function mount(Screen: ComponentType<never>, params?: object) {
  const Any = Screen as unknown as ComponentType<Record<string, unknown>>;
  const navigation = {
    navigate: vi.fn(),
    addListener: vi.fn(() => () => {}),
    setOptions: (o: { headerRight?: () => ReactNode }) => {
      if (o.headerRight) headerRights.push(o.headerRight);
    },
  };
  return render(
    <PaperProvider theme={carnetLight}>
      <Any navigation={navigation} route={{ key: "k", name: "n", params }} />
    </PaperProvider>,
  );
}

/** What App.tsx does on AppState "active", more than one throttle window on. */
async function foregroundRefresh() {
  mem.clock += 31_000;
  await act(async () => { await refreshActiveVault(); });
}

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });

const settingsFor = (captureFolderPath: string) => ({
  captureFolderPath, llmProviders: [], activeProviderId: "omniroute",
});

let root = 0;
let dir = "";
beforeEach(() => {
  // A fresh root per test: the refresh throttle is module state, per vault.
  dir = `file:///vault${++root}`;
  mem.files.clear();
  mem.store.clear();
  mem.listGate = null;
  mem.writeGate = null;
  mem.settings = settingsFor(dir);
  headerRights.length = 0;
});
afterEach(cleanup);

describe("an open screen after a foreground vault refresh", () => {
  it("Search shows an externally added note and keeps the typed query", async () => {
    mem.files.set(`${dir}/Ideas/kite.md`, "# Kite one\n\nbody\n");
    mount(SearchScreen as never);
    await screen.findByText("Kite one");
    await settle();
    const bar = document.querySelector("input")!;
    fireEvent.change(bar, { target: { value: "kite" } });

    mem.files.set(`${dir}/Ideas/kite2.md`, "# Kite two\n\nbody\n");
    mem.files.set(`${dir}/Ideas/other.md`, "# Unrelated\n\nbody\n");
    await foregroundRefresh();

    expect(await screen.findByText("Kite two")).toBeTruthy();
    expect(screen.queryByText("Unrelated")).toBeNull();
    expect(document.querySelector("input")!.value).toBe("kite");
  });

  it("Todos shows an externally added checklist line", async () => {
    mem.files.set(`${dir}/Ideas/a.md`, "# A\n\n- [ ] first\n");
    mount(TodosScreen as never);
    await screen.findByText("first");
    await settle();
    mem.files.set(`${dir}/Ideas/a.md`, "# A\n\n- [ ] first\n- [ ] second\n");
    await foregroundRefresh();
    expect(await screen.findByText("second")).toBeTruthy();
  });

  it("Todos keeps a tapped checkbox while its write is slow, then shows the new line", async () => {
    mem.files.set(`${dir}/Ideas/a.md`, "# A\n\n- [ ] slow\n");
    mount(TodosScreen as never);
    const box = await screen.findByLabelText("Mark as done: slow");
    await settle();
    let release!: () => void;
    mem.writeGate = new Promise((r) => { release = r; });
    // The default view hides completed todos: a ticked row leaves the list.
    fireEvent.click(box);
    await waitFor(() => expect(screen.queryByLabelText("Mark as done: slow")).toBeNull());

    mem.files.set(`${dir}/Ideas/b.md`, "# B\n\n- [ ] synced in\n");
    await foregroundRefresh();
    await settle();
    expect(screen.queryByLabelText("Mark as done: slow")).toBeNull();

    await act(async () => { release(); });
    expect(await screen.findByText("synced in")).toBeTruthy();
    expect(screen.queryByLabelText("Mark as done: slow")).toBeNull();
    expect(mem.files.get(`${dir}/Ideas/a.md`)).toContain("- [x] slow");
  });

  it("Tags shows an externally added tag", async () => {
    mem.files.set(`${dir}/Ideas/a.md`, "---\ntags: [one]\n---\n# A\n");
    mount(TagBrowserScreen as never);
    await screen.findByText("#one");
    await settle();
    mem.files.set(`${dir}/Ideas/b.md`, "---\ntags: [two]\n---\n# B\n");
    await foregroundRefresh();
    expect(await screen.findByText("#two")).toBeTruthy();
  });

  it("walks the vault once per refresh, however many screens are listening", async () => {
    mem.files.set(`${dir}/Ideas/a.md`, "---\ntags: [one]\n---\n# A\n\n- [ ] first\n");
    mount(TagBrowserScreen as never);
    mount(TodosScreen as never);
    mount(SearchScreen as never);
    await screen.findByText("#one");
    await settle();
    mem.listings = 0;
    await foregroundRefresh();
    await settle();
    // One note folder exists, so one scan is one listing.
    expect(mem.listings).toBe(1);
  });

  it("never paints a finished scan of a vault that is no longer active", async () => {
    const oldDir = `${dir}-old`;
    mem.files.set(`${oldDir}/Ideas/old.md`, "# Old vault note\n");
    mem.files.set(`${dir}/Ideas/new.md`, "# New vault note\n");
    let release!: () => void;
    mem.settings = settingsFor(oldDir);
    mem.listGate = new Promise((r) => { release = r; });
    const slow = refreshActiveVault();
    await settle();
    mem.listGate = null;
    mem.settings = settingsFor(dir);
    mount(SearchScreen as never);
    await screen.findByText("New vault note");
    await act(async () => { release(); await slow; });
    await settle();
    expect(screen.queryByText("Old vault note")).toBeNull();
    expect(screen.getByText("New vault note")).toBeTruthy();
  });
});

describe("an open screen after the capture queue drains", () => {
  async function queueKite() {
    const filepath = `${dir}/Ideas/kite.md`;
    mem.files.set(filepath, PENDING);
    await recordCapture({ id: "k", mode: "idea", title: "Kite", filepath, createdAt: 1 });
    await enqueue({ mode: "idea", text: "raw words", filepath, baselineContent: PENDING });
  }
  /** The waiting count behind the header's sync dot. Read off the element: a
   * header renders outside the screen's own tree. */
  const waiting = () => {
    const header = headerRights.at(-1)?.() as ReactElement<{ children: ReactElement<{ status: { pending: number } }>[] }>;
    return header.props.children[0]?.props.status.pending;
  };

  it("Home drops the pending badge and the waiting count", async () => {
    await queueKite();
    mount(HomeScreen as never);
    await screen.findByText("raw words");
    await waitFor(() => expect(waiting()).toBe(1));
    await settle();

    await act(async () => { await drainQueue(); });

    expect(await screen.findByText("Enriched body")).toBeTruthy();
    expect(screen.queryByText("raw words")).toBeNull();
    await waitFor(() => expect(waiting()).toBe(0));
  });

  it("Home keeps a selection made before the drain", async () => {
    await queueKite();
    mount(HomeScreen as never);
    fireEvent.mouseDown(await screen.findByText("raw words"));
    await act(async () => { await new Promise((r) => setTimeout(r, 700)); }); // long press
    const before = screen.queryByText(/1 selected/i);
    await act(async () => { await drainQueue(); });
    await screen.findByText("Enriched body");
    expect(before).not.toBeNull();
    expect(screen.queryByText(/1 selected/i)).not.toBeNull();
  });

  it("ignores a drain into another vault", async () => {
    mem.files.set(`${dir}/Ideas/a.md`, "---\ntags: [one]\n---\n# A\n");
    mount(TagBrowserScreen as never);
    await screen.findByText("#one");
    await settle();
    await enqueue({
      mode: "idea",
      text: "raw words",
      vaultContext: { profileId: "default", rootUri: `${dir}-other` },
    });
    await act(async () => { await drainQueue(); });
    await settle();
    expect(mem.files.has(`${dir}-other/Ideas/kite.md`)).toBe(true);
    expect(screen.queryByText("#drained")).toBeNull();
    expect(screen.getByText("#one")).toBeTruthy();
  });

  it("Tags picks up the drained note's tag without another vault walk", async () => {
    await queueKite();
    mem.files.set(`${dir}/Ideas/a.md`, "---\ntags: [one]\n---\n# A\n");
    mount(TagBrowserScreen as never);
    await screen.findByText("#one");
    await settle();
    mem.listings = 0;
    await act(async () => { await drainQueue(); });
    expect(await screen.findByText("#drained")).toBeTruthy();
    expect(mem.listings).toBe(0);
  });

  it("a scan that started before the drain cannot bring the pending state back", async () => {
    await queueKite();
    mount(HomeScreen as never);
    await screen.findByText("raw words");
    await settle();
    mem.clock += 31_000;
    let release!: () => void;
    mem.listGate = new Promise((r) => { release = r; });
    const scan = refreshActiveVault();
    await act(async () => { await drainQueue(); });
    await act(async () => { release(); await scan; });
    await settle();
    expect(screen.getByText("Enriched body")).toBeTruthy();
  });
});

describe("a saved Journal entry being edited on the open Capture screen", () => {
  type Reply = Awaited<ReturnType<typeof enrichJournal>>;
  const reply = (words: string): Reply => ({ markdown: `AI<${words}>\n`, model: "t" }) as Reply;
  const dayFile = () => [...mem.files].find(([k]) => k.startsWith(`${dir}/Journal/`))?.[1] ?? "";
  const entries = () => dayFile().match(/AI<[^>]*>/g) ?? [];

  /** Save "old words" offline, then leave the saved screen's Enrich hanging. */
  async function savedOffline() {
    vi.mocked(enrichJournal).mockReset().mockRejectedValueOnce(new Error("offline"));
    mount(CaptureScreen as never, { mode: "journal" });
    fireEvent.change(await screen.findByPlaceholderText("Transcript — speak or type"), { target: { value: "old words" } });
    fireEvent.click(screen.getByText("Save"));
    await screen.findByText("Enrich");
    expect(dayFile()).toContain("old words");
  }
  async function enrichThenEdit() {
    vi.mocked(enrichJournal).mockReturnValueOnce(new Promise(() => {}));
    const calls = vi.mocked(enrichJournal).mock.calls.length;
    fireEvent.click(screen.getByText("Enrich"));
    await waitFor(() => expect(enrichJournal).toHaveBeenCalledTimes(calls + 1));
    fireEvent.click(await screen.findByText("Edit"));
    fireEvent.change(await screen.findByDisplayValue("old words"), { target: { value: "new words" } });
    vi.mocked(enrichJournal).mockImplementation(async ({ transcript }) => reply(transcript));
  }

  it("a retry during the edit leaves the entry alone, so Save does not add a second one", async () => {
    await savedOffline();
    await enrichThenEdit();
    await act(async () => { await drainQueue({ background: true }); });
    expect(entries()).toEqual([]);
    expect(await getQueueDepth()).toBe(1);

    fireEvent.click(screen.getByText("Save"));
    await waitFor(() => expect(entries()).toEqual(["AI<new words>"]));
    expect(dayFile()).not.toContain("old words");

    // Once the edit is over the leftover row drains, without another entry.
    cleanup();
    await drainQueue({ background: true });
    expect(await getQueueDepth()).toBe(0);
    expect(entries()).toEqual(["AI<new words>"]);
  });

  it("drops a retry reply for the old words that was already on its way", async () => {
    await savedOffline();
    let answer!: (r: Reply) => void;
    vi.mocked(enrichJournal).mockReturnValueOnce(new Promise((r) => { answer = r; }));
    const pass = drainQueue({ background: true });
    await waitFor(() => expect(enrichJournal).toHaveBeenCalledTimes(2));
    await enrichThenEdit();
    // Saving the edit fails offline again: the new words wait in the day file.
    vi.mocked(enrichJournal).mockReset().mockRejectedValueOnce(new Error("offline"));
    fireEvent.click(screen.getByText("Save"));
    await screen.findByText("Enrich");
    await act(async () => { answer(reply("old words")); await pass; });
    expect(entries()).toEqual([]);
    expect(dayFile()).toContain("new words");
    expect(await getQueueDepth()).toBe(2);
  });
});

describe("a Journal day file open in the note screen", () => {
  type Reply = Awaited<ReturnType<typeof enrichJournal>>;
  const dayPath = () => `${dir}/Journal/2026-12-03.md`;
  const dayFile = () => mem.files.get(dayPath()) ?? "";

  /** One offline entry waiting in the day file, open on the note screen. */
  async function openDay(settings: object = {}) {
    mem.settings = { ...settingsFor(dir), richEditorOptIn: false, karakeepUrl: "", ...settings };
    vi.mocked(enrichJournal).mockReset().mockImplementation(
      async ({ transcript }) => ({ markdown: `AI<${transcript}>\n`, model: "t" }) as Reply,
    );
    const { id } = await saveRawJournalEntry(
      { date: "2026-12-03", text: "old words", refs: [], tags: [], location: null },
      { profileId: "default", rootUri: dir },
    );
    await enqueue({
      mode: "journal", transcript: "old words", notes: "", date: "2026-12-03", pendingEntryId: id,
      vaultContext: { profileId: "default", rootUri: dir },
    });
    mount(RecentDetailScreen as never, {
      entry: { id: "j", mode: "journal", title: "Day", filepath: dayPath(), createdAt: 1 },
      vaultContext: { profileId: "default", rootUri: dir },
    });
    await screen.findByText(/old words/);
    await settle();
  }
  const retry = () => act(async () => { await drainQueue({ background: true }); });

  // Markdown editor only: the entry's marker comments keep the rich one closed.
  it("a retry during an edit waits for Save, then finishes the entry", async () => {
    await openDay();
    fireEvent.click(screen.getByLabelText("Edit note"));
    const box = await screen.findByDisplayValue(/old words/);
    fireEvent.change(box, { target: { value: `${dayFile()}\nextra line\n` } });
    await retry();
    expect(dayFile()).toContain("carnet:pending");
    expect(await getQueueDepth()).toBe(1);

    fireEvent.click(screen.getByText("Save"));
    await screen.findByLabelText("Edit note");
    await retry();
    expect(await getQueueDepth()).toBe(0);
    expect(dayFile()).toContain("AI<old words>");
    expect(dayFile()).toContain("extra line");
    expect(dayFile()).not.toContain("carnet:pending");
  });

  it("a retry during a Karakeep export does not lose the finished entry", async () => {
    await openDay({ karakeepUrl: "https://k.test" });
    let answer!: (b: { id: string }) => void;
    vi.mocked(createTextBookmark).mockReturnValueOnce(new Promise((r) => { answer = r; }) as never);
    render(<PaperProvider theme={carnetLight}>{headerRights.at(-1)?.()}</PaperProvider>);
    fireEvent.click(screen.getByLabelText("More actions"));
    fireEvent.click(await screen.findByText("Send to Karakeep"));
    await waitFor(() => expect(createTextBookmark).toHaveBeenCalled());
    await retry();
    await act(async () => { answer({ id: "b1" }); });
    await waitFor(() => expect(dayFile()).toContain("karakeepId: b1"));
    await settle();
    await retry();
    expect(await getQueueDepth()).toBe(0);
    expect(dayFile()).toContain("AI<old words>");
    expect(dayFile()).not.toContain("carnet:pending");
  });

  it("an edit opened while the pass is still on a later capture starts from the finished entry", async () => {
    await openDay();
    let answer!: () => void;
    vi.mocked(enrichIdea).mockReturnValueOnce(new Promise((r) => {
      answer = () => r({ markdown: "# Later\n", model: "t" } as never);
    }));
    await enqueue({ mode: "idea", text: "later", vaultContext: { profileId: "default", rootUri: dir } });
    const pass = drainQueue({ background: true });
    await waitFor(() => expect(dayFile()).toContain("AI<old words>"));
    await settle();
    fireEvent.click(screen.getByLabelText("Edit note"));
    const box = await screen.findByDisplayValue(/old words/) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: `${box.value}\nextra line\n` } });
    fireEvent.click(screen.getByText("Save"));
    await screen.findByLabelText("Edit note");
    await act(async () => { answer(); await pass; });
    expect(dayFile()).toContain("extra line");
    expect(dayFile()).not.toContain("carnet:pending");
  });
});
