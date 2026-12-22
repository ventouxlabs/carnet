// @vitest-environment jsdom
//
// Screen smoke test for the content-first note detail (pattern: see
// TagBrowserScreen.test.tsx). The writer mock delegates its frontmatter
// helpers to the REAL pure ../lib/frontmatter module (writer only
// re-exports them), so the stamp row and body rendering exercise real
// parsing; file I/O and the WYSIWYG/audio/karakeep stacks are mocked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PaperProvider } from "react-native-paper";

import { carnetLight } from "../lib/theme";
import type { CaptureEntry } from "../lib/storage";

const NOTE_MD =
  "---\ncreated: 2026-07-08T11:55:46.000Z\nstatus: pending-enrich\ntags: [qa-test]\n---\n# Draft Survival Test\n\nHello body text.\n";

vi.mock("../lib/writer", async () => {
  const fm = await import("../lib/frontmatter");
  const pb = await import("../lib/pairedBinaries");
  return {
    // Real pure helpers (writer re-exports these from ./frontmatter).
    extractFrontmatterField: fm.extractFrontmatterField,
    stripFrontmatter: fm.stripFrontmatter,
    splitFrontmatter: fm.splitFrontmatter,
    // Writer-defined pure helpers, faked minimally: no paired binaries in
    // the fixture note.
    listPairedBinaries: vi.fn(() => []),
    stripPairedBinaryLinks: vi.fn(pb.stripPairedBinaryLinks),
    resolvePairedUri: vi.fn(async () => null),
    readPairedBinaryFromNote: vi.fn(async () => {
      throw new Error("no binary");
    }),
    readPairedBinaryUri: vi.fn(async () => {
      throw new Error("no binary");
    }),
    // I/O surface.
    readNote: vi.fn(async () => NOTE_MD),
    updateNote: vi.fn(async () => {}),
    updateNoteIfUnchanged: vi.fn(async () => ({ ok: true })),
    getModificationTime: vi.fn(async () => 1),
    moveToArchive: vi.fn(async () => {}),
    writeBinary: vi.fn(),
    slugify: vi.fn((s: string) => s.toLowerCase().replace(/\s+/g, "-")),
    extFromMime: vi.fn(() => "jpg"),
    upsertSection: vi.fn((md: string) => md),
    injectImageEmbed: vi.fn((md: string) => md),
  };
});

// relatedNotes is pure — imported real; the index feed below controls it.
vi.mock("../lib/vault", async () => {
  const fm = await import("../lib/frontmatter");
  const { subdirForUri } = await import("../lib/noteSubdirs");
  return {
    getTagIndex: vi.fn(async () => ({ builtAt: 1, tags: [] })),
    invalidateNoteIndex: vi.fn(async () => {}),
    tagsForNote: (md: string) => fm.getFrontmatterTags(md),
    // subdirForUri is pure (lives in ../lib/noteSubdirs, which vault.ts merely
    // re-exports), so it's imported for real rather than hand-copied.
    subdirForUri,
    // null index → the Related card stays hidden in existing tests.
    loadCachedNoteIndex: vi.fn(async () => null),
    resolveNoteEntry: vi.fn(async () => null),
    upsertNoteInIndex: vi.fn(async () => {}),
  };
});

vi.mock("../lib/storage", () => ({
  removeFromHistory: vi.fn(async () => {}),
  removeFromHistoryByFilepath: vi.fn(async () => {}),
  updateCaptureTitle: vi.fn(async () => {}),
  updateCaptureTitleByFilepath: vi.fn(async () => {}),
}));

vi.mock("../lib/settings", () => ({
  getSettings: vi.fn(async () => ({
    richEditorOptIn: true,
    karakeepUrl: "",
  })),
}));

vi.mock("../lib/karakeep", () => ({
  attachTags: vi.fn(),
  createTextBookmark: vi.fn(),
  updateTextBookmark: vi.fn(),
  KarakeepError: class KarakeepError extends Error {},
}));
vi.mock("../lib/karakeepExport", () => ({ pushNoteAttachments: vi.fn() }));
vi.mock("../lib/karakeepInlineImages", () => ({
  rewriteImageEmbedsToAssetUrls: vi.fn((md: string) => md),
}));
vi.mock("../lib/karakeepAssetSync", () => ({ clearPushedAssets: vi.fn() }));
// pendingSync pulls AsyncStorage's native binding — never load the real one.
vi.mock("../lib/pendingSync", () => ({ enqueuePendingExport: vi.fn() }));

vi.mock("../lib/dispatcher", () => ({
  enrichSharedImage: vi.fn(),
  transcribeAudio: vi.fn(),
  // Real constant (not a mock target) — RecentDetailScreen imports it to
  // read the Phase 3 fallback marker back out of a note's frontmatter.
  FALLBACK_PROVIDER_FIELD: "fallback",
}));
vi.mock("../lib/attachments", () => ({ pickAttachment: vi.fn() }));
vi.mock("../lib/attachPhotoToNote", () => ({ attachPhotoToNote: vi.fn() }));
// expo-camera is a native module; the modal's own behavior is covered in
// PhotoAttachModal.test.tsx. Here it is a dispatch stub for the wiring.
vi.mock("../components/PhotoAttachModal", async () => {
  const { Button } = await import("react-native-paper");
  return {
    PhotoAttachModal: ({
      visible,
      onCaptured,
    }: {
      visible: boolean;
      onCaptured: (b: string, m: string, n?: string) => void;
    }) =>
      visible ? (
        <Button onPress={() => onCaptured("AAAA", "image/jpeg", undefined)}>
          fake-shutter
        </Button>
      ) : null,
  };
});

// Fully mocked, not importActual: the real module pulls the enrichment chain
// into a renderer-less environment. The two predicates are trivially restated
// here; their real behavior is covered in lib/finishEnrichment.test.ts.
vi.mock("../lib/finishEnrichment", () => ({
  isPendingEnrich: (body: string) => body.includes("status: pending-enrich"),
  isReEnrichableMode: (mode: string) => ["idea", "person", "note"].includes(mode),
  finishPendingEnrichment: vi.fn(async () => ({
    kind: "updated",
    markdown: "---\n---\n# Finished\n\nFinished body.\n",
  })),
  reEnrichNoteInPlace: vi.fn(async () => ({
    kind: "updated",
    markdown: "---\n---\n# Re-enriched\n\nRe-enriched body.\n",
  })),
}));

// The journal day-file finisher is covered end to end (real writer, in-memory
// filesystem) by journalRawEntry.test.ts; the screen only needs its outcome.
vi.mock("../lib/journalRawEntry", () => ({
  finishAllPendingJournalEntries: vi.fn(async () => ({
    kind: "updated",
    markdown: "---\ndate: 2026-12-03\n---\n# Enriched day\n\nEnriched body.\n",
  })),
}));

// Fully mocked for the same reason as finishEnrichment above: only the
// exported entry points RecentDetailScreen calls need a double here; the real
// parse/splice logic is covered in noteReprocess.test.ts / enhanceProse.test.ts.
vi.mock("../lib/noteReprocess", () => ({
  reEnrichNote: vi.fn(async () => ({
    kind: "updated",
    nextBody: "---\n---\n# Image Re-enriched\n\nImage re-enriched body.\n",
  })),
  transcribeNote: vi.fn(async () => ({
    kind: "updated",
    nextBody: "---\n---\n# Transcribed\n\nTranscribed body.\n",
  })),
}));
vi.mock("../lib/enhanceProse", () => ({
  enhanceNoteProse: vi.fn(async () => ({
    kind: "updated",
    nextBody: "---\n---\n# Enhanced\n\nEnhanced body.\n",
    providerLabel: "TestModel",
  })),
}));

// react-native-markdown-display ships raw JSX in .js files, which vite
// can't parse once the package is inlined. Markdown → native rendering
// isn't what this smoke test covers; a passthrough keeps the body text
// findable.
vi.mock("react-native-markdown-display", async () => {
  const { Text } = await import("react-native");
  return {
    default: ({ children }: { children?: unknown }) => (
      <Text>{String(children ?? "")}</Text>
    ),
  };
});

// WebView-backed editor and native AV — out of smoke-test scope.
vi.mock("../components/WysiwygEditor", async () => {
  const { forwardRef } = await import("react");
  return { WysiwygEditor: forwardRef(() => null) };
});
vi.mock("expo-av", () => ({
  Audio: { Sound: { createAsync: vi.fn() } },
}));
vi.mock("expo-sharing", () => ({
  isAvailableAsync: vi.fn(async () => false),
  shareAsync: vi.fn(),
}));

import RecentDetailScreen from "./RecentDetailScreen";
import { moveToArchive, readNote, updateNote, updateNoteIfUnchanged } from "../lib/writer";
import { getSettings } from "../lib/settings";
import { finishPendingEnrichment, reEnrichNoteInPlace } from "../lib/finishEnrichment";
import { removeFromHistory, updateCaptureTitleByFilepath } from "../lib/storage";
import { attachPhotoToNote } from "../lib/attachPhotoToNote";
import { reEnrichNote, transcribeNote } from "../lib/noteReprocess";
import { enhanceNoteProse } from "../lib/enhanceProse";
import { finishAllPendingJournalEntries } from "../lib/journalRawEntry";
import { pendingBlock } from "../lib/journalPending";

import { publishVaultDataChange } from "../lib/vaultDataChanges";

type ScreenProps = Parameters<typeof RecentDetailScreen>[0];

import { loadCachedNoteIndex, resolveNoteEntry, upsertNoteInIndex } from "../lib/vault";

const ENTRY: CaptureEntry = {
  id: "r1",
  mode: "idea",
  title: "Draft Survival Test",
  filepath: "file:///v/Ideas/draft-survival-test.md",
  createdAt: 1_751_975_746_000,
};

function makeNavigation() {
  return {
    setOptions: vi.fn(),
    navigate: vi.fn(),
    push: vi.fn(),
    goBack: vi.fn(),
    addListener: vi.fn(() => vi.fn()),
    dispatch: vi.fn(),
  };
}

function renderScreen(entry: CaptureEntry = ENTRY) {
  const navigation = makeNavigation();
  render(
    <PaperProvider theme={carnetLight}>
      <RecentDetailScreen
        navigation={navigation as unknown as ScreenProps["navigation"]}
        route={
          {
            key: "d",
            name: "RecentDetail",
            params: { entry, vaultContext: { profileId: "default", rootUri: "file:///vault" } },
          } as ScreenProps["route"]
        }
      />
    </PaperProvider>,
  );
  return { navigation };
}

/** Mount the ⋮ the screen installed into the navigation header (which lives
 * outside this tree) and open the actions sheet through it. */
function openActionsSheet(navigation: ReturnType<typeof makeNavigation>): void {
  const withHeader = navigation.setOptions.mock.calls
    .map(([opts]) => opts)
    .filter((o) => typeof o.headerRight === "function")
    .at(-1);
  render(<PaperProvider theme={carnetLight}>{withHeader.headerRight()}</PaperProvider>);
  fireEvent.click(screen.getByLabelText("More actions"));
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(readNote).mockResolvedValue(NOTE_MD);
});

afterEach(cleanup);

describe("RecentDetailScreen", () => {
  it("renders content-first: body + stamp row, no raw file path in the reading flow", async () => {
    renderScreen();
    expect(await screen.findByText(/Hello body text\./)).toBeTruthy();
    // Stamp row from real frontmatter parsing.
    expect(screen.getByText("Idea")).toBeTruthy();
    expect(screen.getByText("#qa-test")).toBeTruthy();
    expect(screen.getByText("pending")).toBeTruthy();
    // The path lives in File info, not on the reading surface.
    expect(screen.queryByText(ENTRY.filepath)).toBeNull();
    // Single primary action.
    expect(screen.getByLabelText("Edit note")).toBeTruthy();
  });

  it("renders the Related card from the cached index and opens a hit with push (Back-able)", async () => {
    const relatedEntry = {
      uri: "file:///v/Ideas/other-qa-note.md",
      subdir: "Ideas" as const,
      title: "Other QA note",
      createdOrDate: 5,
      tags: ["qa-test"],
      mode: "idea" as const,
      excerpt: "",
    };
    vi.mocked(loadCachedNoteIndex).mockResolvedValue({
      builtAt: 1,
      notes: [relatedEntry],
    } as Awaited<ReturnType<typeof loadCachedNoteIndex>>);
    const target = {
      id: "r2",
      mode: "idea" as const,
      title: "Other QA note",
      filepath: relatedEntry.uri,
      createdAt: 1,
    };
    vi.mocked(resolveNoteEntry).mockResolvedValue(target);

    const { navigation } = renderScreen();
    // Shares the #qa-test tag with the open note → scores → card renders.
    expect(await screen.findByText("Related")).toBeTruthy();
    fireEvent.click(screen.getByText("Other QA note"));
    await waitFor(() =>
      expect(navigation.push).toHaveBeenCalledWith("RecentDetail", {
        entry: target,
        vaultContext: { profileId: "default", rootUri: "file:///vault" },
      }),
    );
  });

  it("link-plus persists a [[wikilink]] under ## Related and confirms via snackbar", async () => {
    const relatedEntry = {
      uri: "file:///v/Ideas/other-qa-note.md",
      subdir: "Ideas" as const,
      title: "Other QA note",
      createdOrDate: 5,
      tags: ["qa-test"],
      mode: "idea" as const,
      excerpt: "",
    };
    vi.mocked(loadCachedNoteIndex).mockResolvedValue({
      builtAt: 1,
      notes: [relatedEntry],
    } as Awaited<ReturnType<typeof loadCachedNoteIndex>>);

    renderScreen();
    await screen.findByText("Related");
    fireEvent.click(
      screen.getByLabelText("Link Other QA note into this note"),
    );

    await waitFor(() => expect(updateNoteIfUnchanged).toHaveBeenCalledTimes(1));
    const written = vi.mocked(updateNoteIfUnchanged).mock.calls[0][1];
    expect(written).toContain("## Related");
    expect(written).toContain("- [[Other QA note]]");
    expect(vi.mocked(updateNoteIfUnchanged).mock.calls[0]).toEqual([
      ENTRY.filepath,
      written,
      null,
      NOTE_MD,
    ]);
    expect(
      await screen.findByText("Linked [[Other QA note]] under Related"),
    ).toBeTruthy();
  });

  it("shows full-name journal mentions for a Person and links a selected date into that one note", async () => {
    const person = { ...ENTRY, mode: "person" as const, title: "Ada Lovelace", filepath: "file:///v/People/ada-lovelace.md" };
    vi.mocked(readNote).mockImplementation(async (uri: string) =>
      uri.includes("Journal/2026-09-14")
        ? "# Journal\n\nMet Ada Lovelace after lunch."
        : "---\nname: Ada Lovelace\n---\n# Ada Lovelace\n",
    );
    vi.mocked(loadCachedNoteIndex).mockResolvedValue({
      builtAt: 1,
      notes: [{
        uri: "file:///v/Journal/2026-09-14.md",
        subdir: "Journal",
        title: "Journal",
        createdOrDate: 1,
        tags: [],
        mode: "journal",
        excerpt: "",
      }],
    } as Awaited<ReturnType<typeof loadCachedNoteIndex>>);

    renderScreen(person);
    expect(await screen.findByText("Journal mentions")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Link journal 2026-09-14 into this person"));

    await waitFor(() => expect(updateNoteIfUnchanged).toHaveBeenCalledWith(
      person.filepath,
      expect.stringContaining("[[Journal/2026-09-14]]"),
      null,
      expect.stringContaining("# Ada Lovelace"),
    ));
  });

  it("refuses a related-link write when the displayed note is stale", async () => {
    const relatedEntry = {
      uri: "file:///v/Ideas/other-qa-note.md",
      subdir: "Ideas" as const,
      title: "Other QA note",
      createdOrDate: 5,
      tags: ["qa-test"],
      mode: "idea" as const,
      excerpt: "",
    };
    vi.mocked(loadCachedNoteIndex).mockResolvedValue({
      builtAt: 1,
      notes: [relatedEntry],
    } as Awaited<ReturnType<typeof loadCachedNoteIndex>>);
    vi.mocked(updateNoteIfUnchanged).mockResolvedValueOnce({ ok: false, reason: "conflict" });

    renderScreen();
    await screen.findByText("Related");
    fireEvent.click(screen.getByLabelText("Link Other QA note into this note"));

    await waitFor(() => expect(updateNoteIfUnchanged).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(/Save failed: The note changed before the link could be saved/)).toBeTruthy();
    expect(screen.queryByText("Linked [[Other QA note]] under Related")).toBeNull();
  });

  it("tag stamp opens pre-filtered Search", async () => {
    const { navigation } = renderScreen();
    fireEvent.click(await screen.findByLabelText("Search notes tagged qa-test"));
    expect(navigation.navigate).toHaveBeenCalledWith("Search", { tag: "qa-test" });
  });

  it("header overflow opens the actions sheet; File info reveals the path; Delete asks first", async () => {
    const { navigation } = renderScreen();
    await screen.findByText(/Hello body text\./);

    // The ⋮ lives in the navigation header (outside this tree) — render the
    // headerRight the screen installed and drive it; state flows back into
    // the screen's Portal because the closure shares the component instance.
    const withHeader = navigation.setOptions.mock.calls
      .map(([opts]) => opts)
      .filter((o) => typeof o.headerRight === "function")
      .at(-1);
    expect(withHeader).toBeTruthy();
    render(<PaperProvider theme={carnetLight}>{withHeader.headerRight()}</PaperProvider>);
    fireEvent.click(screen.getByLabelText("More actions"));

    expect(await screen.findByText("File info")).toBeTruthy();
    // Idea notes: no re-enrich/transcribe rows, Karakeep unconfigured.
    expect(screen.queryByText("Re-run AI cleanup")).toBeNull();
    expect(screen.queryByText("Transcribe")).toBeNull();
    expect(screen.queryByText("Send to Karakeep")).toBeNull();

    fireEvent.click(screen.getByText("File info"));
    expect(await screen.findByText(ENTRY.filepath)).toBeTruthy();

    // Reopen the sheet; Delete routes through the confirm dialog.
    fireEvent.click(screen.getByText("Close"));
    fireEvent.click(screen.getByLabelText("More actions"));
    fireEvent.click(await screen.findByText("Move to Archive"));
    expect(await screen.findByText("Move to Archive?")).toBeTruthy();
  });

  describe("markdown editor (rich editor off)", () => {
    const original = vi.mocked(getSettings).getMockImplementation();
    beforeEach(() => {
      vi.mocked(getSettings).mockImplementation(
        (async () => ({ richEditorOptIn: false, karakeepUrl: "" })) as never,
      );
    });
    afterEach(() => {
      if (original) vi.mocked(getSettings).mockImplementation(original);
    });

  it("pins Save/Cancel in a bar above the editor and confirms a save with a snackbar", async () => {
    renderScreen();
    await screen.findByText(/Hello body text\./);
    fireEvent.click(screen.getByLabelText("Edit note"));
    const editor = await screen.findByDisplayValue(/Hello body text\./);
    fireEvent.change(editor, { target: { value: `${NOTE_MD}more words\n` } });
    fireEvent.click(await screen.findByText("Save"));
    expect(await screen.findByText("Note saved.")).toBeTruthy();
  });

  it("shows the save error beside Save and keeps the user editing", async () => {
    vi.mocked(updateNote).mockRejectedValueOnce(new Error("ENOSPC"));
    renderScreen();
    await screen.findByText(/Hello body text\./);
    fireEvent.click(screen.getByLabelText("Edit note"));
    const editor = await screen.findByDisplayValue(/Hello body text\./);
    fireEvent.change(editor, { target: { value: `${NOTE_MD}more\n` } });
    fireEvent.click(await screen.findByText("Save"));
    expect(await screen.findByText("Save failed: ENOSPC")).toBeTruthy();
    expect(screen.queryByText("Note saved.")).toBeNull();
  });
  });

  it("a failed archive keeps the screen open with a dismissible Retry banner", async () => {
    vi.mocked(moveToArchive).mockRejectedValueOnce(new Error("EACCES"));
    const { navigation } = renderScreen();
    await screen.findByText(/Hello body text\./);
    openActionsSheet(navigation);
    fireEvent.click(await screen.findByText("Move to Archive"));
    fireEvent.click(await screen.findByText("Move to Archive"));

    expect(await screen.findByText(/Couldn't move to Archive: EACCES/)).toBeTruthy();
    expect(navigation.goBack).not.toHaveBeenCalled();
    expect(removeFromHistory).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText("Retry"));
    await waitFor(() => expect(navigation.goBack).toHaveBeenCalled());
  });

  it("Dismiss clears an error banner", async () => {
    vi.mocked(attachPhotoToNote).mockResolvedValue({ kind: "failed", reason: "nope" });
    const { navigation } = renderScreen();
    await screen.findByText(/Hello body text\./);
    openActionsSheet(navigation);
    fireEvent.click(await screen.findByText("Attach photo"));
    fireEvent.click(await screen.findByText("fake-shutter"));
    expect(await screen.findByText(/Attach photo failed: nope/)).toBeTruthy();
    fireEvent.click(screen.getByText("Dismiss"));
    await waitFor(() => expect(screen.queryByText(/Attach photo failed/)).toBeNull());
  });

  it("Attach photo opens the camera modal and a shot dispatches to attachPhotoToNote", async () => {
    vi.mocked(attachPhotoToNote).mockResolvedValue({
      kind: "attached",
      rel: "../Photos/photo.jpg",
      nextBody: `${NOTE_MD.trimEnd()}\n\n![](../Photos/photo.jpg)\n`,
    });
    const { navigation } = renderScreen();
    await screen.findByText(/Hello body text\./);

    const withHeader = navigation.setOptions.mock.calls
      .map(([opts]) => opts)
      .filter((o) => typeof o.headerRight === "function")
      .at(-1);
    render(<PaperProvider theme={carnetLight}>{withHeader.headerRight()}</PaperProvider>);
    fireEvent.click(screen.getByLabelText("More actions"));

    fireEvent.click(await screen.findByText("Attach photo"));
    fireEvent.click(await screen.findByText("fake-shutter"));

    await waitFor(() =>
      expect(attachPhotoToNote).toHaveBeenCalledWith({
        filepath: ENTRY.filepath,
        base64: "AAAA",
        mime: "image/jpeg",
        basename: undefined,
        rootOverride: expect.any(Object),
      }),
    );
    // The refreshed body comes back from the lib module, not a local splice.
    expect(await screen.findByText("Photo attached.")).toBeTruthy();
  });

  it("surfaces a refused attach in the banner slot", async () => {
    vi.mocked(attachPhotoToNote).mockResolvedValue({
      kind: "failed",
      reason: "The note was written to from somewhere else.",
    });
    const { navigation } = renderScreen();
    await screen.findByText(/Hello body text\./);

    const withHeader = navigation.setOptions.mock.calls
      .map(([opts]) => opts)
      .filter((o) => typeof o.headerRight === "function")
      .at(-1);
    render(<PaperProvider theme={carnetLight}>{withHeader.headerRight()}</PaperProvider>);
    fireEvent.click(screen.getByLabelText("More actions"));
    fireEvent.click(await screen.findByText("Attach photo"));
    fireEvent.click(await screen.findByText("fake-shutter"));

    expect(
      await screen.findByText(
        /Attach photo failed: The note was written to from somewhere else\./,
      ),
    ).toBeTruthy();
  });

  it("missing file shows the dedicated state and Remove from list works", async () => {
    vi.mocked(readNote).mockRejectedValueOnce(new Error("gone"));
    const { navigation } = renderScreen();
    expect(await screen.findByText("Note not found")).toBeTruthy();
    // No Edit FAB in the missing state.
    expect(screen.queryByLabelText("Edit note")).toBeNull();

    fireEvent.click(screen.getByText("Remove from list"));
    await waitFor(() => expect(removeFromHistory).toHaveBeenCalledWith("r1", "default"));
    await waitFor(() => expect(navigation.goBack).toHaveBeenCalled());
  });

  // #114. handleDelete catches everything and always reaches goBack(), but
  // handleRemoveFromHistory had no try/catch: a rejection skipped goBack() AND
  // left the shared deletingRef latched true, so BOTH destructive actions were
  // dead for the rest of the screen's life with no feedback.
  it("a failing Remove from list does not permanently latch the screen (#114)", async () => {
    vi.mocked(readNote).mockRejectedValueOnce(new Error("gone"));
    vi.mocked(removeFromHistory).mockRejectedValueOnce(new Error("disk full"));
    const { navigation } = renderScreen();
    expect(await screen.findByText("Note not found")).toBeTruthy();

    // First attempt fails.
    fireEvent.click(screen.getByText("Remove from list"));
    await waitFor(() => expect(removeFromHistory).toHaveBeenCalledTimes(1));

    // The guard must have been released: a retry actually re-invokes it.
    // Without the finally-reset this second click is swallowed by the latch.
    fireEvent.click(screen.getByText("Remove from list"));
    await waitFor(() => expect(removeFromHistory).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(navigation.goBack).toHaveBeenCalled());
  });

  it("still guards against a double-tap while a removal is in flight (#114)", async () => {
    vi.mocked(readNote).mockRejectedValueOnce(new Error("gone"));
    let release!: () => void;
    vi.mocked(removeFromHistory).mockImplementationOnce(
      () => new Promise<void>((resolve) => { release = () => resolve(); }),
    );
    renderScreen();
    expect(await screen.findByText("Note not found")).toBeTruthy();

    fireEvent.click(screen.getByText("Remove from list"));
    fireEvent.click(screen.getByText("Remove from list"));
    await waitFor(() => expect(removeFromHistory).toHaveBeenCalledTimes(1));
    release();
  });
});

// ── Generalized re-enrich (mode-gated, not pending-gated) ────────────────────

const ENRICHED_MD =
  "---\ncreated: 2026-07-08T11:55:46.000Z\nstatus: seedling\ntags: [qa-test]\n---\n# Draft Survival Test\n\nHello body text.\n";
const SYNTHESIS_MD =
  '---\ncreated: 2026-09-13\ntags: [synthesis]\nquestion: "what have I been thinking about"\n---\n# what have I been thinking about\n\nHello body text.\n';
const CAPTURED_NOTE_MD =
  "---\ncreated: 2026-09-27\ntags: [note, errands]\n---\n# Weekend errands\n\nHello body text.\n\n- [ ] call the dentist\n";
const PENDING_NOTE_MD =
  "---\ncreated: 2026-09-27T10:00:00.000Z\nstatus: pending-enrich\nrev: abc\n---\nHello body text.\n- [ ] call the dentist\n";

describe("RecentDetailScreen — the open note changes underneath", () => {
  const VAULT = { profileId: "default", rootUri: "file:///vault" };
  const announce = (rootUri = VAULT.rootUri) => act(async () => {
    publishVaultDataChange({ vaults: [{ ...VAULT, rootUri }], queue: true });
  });
  beforeEach(() => { vi.mocked(readNote).mockResolvedValue("# Kite\n\nraw words\n"); });

  it("shows the enriched note after a drain, and ignores another vault's", async () => {
    renderScreen();
    await screen.findByText(/raw words/);
    vi.mocked(readNote).mockResolvedValue("# Kite\n\nenriched words\n");
    await announce("file:///elsewhere");
    expect(screen.queryByText(/enriched words/)).toBeNull();
    await announce();
    expect(await screen.findByText(/enriched words/)).toBeTruthy();
  });

  it("leaves an unsaved draft alone, and catches up once editing ends", async () => {
    // Markdown editor for this mount: the rich one lives in a WebView.
    vi.mocked(getSettings).mockResolvedValueOnce({ richEditorOptIn: false, karakeepUrl: "" } as never);
    renderScreen();
    await screen.findByText(/raw words/);
    fireEvent.click(screen.getByLabelText("Edit note"));
    const input = await screen.findByDisplayValue(/raw words/);
    fireEvent.change(input, { target: { value: "my unsaved words" } });
    vi.mocked(readNote).mockResolvedValue("# Kite\n\nenriched words\n");
    await announce();
    expect(screen.getByDisplayValue("my unsaved words")).toBeTruthy();
    expect(screen.queryByText(/enriched words/)).toBeNull();

    fireEvent.click(screen.getByText("Cancel"));
    fireEvent.click(await screen.findByText("Discard"));
    expect(await screen.findByText(/enriched words/)).toBeTruthy();
  });

  it("does not swap the note under an open editor: an untouched edit still closes without a prompt", async () => {
    vi.mocked(getSettings).mockResolvedValueOnce({ richEditorOptIn: false, karakeepUrl: "" } as never);
    renderScreen();
    await screen.findByText(/raw words/);
    fireEvent.click(screen.getByLabelText("Edit note"));
    await screen.findByDisplayValue(/raw words/);
    vi.mocked(readNote).mockResolvedValue("# Kite\n\nenriched words\n");
    await announce();
    fireEvent.click(screen.getByText("Cancel"));
    expect(screen.queryByText("Discard")).toBeNull();
    expect(await screen.findByText(/enriched words/)).toBeTruthy();
  });

  it("does not swap the note under a running action, and catches up once it ends", async () => {
    vi.mocked(readNote).mockResolvedValue(ENRICHED_MD);
    let finish!: () => void;
    vi.mocked(reEnrichNoteInPlace).mockReturnValueOnce(
      new Promise((resolve) => { finish = () => resolve({ kind: "failed", reason: "nope" }); }),
    );
    const { navigation } = renderScreen();
    await screen.findByText(/Hello body text\./);
    openActionsSheet(navigation);
    fireEvent.click(await screen.findByText("Re-run AI cleanup"));
    await waitFor(() => expect(reEnrichNoteInPlace).toHaveBeenCalled());

    vi.mocked(readNote).mockResolvedValue("# Kite\n\nsynced words\n");
    await announce();
    expect(screen.getByText(/Hello body text\./)).toBeTruthy();
    expect(screen.queryByText(/synced words/)).toBeNull();

    await act(async () => finish());
    expect(await screen.findByText(/synced words/)).toBeTruthy();
  });
});

describe("RecentDetailScreen — re-enrich family", () => {
  // clearAllMocks clears calls, not implementations — restate the default note
  // so a test that swaps in ENRICHED_MD can't leak into the next one.
  beforeEach(() => {
    vi.mocked(readNote).mockResolvedValue(NOTE_MD);
  });

  it("offers Re-enrich on a normally-enriched Idea note (was unreachable before)", async () => {
    vi.mocked(readNote).mockResolvedValue(ENRICHED_MD);
    const { navigation } = renderScreen();
    await screen.findByText(/Hello body text\./);
    openActionsSheet(navigation);

    expect(await screen.findByText("Re-run AI cleanup")).toBeTruthy();
    // Mutually exclusive: the pending-specific row must not also render.
    expect(screen.queryByText("Finish AI cleanup")).toBeNull();
  });

  it("re-enriches with the note's CURRENT body and mode, and shows the result", async () => {
    vi.mocked(readNote).mockResolvedValue(ENRICHED_MD);
    const { navigation } = renderScreen();
    await screen.findByText(/Hello body text\./);
    openActionsSheet(navigation);
    fireEvent.click(await screen.findByText("Re-run AI cleanup"));

    await waitFor(() =>
      expect(reEnrichNoteInPlace).toHaveBeenCalledWith({
        body: ENRICHED_MD,
        filepath: ENTRY.filepath,
        mode: "idea",
        vaultContext: expect.objectContaining({ profileId: "default" }),
      }),
    );
    expect(await screen.findByText(/Re-enriched body\./)).toBeTruthy();
    expect(await screen.findByText("AI cleanup finished.")).toBeTruthy();
  });

  it("refreshes the note index and the recents title so other surfaces aren't left stale", async () => {
    // Enrichment rewrites title and tags, but Home cards, the tag browser and
    // search all read the cached index + capture history — not this screen's
    // state. Without this the note stayed stale everywhere until a full rescan.
    vi.mocked(readNote).mockResolvedValue(ENRICHED_MD);
    const { navigation } = renderScreen();
    await screen.findByText(/Hello body text\./);
    openActionsSheet(navigation);
    fireEvent.click(await screen.findByText("Re-run AI cleanup"));

    await waitFor(() =>
      expect(upsertNoteInIndex).toHaveBeenCalledWith(
        ENTRY.filepath,
        "---\n---\n# Re-enriched\n\nRe-enriched body.\n",
        "default",
      ),
    );
    await waitFor(() =>
      expect(updateCaptureTitleByFilepath).toHaveBeenCalledWith(
        ENTRY.filepath,
        "Re-enriched",
        "default",
      ),
    );
  });

  it("keeps entry.title when a no-H1 image re-enrich result starts with an embed", async () => {
    // injectImageEmbed puts `![](../Photos/x.jpg)` on the first body line when
    // the vision reply has no H1; that raw link must never become the title.
    vi.mocked(readNote).mockResolvedValue(ENRICHED_MD);
    vi.mocked(reEnrichNoteInPlace).mockResolvedValueOnce({
      kind: "updated",
      markdown: "---\ntags: [a]\n---\n![](../Photos/x.jpg)\n\nA receipt from the shop.\n",
    } as never);
    const { navigation } = renderScreen();
    await screen.findByText(/Hello body text\./);
    openActionsSheet(navigation);
    fireEvent.click(await screen.findByText("Re-run AI cleanup"));

    await waitFor(() =>
      expect(updateCaptureTitleByFilepath).toHaveBeenCalledWith(
        ENTRY.filepath,
        "A receipt from the shop.",
        "default",
      ),
    );
    expect(updateCaptureTitleByFilepath).not.toHaveBeenCalledWith(
      ENTRY.filepath,
      expect.stringContaining("../Photos/"),
      "default",
    );
  });

  it("leaves the index and recents title alone when re-enrichment fails", async () => {
    vi.mocked(readNote).mockResolvedValue(ENRICHED_MD);
    vi.mocked(reEnrichNoteInPlace).mockResolvedValueOnce({
      kind: "failed",
      reason: "nope",
    });
    const { navigation } = renderScreen();
    await screen.findByText(/Hello body text\./);
    openActionsSheet(navigation);
    fireEvent.click(await screen.findByText("Re-run AI cleanup"));

    await screen.findByText(/nope/);
    expect(upsertNoteInIndex).not.toHaveBeenCalled();
    expect(updateCaptureTitleByFilepath).not.toHaveBeenCalled();
  });

  it("Finish enrichment refreshes the note index and recents title, but not on failure", async () => {
    vi.mocked(readNote).mockResolvedValue(PENDING_NOTE_MD);
    const { navigation } = renderScreen();
    await screen.findByText(/Hello body text\./);
    openActionsSheet(navigation);
    fireEvent.click(await screen.findByText("Finish AI cleanup"));

    await waitFor(() =>
      expect(upsertNoteInIndex).toHaveBeenCalledWith(
        ENTRY.filepath,
        "---\n---\n# Finished\n\nFinished body.\n",
        "default",
      ),
    );
    await waitFor(() =>
      expect(updateCaptureTitleByFilepath).toHaveBeenCalledWith(
        ENTRY.filepath,
        "Finished",
        "default",
      ),
    );
  });

  it("Finish enrichment keeps entry.title when the result has frontmatter but no H1", async () => {
    vi.mocked(readNote).mockResolvedValue(PENDING_NOTE_MD);
    vi.mocked(finishPendingEnrichment).mockResolvedValueOnce({
      kind: "updated",
      markdown: "---\ntags: [a]\n---\n\n",
    } as never);
    const { navigation } = renderScreen();
    await screen.findByText(/Hello body text\./);
    openActionsSheet(navigation);
    fireEvent.click(await screen.findByText("Finish AI cleanup"));

    await waitFor(() =>
      expect(updateCaptureTitleByFilepath).toHaveBeenCalledWith(
        ENTRY.filepath,
        ENTRY.title,
        "default",
      ),
    );
    expect(updateCaptureTitleByFilepath).not.toHaveBeenCalledWith(
      ENTRY.filepath,
      "---",
      "default",
    );
  });

  it("Finish enrichment leaves the index and recents title alone when it fails", async () => {
    vi.mocked(readNote).mockResolvedValue(PENDING_NOTE_MD);
    vi.mocked(finishPendingEnrichment).mockResolvedValueOnce({
      kind: "failed",
      reason: "nope",
    });
    const { navigation } = renderScreen();
    await screen.findByText(/Hello body text\./);
    openActionsSheet(navigation);
    fireEvent.click(await screen.findByText("Finish AI cleanup"));

    await screen.findByText(/nope/);
    expect(upsertNoteInIndex).not.toHaveBeenCalled();
    expect(updateCaptureTitleByFilepath).not.toHaveBeenCalled();
  });

  it("image Re-enrich refreshes the note index and recents title, but not on failure", async () => {
    vi.mocked(readNote).mockResolvedValue(
      "---\ncreated: 2026-07-08T11:55:46.000Z\nkind: shared-image\ntags: [qa-test]\n---\n# Photo Note\n\n![](../Photos/photo.jpg)\n",
    );
    const { navigation } = renderScreen();
    await screen.findByText(/Photo Note/);
    openActionsSheet(navigation);
    fireEvent.click(await screen.findByText("Re-run AI cleanup"));

    await waitFor(() =>
      expect(upsertNoteInIndex).toHaveBeenCalledWith(
        ENTRY.filepath,
        "---\n---\n# Image Re-enriched\n\nImage re-enriched body.\n",
        "default",
      ),
    );
    await waitFor(() =>
      expect(updateCaptureTitleByFilepath).toHaveBeenCalledWith(
        ENTRY.filepath,
        "Image Re-enriched",
        "default",
      ),
    );
  });

  it("image Re-enrich leaves the index and recents title alone when it fails", async () => {
    vi.mocked(readNote).mockResolvedValue(
      "---\ncreated: 2026-07-08T11:55:46.000Z\nkind: shared-image\ntags: [qa-test]\n---\n# Photo Note\n\n![](../Photos/photo.jpg)\n",
    );
    vi.mocked(reEnrichNote).mockResolvedValueOnce({
      kind: "failed",
      reason: "nope",
    });
    const { navigation } = renderScreen();
    await screen.findByText(/Photo Note/);
    openActionsSheet(navigation);
    fireEvent.click(await screen.findByText("Re-run AI cleanup"));

    await screen.findByText(/nope/);
    expect(upsertNoteInIndex).not.toHaveBeenCalled();
    expect(updateCaptureTitleByFilepath).not.toHaveBeenCalled();
  });

  it("a pending note still shows Finish enrichment, and only that", async () => {
    const { navigation } = renderScreen();
    await screen.findByText(/Hello body text\./);
    openActionsSheet(navigation);

    expect(await screen.findByText("Finish AI cleanup")).toBeTruthy();
    expect(screen.queryByText("Re-run AI cleanup")).toBeNull();
  });

  it("does not offer Re-enrich for a journal note — its day file holds many entries", async () => {
    vi.mocked(readNote).mockResolvedValue(ENRICHED_MD);
    const { navigation } = renderScreen({ ...ENTRY, mode: "journal" });
    await screen.findByText(/Hello body text\./);
    openActionsSheet(navigation);

    expect(await screen.findByText("File info")).toBeTruthy();
    expect(screen.queryByText("Re-run AI cleanup")).toBeNull();
  });

  describe("a journal day file with entries waiting for enrichment", () => {
    const JOURNAL_ENTRY: CaptureEntry = {
      id: "j1",
      mode: "journal",
      title: "Journal",
      filepath: "file:///v/Journal/2026-12-03.md",
      createdAt: 1_751_975_746_000,
    };
    const PENDING_DAY = `---\ndate: 2026-12-03\n---\n# Morning\n\nHello body text.\n\n## 14:02\n\n${pendingBlock("k3x9a-q7w2", "call the dentist")}\n`;
    const ENRICHED_DAY = "---\ndate: 2026-12-03\n---\n# Morning\n\nHello body text.\n";

    it("offers Finish enrichment — and still not the whole-file Re-enrich", async () => {
      vi.mocked(readNote).mockResolvedValue(PENDING_DAY);
      const { navigation } = renderScreen(JOURNAL_ENTRY);
      await screen.findByText(/Hello body text\./);
      openActionsSheet(navigation);
      expect(await screen.findByText("Finish AI cleanup")).toBeTruthy();
      expect(screen.queryByText("Re-run AI cleanup")).toBeNull();
    });

    it("does not render the marker comments as text", async () => {
      vi.mocked(readNote).mockResolvedValue(PENDING_DAY);
      renderScreen(JOURNAL_ENTRY);
      await screen.findByText(/Hello body text\./);
      expect(await screen.findByText(/call the dentist/)).toBeTruthy();
      expect(screen.queryByText(/carnet:pending/)).toBeNull();
    });

    it("does not offer it once every entry is enriched", async () => {
      vi.mocked(readNote).mockResolvedValue(ENRICHED_DAY);
      const { navigation } = renderScreen(JOURNAL_ENTRY);
      await screen.findByText(/Hello body text\./);
      openActionsSheet(navigation);
      expect(await screen.findByText("File info")).toBeTruthy();
      expect(screen.queryByText("Finish AI cleanup")).toBeNull();
    });

    it("finishes the entries entry by entry (not the whole file) and refreshes the index", async () => {
      vi.mocked(readNote).mockResolvedValue(PENDING_DAY);
      const { navigation } = renderScreen(JOURNAL_ENTRY);
      await screen.findByText(/Hello body text\./);
      openActionsSheet(navigation);
      fireEvent.click(await screen.findByText("Finish AI cleanup"));

      await waitFor(() =>
        expect(finishAllPendingJournalEntries).toHaveBeenCalledWith(
          { filepath: JOURNAL_ENTRY.filepath },
          expect.objectContaining({ profileId: "default" }),
        ),
      );
      // The whole-file idea/note/person path must not be used for a day file.
      expect(finishPendingEnrichment).not.toHaveBeenCalled();
      await waitFor(() =>
        expect(upsertNoteInIndex).toHaveBeenCalledWith(
          JOURNAL_ENTRY.filepath,
          expect.stringContaining("Enriched body."),
          "default",
        ),
      );
    });

    it("keeps the work and says why when a LATER entry failed", async () => {
      vi.mocked(readNote).mockResolvedValue(PENDING_DAY);
      vi.mocked(finishAllPendingJournalEntries).mockResolvedValueOnce({
        kind: "updated",
        markdown: "---\ndate: 2026-12-03\n---\n# Partly enriched\n\nPartly body.\n",
        reason: "OmniRoute network error — no connection",
      });
      const { navigation } = renderScreen(JOURNAL_ENTRY);
      await screen.findByText(/Hello body text\./);
      openActionsSheet(navigation);
      fireEvent.click(await screen.findByText("Finish AI cleanup"));

      expect(await screen.findByText(/no connection/)).toBeTruthy();
      await waitFor(() => expect(upsertNoteInIndex).toHaveBeenCalled());
    });

    it("on failure shows the reason and leaves the index alone", async () => {
      vi.mocked(readNote).mockResolvedValue(PENDING_DAY);
      vi.mocked(finishAllPendingJournalEntries).mockResolvedValueOnce({
        kind: "failed",
        reason: "bad api key",
      });
      const { navigation } = renderScreen(JOURNAL_ENTRY);
      await screen.findByText(/Hello body text\./);
      openActionsSheet(navigation);
      fireEvent.click(await screen.findByText("Finish AI cleanup"));

      await screen.findByText(/bad api key/);
      expect(upsertNoteInIndex).not.toHaveBeenCalled();
    });
  });

  it("does not offer Re-enrich for a mode with no text enrichment path", async () => {
    vi.mocked(readNote).mockResolvedValue(ENRICHED_MD);
    const { navigation } = renderScreen({ ...ENTRY, mode: "audio" });
    await screen.findByText(/Hello body text\./);
    openActionsSheet(navigation);

    expect(await screen.findByText("File info")).toBeTruthy();
    expect(screen.queryByText("Re-run AI cleanup")).toBeNull();
  });

  it("does not offer Re-enrich for a saved answer whose entry still says idea (cached row)", async () => {
    // Rewritten for note capture mode: the old premise — hide Re-enrich for
    // ANY Notes/ note — is wrong now that Notes/ holds captured notes too (the
    // next test). A saved Ask answer is what must stay hidden, decided by its
    // frontmatter. mode "idea" here is a recents/cached-index row written
    // before Notes/ mapped to "note".
    vi.mocked(readNote).mockResolvedValue(SYNTHESIS_MD);
    const { navigation } = renderScreen({
      ...ENTRY,
      mode: "idea",
      filepath: "file:///v/Notes/synth.md",
    });
    await screen.findByText(/Hello body text\./);
    openActionsSheet(navigation);

    expect(await screen.findByText("File info")).toBeTruthy();
    expect(screen.queryByText("Re-run AI cleanup")).toBeNull();
  });

  it("offers Re-enrich on a captured note in Notes/ and re-enriches it as a note", async () => {
    vi.mocked(readNote).mockResolvedValue(CAPTURED_NOTE_MD);
    const note: CaptureEntry = { ...ENTRY, mode: "note", filepath: "file:///v/Notes/weekend-errands.md" };
    const { navigation } = renderScreen(note);
    await screen.findByText(/Hello body text\./);
    openActionsSheet(navigation);
    fireEvent.click(await screen.findByText("Re-run AI cleanup"));

    await waitFor(() =>
      expect(reEnrichNoteInPlace).toHaveBeenCalledWith({
        body: CAPTURED_NOTE_MD,
        filepath: note.filepath,
        mode: "note",
        vaultContext: expect.objectContaining({ profileId: "default" }),
      }),
    );
  });

  it("Finish enrichment passes the note's mode, so a pending Note never gets the idea prompt", async () => {
    vi.mocked(readNote).mockResolvedValue(PENDING_NOTE_MD);
    const { navigation } = renderScreen({
      ...ENTRY,
      mode: "note",
      filepath: "file:///v/Notes/call-the-dentist.md",
    });
    await screen.findByText(/Hello body text\./);
    openActionsSheet(navigation);
    fireEvent.click(await screen.findByText("Finish AI cleanup"));

    await waitFor(() =>
      expect(finishPendingEnrichment).toHaveBeenCalledWith(
        expect.objectContaining({ mode: "note" }),
      ),
    );
  });

  it("surfaces a failed re-enrich as a banner instead of replacing the body", async () => {
    vi.mocked(readNote).mockResolvedValue(ENRICHED_MD);
    vi.mocked(reEnrichNoteInPlace).mockResolvedValueOnce({
      kind: "failed",
      reason: "model exploded",
    });
    const { navigation } = renderScreen();
    await screen.findByText(/Hello body text\./);
    openActionsSheet(navigation);
    fireEvent.click(await screen.findByText("Re-run AI cleanup"));

    expect(await screen.findByText(/model exploded/)).toBeTruthy();
    expect(screen.getByText(/Hello body text\./)).toBeTruthy();
  });

  it("does not offer Re-enrich for a saved answer that reports mode note (Notes/ → note)", async () => {
    // Since Notes/ maps to "note", every saved answer opened from Search,
    // TagBrowser, Todos or Ask arrives with mode "note". It must never be
    // re-enrichable, in every commit of the note-capture work.
    vi.mocked(readNote).mockResolvedValue(SYNTHESIS_MD);
    const { navigation } = renderScreen({
      ...ENTRY,
      mode: "note",
      filepath: "file:///v/Notes/synth.md",
    });
    await screen.findByText(/Hello body text\./);
    openActionsSheet(navigation);

    expect(await screen.findByText("File info")).toBeTruthy();
    expect(screen.queryByText("Re-run AI cleanup")).toBeNull();
  });
});

// ── Busy-latch release on rejection (regression) ────────────────────────────
//
// handleReEnrich/handleFinishEnrichment/handleGeneralReEnrich/handleTranscribe/
// handleEnhance each set a ref + busy-state flag, await their lib call, and
// clear both — same shape handleDelete/handleRemoveFromHistory had before
// #114. Today the callees swallow every failure into an outcome union, so
// this can't latch in practice, but the try/finally exists for the same
// reason handleDelete's does: a future uncaught rejection must release the
// guard instead of pinning `actionsBusy` (disabling the whole actions sheet)
// with no feedback. Mocking the lib call to REJECT bypasses the callee's own
// internal catch to exercise that finally directly. The handler itself still
// has no catch (only finally, per the wrapping this fix adds), so the
// rejection surfaces as an unhandled promise rejection — expected and
// swallowed via the process listener below, not a bug in the fix.
/** Re-click the already-rendered ⋮ header. Unlike openActionsSheet, this does
 * NOT render a fresh header tree — calling openActionsSheet a second time in
 * the same test piles up duplicate "More actions" buttons (one per render),
 * which breaks getByLabelText. */
function reopenActionsSheet(): void {
  const buttons = screen.getAllByLabelText("More actions");
  fireEvent.click(buttons[buttons.length - 1]);
}

describe("RecentDetailScreen — busy-latch release on rejection (regression)", () => {
  let unhandled: unknown[];
  let onUnhandledRejection: (err: unknown) => void;

  beforeEach(() => {
    vi.mocked(readNote).mockResolvedValue(NOTE_MD);
    unhandled = [];
    onUnhandledRejection = (err: unknown) => {
      unhandled.push(err);
    };
    process.on("unhandledRejection", onUnhandledRejection);
  });

  afterEach(() => {
    process.off("unhandledRejection", onUnhandledRejection);
  });

  const SHARED_IMAGE_MD =
    "---\ncreated: 2026-07-08T11:55:46.000Z\nkind: shared-image\ntags: [qa-test]\n---\n# Photo Note\n\n![](../Photos/photo.jpg)\n";
  const SHARED_AUDIO_MD =
    "---\ncreated: 2026-07-08T11:55:46.000Z\nkind: shared-audio\ntags: [qa-test]\n---\n# Audio Note\n\n[audio](../Audio/note.m4a)\n";

  it("a failing Re-enrich (image) does not permanently latch the actions sheet", async () => {
    vi.mocked(readNote).mockResolvedValue(SHARED_IMAGE_MD);
    vi.mocked(reEnrichNote).mockRejectedValueOnce(new Error("boom"));
    const { navigation } = renderScreen();
    await screen.findByText(/Photo Note/);
    openActionsSheet(navigation);
    fireEvent.click(await screen.findByText("Re-run AI cleanup"));
    await waitFor(() => expect(reEnrichNote).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(unhandled).toHaveLength(1));

    // The guard must have been released: a retry actually re-invokes it.
    // Without the finally-reset this second click is swallowed by the latch.
    reopenActionsSheet();
    fireEvent.click(await screen.findByText("Re-run AI cleanup"));
    await waitFor(() => expect(reEnrichNote).toHaveBeenCalledTimes(2));
  });

  it("a failing Finish enrichment does not permanently latch the actions sheet", async () => {
    vi.mocked(finishPendingEnrichment).mockRejectedValueOnce(new Error("boom"));
    const { navigation } = renderScreen();
    await screen.findByText(/Hello body text\./);
    openActionsSheet(navigation);
    fireEvent.click(await screen.findByText("Finish AI cleanup"));
    await waitFor(() => expect(finishPendingEnrichment).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(unhandled).toHaveLength(1));

    reopenActionsSheet();
    fireEvent.click(await screen.findByText("Finish AI cleanup"));
    await waitFor(() => expect(finishPendingEnrichment).toHaveBeenCalledTimes(2));
  });

  it("a failing general Re-enrich does not permanently latch the actions sheet", async () => {
    vi.mocked(readNote).mockResolvedValue(
      "---\ncreated: 2026-07-08T11:55:46.000Z\nstatus: seedling\ntags: [qa-test]\n---\n# Draft Survival Test\n\nHello body text.\n",
    );
    vi.mocked(reEnrichNoteInPlace).mockRejectedValueOnce(new Error("boom"));
    const { navigation } = renderScreen();
    await screen.findByText(/Hello body text\./);
    openActionsSheet(navigation);
    fireEvent.click(await screen.findByText("Re-run AI cleanup"));
    await waitFor(() => expect(reEnrichNoteInPlace).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(unhandled).toHaveLength(1));

    reopenActionsSheet();
    fireEvent.click(await screen.findByText("Re-run AI cleanup"));
    await waitFor(() => expect(reEnrichNoteInPlace).toHaveBeenCalledTimes(2));
  });

  it("a failing Transcribe does not permanently latch the actions sheet", async () => {
    vi.mocked(readNote).mockResolvedValue(SHARED_AUDIO_MD);
    vi.mocked(transcribeNote).mockRejectedValueOnce(new Error("boom"));
    const { navigation } = renderScreen();
    await screen.findByText(/Audio Note/);
    openActionsSheet(navigation);
    fireEvent.click(await screen.findByText("Transcribe"));
    await waitFor(() => expect(transcribeNote).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(unhandled).toHaveLength(1));

    reopenActionsSheet();
    fireEvent.click(await screen.findByText("Transcribe"));
    await waitFor(() => expect(transcribeNote).toHaveBeenCalledTimes(2));
  });

  it("a failing Enhance does not permanently latch the actions sheet", async () => {
    vi.mocked(enhanceNoteProse).mockRejectedValueOnce(new Error("boom"));
    const { navigation } = renderScreen();
    await screen.findByText(/Hello body text\./);
    openActionsSheet(navigation);
    fireEvent.click(await screen.findByText("Enhance writing"));
    await waitFor(() => expect(enhanceNoteProse).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(unhandled).toHaveLength(1));

    reopenActionsSheet();
    fireEvent.click(await screen.findByText("Enhance writing"));
    await waitFor(() => expect(enhanceNoteProse).toHaveBeenCalledTimes(2));
  });

  it("a failing Attach photo does not permanently latch the actions sheet", async () => {
    vi.mocked(attachPhotoToNote).mockRejectedValueOnce(new Error("boom"));
    const { navigation } = renderScreen();
    await screen.findByText(/Hello body text\./);
    openActionsSheet(navigation);
    fireEvent.click(await screen.findByText("Attach photo"));
    fireEvent.click(await screen.findByText("fake-shutter"));
    await waitFor(() => expect(attachPhotoToNote).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(unhandled).toHaveLength(1));

    // The camera modal stays open after a shot (no auto-dismiss in
    // handleAttachPhoto), so the retry re-fires the same shutter button
    // rather than reopening the sheet + modal.
    fireEvent.click(await screen.findByText("fake-shutter"));
    await waitFor(() => expect(attachPhotoToNote).toHaveBeenCalledTimes(2));
  });
});
