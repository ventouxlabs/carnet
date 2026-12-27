// @vitest-environment jsdom
//
// Screen smoke test for the capture flow, Idea mode (pattern: see
// TagBrowserScreen.test.tsx). Native capture surfaces (voice, card scanner)
// are mocked out; the flow under test is the screen's own wiring: the
// distraction-free input, draft restore/autosave, the metadata sheet, the
// save-first Send path, and the degraded-enrichment state.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Alert } from "react-native";
import { PaperProvider } from "react-native-paper";

import { carnetLight } from "../lib/theme";
import type { CaptureMode } from "../lib/storage";

// Native speech stack — irrelevant here; the ref API must exist.
vi.mock("../voice/VoiceButton", async () => {
  const { forwardRef } = await import("react");
  return {
    VoiceButton: forwardRef(() => null),
  };
});

// expo-camera OCR modal.
vi.mock("../components/CardScannerModal", () => ({
  CardScannerModal: () => null,
}));

vi.mock("../lib/settings", () => ({
  getSettings: vi.fn(async () => ({ previewBeforeSave: false })),
}));

vi.mock("../lib/storage", () => ({
  recordCapture: vi.fn(async () => {}),
  removeFromHistoryByFilepath: vi.fn(async () => {}),
}));

vi.mock("../lib/dispatcher", () => ({
  enrichIdea: vi.fn(),
  enrichJournal: vi.fn(),
  enrichPerson: vi.fn(),
  isPermanentError: vi.fn(() => false),
  isNotConfiguredError: vi.fn(() => false),
  isInsecureTransportError: vi.fn(() => false),
  promoteIdea: vi.fn(),
}));

vi.mock("../lib/writer", () => ({
  slugify: vi.fn((s: string) => s.toLowerCase().replace(/\s+/g, "-")),
  writeIdea: vi.fn(),
  appendJournal: vi.fn(),
  writePerson: vi.fn(),
  writeBinary: vi.fn(),
  injectAttachments: vi.fn((md: string) => md),
  injectPlaces: vi.fn((md: string, places: { name: string; coords: { lat: number; lon: number } }[]) =>
    places.length === 0
      ? md
      : `${md}\n\n## Places\n\n${places
          .map((pl) => `[${pl.name}](geo:${pl.coords.lat},${pl.coords.lon})`)
          .join("\n\n")}\n`,
  ),
  extFromMime: vi.fn(() => "jpg"),
  // Must honour readNote's real async contract: the saved-screen Re-enrich
  // reads the note for its conflict baseline and chains off the promise.
  readNote: vi.fn(async () => "---\nstatus: pending-enrich\n---\nmy idea\n"),
  updateNoteIfUnchanged: vi.fn(),
  getModificationTime: vi.fn(async () => 1),
  rewriteFrontmatterField: vi.fn((md: string) => md),
  extractNameFromMarkdown: vi.fn(() => ({ firstName: "A", lastName: "B" })),
}));

vi.mock("../lib/ideaSaveFirst", () => ({
  writeRawIdea: vi.fn(async () => ({
    filepath: "file:///v/Ideas/my-idea.md",
    slug: "my-idea",
    mtime: 111,
    markdown: "---\nstatus: pending-enrich\n---\nmy idea\n",
  })),
  rewriteRawIdea: vi.fn(async () => ({
    filepath: "file:///v/Ideas/my-idea.md",
    mtime: 222,
    markdown: "---\nstatus: pending-enrich\n---\nmy edited idea\n",
  })),
  enrichIdeaInPlace: vi.fn(async () => ({
    kind: "updated",
    markdown: "---\n---\n# My Idea\n\nmy idea\n",
  })),
}));

// The offline Person save is unit-tested in personOfflineSave.test.ts and
// personSaveFirst.test.ts; here only the screen's wiring around it matters.
vi.mock("../lib/personOfflineSave", () => ({
  saveRawPersonOffline: vi.fn(async () => ({
    filepath: "file:///v/People/ada-lovelace.md",
    mtime: 5,
    markdown: "---\nstatus: pending-enrich\n---\nAda Lovelace\n",
    queued: true,
    historyWrite: Promise.resolve(),
  })),
}));
vi.mock("../lib/journalOfflineSave", () => ({
  saveRawJournalOffline: vi.fn(async () => ({
    id: "k3x9a-q7w2",
    date: "2026-12-03",
    filepath: "file:///v/Journal/2026-12-03.md",
    markdown: "DAYFILE",
    queued: true,
    historyWrite: Promise.resolve(),
  })),
  buildJournalRetryPayload: vi.fn(() => ({ mode: "journal" })),
  toSaveFirstOutcome: vi.fn((o: { kind: string; markdown?: string; transient?: boolean; reason?: string }) =>
    o.kind === "updated"
      ? { kind: "updated", markdown: o.markdown }
      : o.kind === "failed"
        ? { kind: "failed", transient: o.transient, reason: o.reason }
        : { kind: "conflict" },
  ),
}));
vi.mock("../lib/journalRawEntry", () => ({
  finishJournalEntry: vi.fn(async () => ({ kind: "updated", filepath: "f", markdown: "ENRICHED DAY" })),
  editRawJournalEntry: vi.fn(async () => ({ filepath: "file:///v/Journal/2026-12-03.md", markdown: "EDITED DAY" })),
}));
vi.mock("../lib/personSaveFirst", () => ({
  enrichRawPersonInPlace: vi.fn(async () => ({ kind: "updated", markdown: "# Ada\n" })),
  buildPersonRetryPayload: vi.fn(() => ({ mode: "person" })),
}));

// Place resolution is network/native-backed; unit-tested in mapsLink.test.ts
// and location.test.ts. Here we only care that resolved places reach the save.
vi.mock("../lib/mapsLink", () => ({ resolveMapsLink: vi.fn() }));
vi.mock("../lib/location", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/location")>();
  return { ...actual, resolvePlaceName: vi.fn() };
});

vi.mock("../lib/attachments", () => ({
  pickAttachment: vi.fn(async () => null),
}));

vi.mock("../lib/attachmentPersistence", () => ({
  persistAttachments: vi.fn(async () => []),
}));

vi.mock("../lib/captureDraft", () => ({
  loadDraft: vi.fn(async () => null),
  saveDraft: vi.fn(async () => {}),
  clearDraft: vi.fn(async () => {}),
  releaseDraft: vi.fn(),
}));

vi.mock("../lib/queue", () => ({
  enqueue: vi.fn(async () => {}),
  drainQueue: vi.fn(async () => {}),
  getQueueDepth: vi.fn(async () => 0),
}));

vi.mock("../lib/vault", () => ({
  getTagIndex: vi.fn(async () => ({ builtAt: 1, tags: [] })),
  upsertNoteInIndex: vi.fn(async () => {}),
}));

import CaptureScreen from "./CaptureScreen";
import { loadDraft, saveDraft, clearDraft } from "../lib/captureDraft";
import { writeRawIdea, rewriteRawIdea, enrichIdeaInPlace } from "../lib/ideaSaveFirst";
import { getSettings } from "../lib/settings";
import { enrichIdea, enrichJournal, enrichPerson } from "../lib/dispatcher";
import { recordCapture, removeFromHistoryByFilepath } from "../lib/storage";
import { enqueue, getQueueDepth } from "../lib/queue";
import { publishVaultDataChange } from "../lib/vaultDataChanges";
import { saveRawPersonOffline } from "../lib/personOfflineSave";
import { enrichRawPersonInPlace } from "../lib/personSaveFirst";
import { saveRawJournalOffline } from "../lib/journalOfflineSave";
import { editRawJournalEntry, finishJournalEntry } from "../lib/journalRawEntry";
import { persistAttachments } from "../lib/attachmentPersistence";
import { clearDraft as clearDraftMock } from "../lib/captureDraft";
import { upsertNoteInIndex } from "../lib/vault";
import { getTagIndex } from "../lib/vault";
import { appendJournal } from "../lib/writer";
import { resolvePlaceName } from "../lib/location";

type ScreenProps = Parameters<typeof CaptureScreen>[0];

function makeNavigation() {
  const focusListeners = new Set<() => void>();
  const removeListeners = new Set<(e?: unknown) => void>();
  return {
    setOptions: vi.fn(),
    navigate: vi.fn(),
    goBack: vi.fn(),
    addListener: vi.fn((event: string, listener: (e?: unknown) => void) => {
      if (event === "focus") focusListeners.add(listener);
      if (event === "beforeRemove") removeListeners.add(listener);
      return () => {
        focusListeners.delete(listener);
        removeListeners.delete(listener);
      };
    }),
    dispatch: vi.fn(),
    /** Fire beforeRemove; returns the event so tests can check preventDefault. */
    tryLeave: () => {
      const e = { preventDefault: vi.fn(), data: { action: { type: "GO_BACK" } } };
      removeListeners.forEach((listener) => listener(e));
      return e;
    },
    focus: () => focusListeners.forEach((listener) => listener()),
  };
}

function renderScreen(mode: CaptureMode = "idea") {
  const navigation = makeNavigation();
  render(
    <PaperProvider theme={carnetLight}>
      <CaptureScreen
        navigation={navigation as unknown as ScreenProps["navigation"]}
        route={
          { key: "c", name: "Capture", params: { mode } } as ScreenProps["route"]
        }
      />
    </PaperProvider>,
  );
  return { navigation };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getSettings).mockReset();
  vi.mocked(getSettings).mockResolvedValue({ previewBeforeSave: false } as Awaited<ReturnType<typeof getSettings>>);
});

afterEach(cleanup);

describe("CaptureScreen (idea)", () => {
  it("reloads tag autocomplete for the vault focused after a profile switch", async () => {
    let settings = {
      previewBeforeSave: false,
      captureFolderPath: "file:///vault-a",
      vaultProfiles: [
        { id: "a", name: "A", rootUri: "file:///vault-a", createdAt: 1 },
        { id: "b", name: "B", rootUri: "file:///vault-b", createdAt: 2 },
      ],
      activeVaultProfileId: "a",
    };
    vi.mocked(getSettings).mockImplementation(async () => settings as Awaited<ReturnType<typeof getSettings>>);
    vi.mocked(getTagIndex).mockResolvedValue({ builtAt: 1, tags: [] });
    const { navigation } = renderScreen();

    await waitFor(() => expect(getTagIndex).toHaveBeenCalledWith("a", expect.anything()));
    settings = { ...settings, captureFolderPath: "file:///vault-b", activeVaultProfileId: "b" };
    navigation.focus();
    await waitFor(() => expect(getTagIndex).toHaveBeenCalledWith("b", expect.anything()));
  });

  it("starts distraction-free: input + disabled Save, metadata behind '+'", async () => {
    renderScreen();
    const input = await screen.findByPlaceholderText("What's on your mind?");
    expect(input).toBeTruthy();
    expect(screen.queryByText("0 chars")).toBeNull();
    // No tag/location/attachment chrome docked in the writing surface.
    expect(screen.queryByText("Add tags, place or files")).toBeNull();
    // Send exists but is disabled with no text — clicking must be a no-op.
    fireEvent.click(screen.getByText("Save"));
    expect(writeRawIdea).not.toHaveBeenCalled();
  });

  it("updates the waiting count while open when captures drain elsewhere", async () => {
    vi.mocked(getQueueDepth).mockResolvedValue(2);
    renderScreen();
    expect(await screen.findByText(/2 notes saved, waiting/)).toBeTruthy();
    vi.mocked(getQueueDepth).mockResolvedValue(1);
    act(() => publishVaultDataChange({ vaults: [], queue: true }));
    expect(await screen.findByText(/1 note saved, waiting/)).toBeTruthy();
    vi.mocked(getQueueDepth).mockResolvedValue(0);
    act(() => publishVaultDataChange({ vaults: [], queue: true }));
    await waitFor(() => expect(screen.queryByText(/saved, waiting/)).toBeNull());
  });

  it("explains why Save is disabled, and hides the hint once there is text", async () => {
    renderScreen();
    const input = await screen.findByPlaceholderText("What's on your mind?");
    expect(screen.getByText("Type or dictate something to enable Save.")).toBeTruthy();
    fireEvent.change(input, { target: { value: "a thought" } });
    expect(screen.queryByText("Type or dictate something to enable Save.")).toBeNull();
  });

  it("confirms before leaving with typed text, and not when empty", async () => {
    const alertSpy = vi.spyOn(Alert, "alert").mockImplementation(() => {});
    const { navigation } = renderScreen();
    const input = await screen.findByPlaceholderText("What's on your mind?");
    expect(navigation.tryLeave().preventDefault).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: "unsaved thought" } });
    await waitFor(() => expect(navigation.tryLeave().preventDefault).toHaveBeenCalled());
    expect(alertSpy).toHaveBeenCalledWith(
      "Leave this capture?",
      expect.any(String),
      expect.arrayContaining([expect.objectContaining({ text: "Discard" })]),
    );
    alertSpy.mockRestore();
  });

  it("restores a persisted draft into the input", async () => {
    vi.mocked(loadDraft).mockResolvedValueOnce({
      text: "half a thought",
      transcript: "",
      ocrText: "",
      savedAt: 1,
    });
    renderScreen();
    expect(await screen.findByDisplayValue("half a thought")).toBeTruthy();
  });

  it("autosaves the draft while typing (debounced)", async () => {
    renderScreen();
    const input = await screen.findByPlaceholderText("What's on your mind?");
    fireEvent.change(input, { target: { value: "typing away" } });
    await waitFor(
      () =>
        expect(saveDraft).toHaveBeenCalledWith(
          "idea",
          expect.objectContaining({ text: "typing away" }),
          "default",
        ),
      { timeout: 2000 },
    );
  });

  it("keeps a Work form's draft and completed history in Work after profile lookup", async () => {
    vi.mocked(getSettings).mockResolvedValue({
      previewBeforeSave: false,
      captureFolderPath: "file:///work",
      vaultProfiles: [
        { id: "default", name: "Personal", rootUri: "file:///personal", createdAt: 0 },
        { id: "work", name: "Work", rootUri: "file:///work", createdAt: 1 },
      ],
      activeVaultProfileId: "work",
    } as Awaited<ReturnType<typeof getSettings>>);
    const { navigation } = renderScreen();
    const input = await screen.findByPlaceholderText("What's on your mind?");
    fireEvent.change(input, { target: { value: "work-only thought" } });
    await waitFor(() =>
      expect(saveDraft).toHaveBeenCalledWith(
        "idea",
        expect.objectContaining({ text: "work-only thought" }),
        "work",
      ),
    );
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() => expect(navigation.goBack).toHaveBeenCalled());
    expect(recordCapture).toHaveBeenCalledWith(expect.anything(), "work");
    expect(clearDraft).toHaveBeenCalledWith("idea", "work");
    expect(upsertNoteInIndex).toHaveBeenCalledWith(
      "file:///v/Ideas/my-idea.md",
      expect.anything(),
      "work",
    );
  });

  it("opens the Tags & details sheet from the '+' button", async () => {
    renderScreen();
    await screen.findByPlaceholderText("What's on your mind?");
    fireEvent.click(
      screen.getByLabelText("Add tags, location or files"),
    );
    expect(await screen.findByText("Add tags, place or files")).toBeTruthy();
    expect(screen.getByText("Image")).toBeTruthy();
    expect(screen.getByText("File")).toBeTruthy();
  });

  it("save-first Send: writes the raw note, records it, upserts the index, clears the draft, and closes on enrichment success", async () => {
    const { navigation } = renderScreen();
    const input = await screen.findByPlaceholderText("What's on your mind?");
    fireEvent.change(input, { target: { value: "my idea" } });
    fireEvent.click(screen.getByText("Save"));

    await waitFor(() => expect(navigation.goBack).toHaveBeenCalled());
    expect(writeRawIdea).toHaveBeenCalledWith(
      expect.objectContaining({ text: "my idea" }),
      expect.anything(),
      expect.anything(),
    );
    expect(recordCapture).toHaveBeenCalledWith(
      expect.objectContaining({ filepath: "file:///v/Ideas/my-idea.md" }),
      "default",
    );
    // Raw write upsert + enriched upsert.
    expect(upsertNoteInIndex).toHaveBeenCalledTimes(2);
    expect(clearDraft).toHaveBeenCalledWith("idea", "default");
  });

  it("permanent enrichment failure keeps the note and offers Re-enrich in plain language", async () => {
    vi.mocked(enrichIdeaInPlace).mockResolvedValueOnce({
      kind: "failed",
      transient: false,
      reason: "model exploded",
    });
    const { navigation } = renderScreen();
    const input = await screen.findByPlaceholderText("What's on your mind?");
    fireEvent.change(input, { target: { value: "my idea" } });
    fireEvent.click(screen.getByText("Save"));

    expect(await screen.findByText("Saved")).toBeTruthy();
    expect(
      screen.getByText(/Your note is saved/),
    ).toBeTruthy();
    expect(screen.getByText("Re-enrich")).toBeTruthy();
    // The screen stays open for the user to decide — no auto-dismiss.
    expect(navigation.goBack).not.toHaveBeenCalled();
    // The raw note was still written and recorded before the failure.
    expect(writeRawIdea).toHaveBeenCalled();
    expect(recordCapture).toHaveBeenCalled();
  });

  describe('Idea with "Preview before saving" on, offline', () => {
    function previewOn() {
      vi.mocked(getSettings).mockResolvedValue({ previewBeforeSave: true } as Awaited<ReturnType<typeof getSettings>>);
    }

    it("saves a raw note and queues an in-place retry instead of the opaque queue", async () => {
      previewOn();
      vi.mocked(enrichIdea).mockRejectedValueOnce(new Error("OmniRoute network error — no connection"));
      renderScreen();
      const input = await screen.findByPlaceholderText("What's on your mind?");
      fireEvent.change(input, { target: { value: "my idea" } });
      fireEvent.click(screen.getByText("Save"));

      expect(await screen.findByText("Saved")).toBeTruthy();
      // The raw note is on disk…
      expect(writeRawIdea).toHaveBeenCalledWith(
        expect.objectContaining({ text: "my idea" }),
        expect.anything(),
        expect.anything(),
      );
      // …the retry targets THAT note (not a note-less copy that would write a twin)…
      expect(enqueue).toHaveBeenCalledWith(
        expect.objectContaining({ mode: "idea", filepath: "file:///v/Ideas/my-idea.md" }),
      );
      expect(enqueue).toHaveBeenCalledTimes(1);
      // …and, having just learned the provider is unreachable, it does not make
      // the user wait for a second doomed enrichment attempt.
      expect(enrichIdeaInPlace).not.toHaveBeenCalled();
      expect(screen.queryByText("Offline — capture queued.")).toBeNull();
    });

    it("offers a single optional Enrich on the saved note — no Edit", async () => {
      previewOn();
      vi.mocked(enrichIdea).mockRejectedValueOnce(new Error("network down"));
      renderScreen();
      const input = await screen.findByPlaceholderText("What's on your mind?");
      fireEvent.change(input, { target: { value: "my idea" } });
      fireEvent.click(screen.getByText("Save"));
      await screen.findByText("Saved");
      expect(screen.getByText("Enrich")).toBeTruthy();
      // Enriching is optional and the note is already saved; editing it happens
      // by opening it, not from the capture screen.
      expect(screen.queryByText("Edit")).toBeNull();
    });

    it("a permanent failure still surfaces its message and keeps the text (no raw note)", async () => {
      previewOn();
      const { isPermanentError } = await import("../lib/dispatcher");
      vi.mocked(isPermanentError).mockReturnValueOnce(true);
      vi.mocked(enrichIdea).mockRejectedValueOnce(new Error("bad api key"));
      renderScreen();
      const input = await screen.findByPlaceholderText("What's on your mind?");
      fireEvent.change(input, { target: { value: "my idea" } });
      fireEvent.click(screen.getByText("Save"));

      expect(await screen.findByText("bad api key")).toBeTruthy();
      expect(writeRawIdea).not.toHaveBeenCalled();
      expect(enqueue).not.toHaveBeenCalled();
      expect(screen.getByDisplayValue("my idea")).toBeTruthy();
    });

    it("online it is unchanged: the preview card, nothing written yet", async () => {
      previewOn();
      vi.mocked(enrichIdea).mockResolvedValueOnce({ markdown: "# Idea\n\nbody\n", model: "m" });
      renderScreen();
      const input = await screen.findByPlaceholderText("What's on your mind?");
      fireEvent.change(input, { target: { value: "my idea" } });
      fireEvent.click(screen.getByText("Save"));

      expect(await screen.findByText("Save")).toBeTruthy();
      expect(writeRawIdea).not.toHaveBeenCalled();
    });
  });

  describe("saved raw note waiting for enrichment (offline)", () => {
    async function captureOffline(text = "my idea") {
      vi.mocked(enrichIdeaInPlace).mockResolvedValueOnce({
        kind: "failed",
        transient: true,
        reason: "network down",
      });
      const view = renderScreen();
      const input = await screen.findByPlaceholderText("What's on your mind?");
      fireEvent.change(input, { target: { value: text } });
      fireEvent.click(screen.getByText("Save"));
      await screen.findByText("Saved");
      return view;
    }

    it("offers one optional Enrich button — and nothing that pushes the user to wait", async () => {
      await captureOffline();
      expect(screen.getByText(/Enriching is optional/)).toBeTruthy();
      expect(screen.getByText("Enrich")).toBeTruthy();
      expect(screen.queryByText("Edit")).toBeNull();
      // A queued (transient) state is not the degraded wording.
      expect(screen.queryByText(/Your note is saved/)).toBeNull();
    });

    it("Enrich re-runs enrichment on the saved note and closes on success", async () => {
      const { navigation } = await captureOffline();
      vi.mocked(enrichIdeaInPlace).mockClear();
      fireEvent.click(screen.getByText("Enrich"));
      await waitFor(() => expect(enrichIdeaInPlace).toHaveBeenCalledTimes(1));
      expect(enrichIdeaInPlace).toHaveBeenCalledWith(
        expect.objectContaining({ filepath: "file:///v/Ideas/my-idea.md", text: "my idea" }),
      );
      await waitFor(() => expect(navigation.goBack).toHaveBeenCalled());
    });

    it("Enrich that fails offline again keeps the button available", async () => {
      await captureOffline();
      vi.mocked(enrichIdeaInPlace).mockResolvedValueOnce({
        kind: "failed",
        transient: true,
        reason: "still offline",
      });
      fireEvent.click(screen.getByText("Enrich"));
      await waitFor(() => expect(enrichIdeaInPlace).toHaveBeenCalledTimes(2));
      expect(await screen.findByText("Enrich")).toBeTruthy();
      expect(screen.queryByText("Edit")).toBeNull();
    });

    it("offers nothing once enrichment has landed (conflict notice only)", async () => {
      vi.mocked(enrichIdeaInPlace).mockResolvedValueOnce({ kind: "conflict" });
      renderScreen();
      const input = await screen.findByPlaceholderText("What's on your mind?");
      fireEvent.change(input, { target: { value: "my idea" } });
      fireEvent.click(screen.getByText("Save"));
      await screen.findByText("Saved");
      expect(screen.queryByText("Enrich")).toBeNull();
      expect(screen.queryByText("Edit")).toBeNull();
    });
  });

  it("submitting-phase label names the configured backend, not a hardcoded OmniRoute", async () => {
    // Blocking-preview path (previewBeforeSave: true) calls enrichIdea
    // directly, which is where the "submitting" phase is actually visible —
    // the default save-first path resolves too fast in tests to observe it.
    vi.mocked(getSettings).mockResolvedValueOnce({
      previewBeforeSave: true,
      activeProviderId: "relais",
    } as Awaited<ReturnType<typeof getSettings>>);
    let resolveEnrich!: (v: { markdown: string; model: string }) => void;
    vi.mocked(enrichIdea).mockReturnValueOnce(
      new Promise((res) => {
        resolveEnrich = res;
      }),
    );

    renderScreen();
    const input = await screen.findByPlaceholderText("What's on your mind?");
    fireEvent.change(input, { target: { value: "my idea" } });
    fireEvent.click(screen.getByText("Save"));

    expect(
      await screen.findByText("Saving your note and tidying it up on this device…"),
    ).toBeTruthy();
    expect(screen.queryByText("Saving your note and tidying it up with OmniRoute…")).toBeNull();

    resolveEnrich({ markdown: "# My Idea\n\nbody\n", model: "local-model" });
  });
});

// ── Edit during "submitting" — the non-blocking escape hatch ──────────────────

/** A promise the test resolves by hand, so the enrichment can be held in
 * flight while the Edit affordance is exercised. */
function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void } {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

describe("CaptureScreen — Edit during enrichment", () => {
  it("idea: restores the draft and ignores the enrichment that lands afterwards", async () => {
    const enrich = deferred<{ kind: "updated"; markdown: string }>();
    vi.mocked(enrichIdeaInPlace).mockReturnValueOnce(
      enrich.promise as ReturnType<typeof enrichIdeaInPlace>,
    );

    const { navigation } = renderScreen();
    const input = await screen.findByPlaceholderText("What's on your mind?");
    fireEvent.change(input, { target: { value: "my idea" } });
    fireEvent.click(screen.getByText("Save"));

    // The raw note is already on disk; the input was cleared by save-first.
    await waitFor(() => expect(writeRawIdea).toHaveBeenCalled());
    fireEvent.click(await screen.findByText("Edit"));

    // Back to an editable draft carrying the user's original text.
    expect(await screen.findByDisplayValue("my idea")).toBeTruthy();

    // The abandoned call lands late — it must not steer the screen.
    enrich.resolve({ kind: "updated", markdown: "# Enriched\n" });
    await waitFor(() => expect(screen.getByDisplayValue("my idea")).toBeTruthy());
    expect(navigation.goBack).not.toHaveBeenCalled();
    expect(screen.queryByText("Saved")).toBeNull();
  });

  it("idea: a draft that becomes readable during a re-edit stays out of the saved note", async () => {
    vi.mocked(loadDraft).mockResolvedValueOnce("locked");
    vi.mocked(enrichIdeaInPlace).mockReturnValueOnce(
      deferred<never>().promise as ReturnType<typeof enrichIdeaInPlace>,
    );
    renderScreen();
    const input = await screen.findByPlaceholderText("What's on your mind?");
    fireEvent.change(input, { target: { value: "my idea" } });
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() => expect(writeRawIdea).toHaveBeenCalled());
    vi.mocked(loadDraft).mockResolvedValue({ text: "OLD", transcript: "", ocrText: "", savedAt: 1 });
    try {
      fireEvent.click(await screen.findByText("Edit"));
      await screen.findByDisplayValue("my idea");
      await new Promise((r) => setTimeout(r, 2300)); // one retry interval
      expect(screen.getByDisplayValue("my idea")).toBeTruthy();
    } finally {
      vi.mocked(loadDraft).mockResolvedValue(null);
    }
  });

  it("idea: resubmitting after Edit overwrites the same file instead of writing a twin", async () => {
    const enrich = deferred<{ kind: "updated"; markdown: string }>();
    vi.mocked(enrichIdeaInPlace).mockReturnValueOnce(
      enrich.promise as ReturnType<typeof enrichIdeaInPlace>,
    );

    renderScreen();
    const input = await screen.findByPlaceholderText("What's on your mind?");
    fireEvent.change(input, { target: { value: "my idea" } });
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() => expect(writeRawIdea).toHaveBeenCalledTimes(1));
    fireEvent.click(await screen.findByText("Edit"));

    const reopened = await screen.findByDisplayValue("my idea");
    fireEvent.change(reopened, { target: { value: "my edited idea" } });
    fireEvent.click(screen.getByText("Save"));

    await waitFor(() => expect(rewriteRawIdea).toHaveBeenCalled());
    expect(rewriteRawIdea).toHaveBeenCalledWith(
      expect.objectContaining({
        text: "my edited idea",
        filepath: "file:///v/Ideas/my-idea.md",
      }),
      expect.anything(),
    );
    // The whole point: no second raw write, so no orphaned -2.md.
    expect(writeRawIdea).toHaveBeenCalledTimes(1);
  });

  it("idea: a resubmit after Edit keeps the attachments the first submit already wrote", async () => {
    // `pending` is cleared the moment the raw note lands, so the resubmit's
    // persistAttachments() has nothing to return — without the preserved refs
    // the rewritten note drops its embeds and orphans the binaries on disk.
    const ref = { kind: "image" as const, rel: "../Photos/sketch.png", filename: "sketch.png" };
    vi.mocked(persistAttachments).mockResolvedValueOnce([ref]).mockResolvedValue([]);
    const enrich = deferred<{ kind: "updated"; markdown: string }>();
    vi.mocked(enrichIdeaInPlace).mockReturnValueOnce(
      enrich.promise as ReturnType<typeof enrichIdeaInPlace>,
    );

    renderScreen();
    const input = await screen.findByPlaceholderText("What's on your mind?");
    fireEvent.change(input, { target: { value: "my idea" } });
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() => expect(writeRawIdea).toHaveBeenCalledTimes(1));
    expect(vi.mocked(writeRawIdea).mock.calls[0][0].attachments).toEqual([ref]);

    fireEvent.click(await screen.findByText("Edit"));
    const reopened = await screen.findByDisplayValue("my idea");
    fireEvent.change(reopened, { target: { value: "my edited idea" } });
    fireEvent.click(screen.getByText("Save"));

    await waitFor(() =>
      expect(rewriteRawIdea).toHaveBeenCalledWith(
        expect.objectContaining({ text: "my edited idea" }),
        expect.anything(),
      ),
    );
    const resubmit = vi
      .mocked(rewriteRawIdea)
      .mock.calls.find((c) => c[0].text === "my edited idea");
    expect(resubmit?.[0].attachments).toEqual([ref]);
  });

  it("idea: Edit bumps the raw note's mtime so the in-flight enrichment can't land", async () => {
    // Edit itself touches no file, so the enrichment fired before it would find
    // a matching mtime and write the result the user walked away from. Writing
    // the same raw draft back invalidates that call's baseline instead.
    const enrich = deferred<{ kind: "updated"; markdown: string }>();
    vi.mocked(enrichIdeaInPlace).mockReturnValueOnce(
      enrich.promise as ReturnType<typeof enrichIdeaInPlace>,
    );

    renderScreen();
    const input = await screen.findByPlaceholderText("What's on your mind?");
    fireEvent.change(input, { target: { value: "my idea" } });
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() => expect(enrichIdeaInPlace).toHaveBeenCalled());
    expect(rewriteRawIdea).not.toHaveBeenCalled();

    fireEvent.click(await screen.findByText("Edit"));

    // Same file, same content — the write exists only to move the mtime, and it
    // has to happen while the enrichment is still in flight to be of any use.
    await waitFor(() =>
      expect(rewriteRawIdea).toHaveBeenCalledWith(
        expect.objectContaining({ filepath: "file:///v/Ideas/my-idea.md", text: "my idea" }),
        expect.anything(),
      ),
    );
  });

  it("idea: Edit during a saved-screen Re-enrich does NOT rewrite the note", async () => {
    // Re-enrich publishes a SYNTHETIC rawWriteRef (no write happens — it only
    // hands Edit the already-known filepath) and a draft holding the ORIGINAL
    // raw text. Bumping the mtime there would overwrite whatever is on disk
    // now — the enriched note, or a newer Syncthing-synced one — with a raw
    // stub. Real data loss, so the bump must be skipped in this path.
    vi.mocked(enrichIdeaInPlace).mockResolvedValueOnce({
      kind: "failed",
      transient: false,
      reason: "no api key",
    });
    const reEnrich = deferred<{ kind: "updated"; markdown: string }>();
    vi.mocked(enrichIdeaInPlace).mockReturnValueOnce(
      reEnrich.promise as ReturnType<typeof enrichIdeaInPlace>,
    );

    renderScreen();
    const input = await screen.findByPlaceholderText("What's on your mind?");
    fireEvent.change(input, { target: { value: "my idea" } });
    fireEvent.click(screen.getByText("Save"));

    // A permanent failure keeps the raw note and offers Re-enrich.
    fireEvent.click(await screen.findByText("Re-enrich"));
    fireEvent.click(await screen.findByText("Edit"));
    await screen.findByDisplayValue("my idea");

    expect(rewriteRawIdea).not.toHaveBeenCalled();
  });

  it("idea: an Edit-and-resubmit cycle keeps the note's original created time", async () => {
    // buildRawIdeaMarkdown defaults `now` to new Date(), so any rewrite that
    // doesn't pass one restamps `created` — the capture moment did not change
    // just because the text was edited.
    const enrich = deferred<{ kind: "updated"; markdown: string }>();
    vi.mocked(enrichIdeaInPlace).mockReturnValueOnce(
      enrich.promise as ReturnType<typeof enrichIdeaInPlace>,
    );

    renderScreen();
    const input = await screen.findByPlaceholderText("What's on your mind?");
    fireEvent.change(input, { target: { value: "my idea" } });
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() => expect(writeRawIdea).toHaveBeenCalledTimes(1));
    const created = vi.mocked(writeRawIdea).mock.calls[0][1];
    expect(created).toBeInstanceOf(Date);

    fireEvent.click(await screen.findByText("Edit"));
    const reopened = await screen.findByDisplayValue("my idea");
    fireEvent.change(reopened, { target: { value: "my edited idea" } });
    fireEvent.click(screen.getByText("Save"));

    await waitFor(() =>
      expect(rewriteRawIdea).toHaveBeenCalledWith(
        expect.objectContaining({ text: "my edited idea" }),
        expect.anything(),
      ),
    );
    // Every rewrite in the cycle — the Edit-time mtime bump and the resubmit —
    // carries the first write's timestamp.
    for (const call of vi.mocked(rewriteRawIdea).mock.calls) {
      expect(call[1]).toBe(created);
    }
  });

  it("idea: an attachment still staged at Edit is embedded once, not twice", async () => {
    // persistAttachments memoizes by PickedAttachment identity, so a resubmit
    // can legitimately return the same ref the first submit preserved — the
    // merge has to collapse them or the note gets a doubled embed.
    const ref = { kind: "image" as const, rel: "../Photos/sketch.png", filename: "sketch.png" };
    vi.mocked(persistAttachments).mockResolvedValue([ref]);
    const enrich = deferred<{ kind: "updated"; markdown: string }>();
    vi.mocked(enrichIdeaInPlace).mockReturnValueOnce(
      enrich.promise as ReturnType<typeof enrichIdeaInPlace>,
    );

    renderScreen();
    const input = await screen.findByPlaceholderText("What's on your mind?");
    fireEvent.change(input, { target: { value: "my idea" } });
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() => expect(writeRawIdea).toHaveBeenCalledTimes(1));

    fireEvent.click(await screen.findByText("Edit"));
    const reopened = await screen.findByDisplayValue("my idea");
    fireEvent.change(reopened, { target: { value: "my edited idea" } });
    fireEvent.click(screen.getByText("Save"));

    await waitFor(() =>
      expect(rewriteRawIdea).toHaveBeenCalledWith(
        expect.objectContaining({ text: "my edited idea" }),
        expect.anything(),
      ),
    );
    const resubmit = vi
      .mocked(rewriteRawIdea)
      .mock.calls.find((c) => c[0].text === "my edited idea");
    expect(resubmit?.[0].attachments).toEqual([ref]);
  });

  it("journal: keeps the transcript and ignores the late enrichment", async () => {
    const enrich = deferred<{ markdown: string; model: string }>();
    vi.mocked(enrichJournal).mockReturnValueOnce(enrich.promise);

    renderScreen("journal");
    const input = await screen.findByPlaceholderText("Transcript — speak or type");
    fireEvent.change(input, { target: { value: "walked the dog" } });
    fireEvent.click(screen.getByText("Save"));

    fireEvent.click(await screen.findByText("Edit"));
    expect(await screen.findByDisplayValue("walked the dog")).toBeTruthy();

    enrich.resolve({ markdown: "# Journal\n", model: "m" });
    await waitFor(() => expect(screen.getByDisplayValue("walked the dog")).toBeTruthy());
    // No preview card — the abandoned result never reached the UI.
    expect(screen.queryByText("Preview")).toBeNull();
  });

  it("person: keeps the card text and ignores the late enrichment", async () => {
    const enrich = deferred<{ markdown: string; model: string }>();
    vi.mocked(enrichPerson).mockReturnValueOnce(enrich.promise);

    renderScreen("person");
    const input = await screen.findByPlaceholderText("Card text — scan or type");
    fireEvent.change(input, { target: { value: "Ada Lovelace" } });
    fireEvent.click(screen.getByText("Save"));

    fireEvent.click(await screen.findByText("Edit"));
    expect(await screen.findByDisplayValue("Ada Lovelace")).toBeTruthy();

    enrich.resolve({ markdown: "# Ada\n", model: "m" });
    await waitFor(() => expect(screen.getByDisplayValue("Ada Lovelace")).toBeTruthy());
    expect(screen.queryByText("Preview")).toBeNull();
  });

  it("journal: a late enrichment FAILURE is also swallowed after Edit", async () => {
    // Without the guard, handleCaptureError would queue the capture and wipe
    // the transcript the user just returned to editing.
    let reject!: (e: Error) => void;
    vi.mocked(enrichJournal).mockReturnValueOnce(
      new Promise((_res, rej) => {
        reject = rej;
      }),
    );

    renderScreen("journal");
    const input = await screen.findByPlaceholderText("Transcript — speak or type");
    fireEvent.change(input, { target: { value: "walked the dog" } });
    fireEvent.click(screen.getByText("Save"));
    fireEvent.click(await screen.findByText("Edit"));

    reject(new Error("network down"));
    await waitFor(() => expect(screen.getByDisplayValue("walked the dog")).toBeTruthy());
    expect(screen.queryByText("Offline — capture queued.")).toBeNull();
  });
});

describe("CaptureScreen — Edit race conditions", () => {
  it("a stale enrichment from the FIRST submit cannot drive the screen after a resubmit", async () => {
    // The bug a boolean abort flag has: the second submit clears the flag, which
    // un-cancels call #1, whose late resolution then closed the screen.
    const first = deferred<{ kind: "updated"; markdown: string }>();
    const second = deferred<{ kind: "updated"; markdown: string }>();
    vi.mocked(enrichIdeaInPlace)
      .mockReturnValueOnce(first.promise as ReturnType<typeof enrichIdeaInPlace>)
      .mockReturnValueOnce(second.promise as ReturnType<typeof enrichIdeaInPlace>);

    const { navigation } = renderScreen();
    const input = await screen.findByPlaceholderText("What's on your mind?");
    fireEvent.change(input, { target: { value: "my idea" } });
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() => expect(writeRawIdea).toHaveBeenCalled());

    fireEvent.click(await screen.findByText("Edit"));
    const reopened = await screen.findByDisplayValue("my idea");
    fireEvent.change(reopened, { target: { value: "my edited idea" } });
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() => expect(rewriteRawIdea).toHaveBeenCalled());

    // Submit #1's abandoned call finally lands, while #2 is still in flight.
    first.resolve({ kind: "updated", markdown: "# Stale\n" });
    await waitFor(() => expect(screen.getByText(/tidying it up/)).toBeTruthy());
    expect(navigation.goBack).not.toHaveBeenCalled();

    // Submit #2 still owns the screen and completes normally.
    second.resolve({ kind: "updated", markdown: "# Fresh\n" });
    await waitFor(() => expect(navigation.goBack).toHaveBeenCalledTimes(1));
  });

  it("Edit tapped BEFORE the raw write resolves still routes the resubmit to rewriteRawIdea", async () => {
    // editingFilepath comes from the write's own result, so Edit has to wait for
    // it — otherwise the resubmit writes a second file and orphans the first.
    const write = deferred<{
      filepath: string;
      slug: string;
      mtime: number;
      markdown: string;
    }>();
    vi.mocked(writeRawIdea).mockReturnValueOnce(
      write.promise as ReturnType<typeof writeRawIdea>,
    );

    renderScreen();
    const input = await screen.findByPlaceholderText("What's on your mind?");
    fireEvent.change(input, { target: { value: "my idea" } });
    fireEvent.click(screen.getByText("Save"));

    // Tap Edit while the write is still in flight.
    fireEvent.click(await screen.findByText("Edit"));
    write.resolve({
      filepath: "file:///v/Ideas/my-idea.md",
      slug: "my-idea",
      mtime: 111,
      markdown: "---\nstatus: pending-enrich\n---\nmy idea\n",
    });

    const reopened = await screen.findByDisplayValue("my idea");
    fireEvent.change(reopened, { target: { value: "my edited idea" } });
    fireEvent.click(screen.getByText("Save"));

    await waitFor(() => expect(rewriteRawIdea).toHaveBeenCalled());
    expect(rewriteRawIdea).toHaveBeenCalledWith(
      expect.objectContaining({ filepath: "file:///v/Ideas/my-idea.md" }),
      expect.anything(),
    );
    expect(writeRawIdea).toHaveBeenCalledTimes(1);
  });

  it("the interrupted write's own continuation does not clear the restored draft", async () => {
    const write = deferred<{
      filepath: string;
      slug: string;
      mtime: number;
      markdown: string;
    }>();
    vi.mocked(writeRawIdea).mockReturnValueOnce(
      write.promise as ReturnType<typeof writeRawIdea>,
    );

    renderScreen();
    const input = await screen.findByPlaceholderText("What's on your mind?");
    fireEvent.change(input, { target: { value: "my idea" } });
    fireEvent.click(screen.getByText("Save"));
    fireEvent.click(await screen.findByText("Edit"));

    write.resolve({
      filepath: "file:///v/Ideas/my-idea.md",
      slug: "my-idea",
      mtime: 111,
      markdown: "---\nstatus: pending-enrich\n---\nmy idea\n",
    });

    // The superseded write must not run its post-write bookkeeping.
    expect(await screen.findByDisplayValue("my idea")).toBeTruthy();
    await waitFor(() => expect(recordCapture).not.toHaveBeenCalled());
  });
});

describe("CaptureScreen — Edit during a multi-await continuation", () => {
  it("Edit landing between the raw write and recordCapture still routes the resubmit to rewriteRawIdea", async () => {
    // recordCapture resolves AFTER the Edit tap: the continuation resumes and
    // would clear editingFilepath, undoing the tap and orphaning a duplicate.
    const record = deferred<void>();
    vi.mocked(recordCapture).mockReturnValueOnce(record.promise);

    renderScreen();
    const input = await screen.findByPlaceholderText("What's on your mind?");
    fireEvent.change(input, { target: { value: "my idea" } });
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() => expect(recordCapture).toHaveBeenCalled());

    fireEvent.click(await screen.findByText("Edit"));
    await screen.findByDisplayValue("my idea");
    record.resolve();

    const reopened = await screen.findByDisplayValue("my idea");
    fireEvent.change(reopened, { target: { value: "my edited idea" } });
    fireEvent.click(screen.getByText("Save"));

    await waitFor(() => expect(rewriteRawIdea).toHaveBeenCalled());
    expect(rewriteRawIdea).toHaveBeenCalledWith(
      expect.objectContaining({ filepath: "file:///v/Ideas/my-idea.md" }),
      expect.anything(),
    );
    expect(writeRawIdea).toHaveBeenCalledTimes(1);
  });

  it("Edit landing mid raw-journal-save does not wipe the restored draft or the saved draft file", async () => {
    // The offline path writes the raw entry and then clears every input — including
    // the draft the user just went back to editing, if Edit landed mid-write.
    const written = deferred<Awaited<ReturnType<typeof saveRawJournalOffline>>>();
    vi.mocked(enrichJournal).mockRejectedValueOnce(new Error("network down"));
    vi.mocked(saveRawJournalOffline).mockReturnValueOnce(written.promise);

    renderScreen("journal");
    const input = await screen.findByPlaceholderText("Transcript — speak or type");
    fireEvent.change(input, { target: { value: "walked the dog" } });
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() => expect(saveRawJournalOffline).toHaveBeenCalled());

    fireEvent.click(await screen.findByText("Edit"));
    written.resolve({
      id: "k3x9a-q7w2",
      date: "2026-12-03",
      filepath: "file:///v/Journal/2026-12-03.md",
      markdown: "DAYFILE",
      queued: true,
      historyWrite: Promise.resolve(),
    });

    await waitFor(() => expect(screen.getByDisplayValue("walked the dog")).toBeTruthy());
    expect(screen.queryByText("Saved")).toBeNull();
    expect(clearDraftMock).not.toHaveBeenCalled();

    // The entry IS in the day file (the write was already in flight), so the next
    // Send must resume it — not append a second copy.
    vi.mocked(saveRawJournalOffline).mockClear();
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() => expect(editRawJournalEntry).toHaveBeenCalled());
    expect(editRawJournalEntry).toHaveBeenCalledWith(
      expect.objectContaining({ date: "2026-12-03", id: "k3x9a-q7w2", text: "walked the dog" }),
      expect.any(Object),
    );
    expect(saveRawJournalOffline).not.toHaveBeenCalled();
  });

  it("Edit landing during persistAttachments writes no note at all, so the resubmit writes exactly one", async () => {
    // The earliest await in the save-first path, upstream of rawWriteRef being
    // published: an unguarded resume here writes note A anyway, and the
    // resubmit then writes note B — two files for one capture.
    const persisted = deferred<never[]>();
    vi.mocked(persistAttachments).mockReturnValueOnce(
      persisted.promise as ReturnType<typeof persistAttachments>,
    );

    renderScreen();
    const input = await screen.findByPlaceholderText("What's on your mind?");
    fireEvent.change(input, { target: { value: "my idea" } });
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() => expect(persistAttachments).toHaveBeenCalled());

    fireEvent.click(await screen.findByText("Edit"));
    persisted.resolve([]);

    const reopened = await screen.findByDisplayValue("my idea");
    fireEvent.change(reopened, { target: { value: "my edited idea" } });
    fireEvent.click(screen.getByText("Save"));

    await waitFor(() => expect(writeRawIdea).toHaveBeenCalled());
    // Nothing reached disk before the Edit, so this is a fresh capture — one
    // write total, and no rewrite of a file that was never created.
    expect(writeRawIdea).toHaveBeenCalledTimes(1);
    expect(writeRawIdea).toHaveBeenCalledWith(
      expect.objectContaining({ text: "my edited idea" }),
      expect.anything(),
      expect.anything(),
    );
    expect(rewriteRawIdea).not.toHaveBeenCalled();
  });

  it("double-tapping Edit runs the handler once, so a stale copy can't revert a newer submit", async () => {
    // Both taps land while the raw write is still in flight, so without an
    // in-flight guard BOTH continue past their awaits: two mtime-bump rewrites,
    // and the second handler's trailing setPhase("input") can fire after the
    // resubmit the first one enabled — quietly dropping a capture out of its
    // in-flight state.
    const write = deferred<{
      filepath: string;
      slug: string;
      mtime: number;
      markdown: string;
    }>();
    vi.mocked(writeRawIdea).mockReturnValueOnce(
      write.promise as ReturnType<typeof writeRawIdea>,
    );
    const enrich = deferred<{ kind: "updated"; markdown: string }>();
    vi.mocked(enrichIdeaInPlace).mockReturnValue(
      enrich.promise as ReturnType<typeof enrichIdeaInPlace>,
    );

    renderScreen();
    const input = await screen.findByPlaceholderText("What's on your mind?");
    fireEvent.change(input, { target: { value: "my idea" } });
    fireEvent.click(screen.getByText("Save"));

    const editButton = await screen.findByText("Edit");
    fireEvent.click(editButton);
    fireEvent.click(editButton);

    write.resolve({
      filepath: "file:///v/Ideas/my-idea.md",
      slug: "my-idea",
      mtime: 111,
      markdown: "---\nstatus: pending-enrich\n---\nmy idea\n",
    });

    const reopened = await screen.findByDisplayValue("my idea");
    await waitFor(() => expect(rewriteRawIdea).toHaveBeenCalledTimes(1));

    // The resubmit owns the screen from here; no stale Edit may pull it back.
    fireEvent.change(reopened, { target: { value: "my edited idea" } });
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() => expect(screen.getByText(/tidying it up/)).toBeTruthy());
    await Promise.resolve();
    expect(screen.getByText(/tidying it up/)).toBeTruthy();
  });

  it("a resumed submit waits for the interrupted recordCapture before rewriting history", async () => {
    // recordCapture and removeFromHistoryByFilepath are both read-modify-write
    // cycles over one AsyncStorage array. Interleaved, one side's write is lost:
    // either a duplicate row or the stale-titled one resurrected.
    const record = deferred<void>();
    vi.mocked(recordCapture).mockReturnValueOnce(record.promise);

    renderScreen();
    const input = await screen.findByPlaceholderText("What's on your mind?");
    fireEvent.change(input, { target: { value: "my idea" } });
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() => expect(recordCapture).toHaveBeenCalledTimes(1));

    fireEvent.click(await screen.findByText("Edit"));
    const reopened = await screen.findByDisplayValue("my idea");
    fireEvent.change(reopened, { target: { value: "my edited idea" } });
    fireEvent.click(screen.getByText("Save"));

    // The resubmit has already rewritten the note on disk, so it is past the
    // point where the unguarded version reached the history.
    await waitFor(() =>
      expect(rewriteRawIdea).toHaveBeenCalledWith(
        expect.objectContaining({ text: "my edited idea" }),
        expect.anything(),
      ),
    );
    expect(removeFromHistoryByFilepath).not.toHaveBeenCalled();

    record.resolve();
    await waitFor(() =>
      expect(removeFromHistoryByFilepath).toHaveBeenCalledWith("file:///v/Ideas/my-idea.md", "default"),
    );
    await waitFor(() => expect(recordCapture).toHaveBeenCalledTimes(2));
  });
});

describe("CaptureScreen (journal) — places", () => {
  // vi.clearAllMocks() keeps implementations, so a mockResolvedValue set here
  // would outlive the test — put the module default back explicitly.
  afterEach(() => {
    vi.mocked(getSettings).mockResolvedValue({
      previewBeforeSave: false,
    } as unknown as Awaited<ReturnType<typeof getSettings>>);
  });

  /** Type a place name into the meta sheet's Places field and press Add. */
  async function addPlace(name: string, lat: number, lon: number): Promise<void> {
    vi.mocked(resolvePlaceName).mockResolvedValueOnce({
      kind: "ok",
      place: name,
      coords: { lat, lon },
    });
    fireEvent.change(screen.getByPlaceholderText("Rud-Alpe, or https://maps.app.goo.gl/…"), {
      target: { value: name },
    });
    fireEvent.click(screen.getByText("Add"));
    await waitFor(() => expect(screen.getByText(name)).toBeTruthy());
  }

  it("shows the Places field for Journal captures only", async () => {
    renderScreen("journal");
    await screen.findByPlaceholderText("Transcript — speak or type");
    fireEvent.click(screen.getByLabelText("Add tags, location or files"));
    expect(await screen.findByText("Add tags, place or files")).toBeTruthy();
    expect(screen.getByPlaceholderText("Rud-Alpe, or https://maps.app.goo.gl/…")).toBeTruthy();
  });

  it("shows no Places field for Idea captures", async () => {
    renderScreen("idea");
    await screen.findByPlaceholderText("What's on your mind?");
    fireEvent.click(screen.getByLabelText("Add tags, location or files"));
    expect(await screen.findByText("Add tags, place or files")).toBeTruthy();
    expect(
      screen.queryByPlaceholderText("Rud-Alpe, or https://maps.app.goo.gl/…"),
    ).toBeNull();
  });

  it("writes both added places into the saved journal entry body", async () => {
    vi.mocked(getSettings).mockResolvedValue({
      previewBeforeSave: true,
    } as unknown as Awaited<ReturnType<typeof getSettings>>);
    vi.mocked(enrichJournal).mockResolvedValue({
      markdown: "# Travel day\n\nThree stops.\n",
      model: "test-model",
    } as unknown as Awaited<ReturnType<typeof enrichJournal>>);
    vi.mocked(appendJournal).mockResolvedValue({
      filepath: "file:///v/Journal/2026-08-11.md",
      markdown: "<day-file>",
    } as unknown as Awaited<ReturnType<typeof appendJournal>>);

    renderScreen("journal");
    const transcript = await screen.findByPlaceholderText("Transcript — speak or type");
    fireEvent.change(transcript, { target: { value: "three stops today" } });

    fireEvent.click(screen.getByLabelText("Add tags, location or files"));
    await screen.findByText("Add tags, place or files");
    await addPlace("Rud-Alpe", 47.2011, 10.1166);
    await addPlace("Lech", 47.2063, 10.1435);
    fireEvent.click(screen.getByText("Done"));

    fireEvent.click(screen.getByText("Save"));
    await waitFor(() => expect(screen.getByText("Save")).toBeTruthy());
    fireEvent.click(screen.getByText("Save"));

    await waitFor(() => expect(appendJournal).toHaveBeenCalled());
    const body = vi.mocked(appendJournal).mock.calls[0][1];
    expect(body).toContain("## Places");
    expect(body).toContain("[Rud-Alpe](geo:47.2011,10.1166)");
    expect(body).toContain("[Lech](geo:47.2063,10.1435)");
  });
});

// ── Modes this screen must never route into Contact ───────────────────────────

describe("CaptureScreen — no Contact fallthrough", () => {
  it("renders a note on the text surface, never the Contact card scanner", async () => {
    renderScreen("note");
    expect(await screen.findByPlaceholderText("What's on your mind?")).toBeTruthy();
    expect(screen.queryByText("Scan card")).toBeNull();
  });

  it("does nothing for a mode the screen doesn't serve (a malformed carnet://capture/:mode)", async () => {
    // photo/audio have their own screens. Before the explicit guard, submit's
    // unconditional person fallthrough ran Contact enrichment for ANY mode.
    renderScreen("photo");
    const input = await screen.findByPlaceholderText("Card text — scan or type");
    fireEvent.change(input, { target: { value: "not a card" } });
    fireEvent.click(screen.getByText("Save"));
    expect(await screen.findByText("Save")).toBeTruthy(); // back to input
    expect(enrichPerson).not.toHaveBeenCalled();
    expect(writeRawIdea).not.toHaveBeenCalled();
  });
});

// ── Note capture (note-capture-mode Task 8) ───────────────────────────────────

describe("CaptureScreen (note)", () => {
  // Every note is captured while Work is the active vault, so the pinned
  // root and the vaultContext below are Work's — not the default profile's
  // internal root, which is what an unpinned write would silently fall to.
  const WORK_CONTEXT = { profileId: "work", rootUri: "file:///work" };
  const NOTE_PATH = "file:///work/Notes/call-the-dentist.md";
  const RAW_NOTE = "---\nstatus: pending-enrich\ntags: [note]\n---\n- [ ] call the dentist\n";

  function workSettings(previewBeforeSave = false) {
    return {
      previewBeforeSave,
      captureFolderPath: "file:///work",
      vaultProfiles: [
        { id: "default", name: "Personal", rootUri: "file:///personal", createdAt: 0 },
        { id: "work", name: "Work", rootUri: "file:///work", createdAt: 1 },
      ],
      activeVaultProfileId: "work",
    } as Awaited<ReturnType<typeof getSettings>>;
  }

  // The Edit test at ~:836 installs a PERSISTENT enrichIdeaInPlace
  // implementation (mockReturnValue(deferred)), and vi.clearAllMocks keeps
  // implementations — without this reset every test appended after it
  // inherits a never-resolving enrichment. Restore the factory default.
  beforeEach(() => {
    vi.mocked(enrichIdeaInPlace).mockReset().mockResolvedValue({
      kind: "updated",
      markdown: "---\n---\n# My Idea\n\nmy idea\n",
    });
    vi.mocked(getSettings).mockResolvedValue(workSettings());
    vi.mocked(writeRawIdea).mockResolvedValueOnce({
      filepath: NOTE_PATH,
      slug: "call-the-dentist",
      mtime: 111,
      markdown: RAW_NOTE,
    });
  });

  it("save-first Send writes the raw note as a note into the pinned vault and enriches it with the note prompt", async () => {
    const { navigation } = renderScreen("note");
    const input = await screen.findByPlaceholderText("What's on your mind?");
    fireEvent.change(input, { target: { value: "Weekend errands\n- [ ] call the dentist" } });
    fireEvent.click(screen.getByText("Save"));

    await waitFor(() => expect(navigation.goBack).toHaveBeenCalled());
    expect(writeRawIdea).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "note", text: "Weekend errands\n- [ ] call the dentist" }),
      expect.any(Date),
      expect.objectContaining({ uri: "file:///work" }),
    );
    expect(enrichIdeaInPlace).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "note", filepath: NOTE_PATH, vaultContext: WORK_CONTEXT }),
    );
    expect(recordCapture).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "note", title: "Weekend errands", filepath: NOTE_PATH }),
      "work",
    );
    expect(enrichIdea).not.toHaveBeenCalled();
    expect(enrichPerson).not.toHaveBeenCalled();
    expect(clearDraft).toHaveBeenCalledWith("note", "work");
  });

  it("stays save-first with previewBeforeSave on — a Note never enters the idea preview", async () => {
    vi.mocked(getSettings).mockResolvedValue(workSettings(true));
    const { navigation } = renderScreen("note");
    const input = await screen.findByPlaceholderText("What's on your mind?");
    fireEvent.change(input, { target: { value: "- [ ] call the dentist" } });
    fireEvent.click(screen.getByText("Save"));

    await waitFor(() => expect(navigation.goBack).toHaveBeenCalled());
    expect(writeRawIdea).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "note", text: "- [ ] call the dentist" }),
      expect.any(Date),
      expect.objectContaining({ uri: "file:///work" }),
    );
    // The preview path's blocking enrichIdea (→ confirmSaveIdea → Ideas/) never runs.
    expect(enrichIdea).not.toHaveBeenCalled();
  });

  it("queues a transient enrichment failure as a note row, never an idea row", async () => {
    vi.mocked(enrichIdeaInPlace).mockResolvedValueOnce({
      kind: "failed",
      transient: true,
      reason: "network down",
    });
    renderScreen("note");
    const input = await screen.findByPlaceholderText("What's on your mind?");
    fireEvent.change(input, { target: { value: "- [ ] call the dentist" } });
    fireEvent.click(screen.getByText("Save"));

    // An in-place retry of the raw note already on disk, in the vault it was
    // captured into — the drain must neither write a twin nor follow a later
    // profile switch.
    await waitFor(() =>
      expect(enqueue).toHaveBeenCalledWith(
        expect.objectContaining({
          mode: "note",
          text: "- [ ] call the dentist",
          filepath: NOTE_PATH,
          baselineMtime: 111,
          baselineContent: RAW_NOTE,
          vaultContext: WORK_CONTEXT,
        }),
      ),
    );
  });
});

describe("CaptureScreen (person) — offline", () => {
  /** What dispatcher raises when there is no connection: a plain network
   * error, which captureErrorDecision classifies as transient. */
  const OFFLINE = new Error("OmniRoute network error — no connection");

  async function capturePersonOffline() {
    vi.mocked(enrichPerson).mockRejectedValueOnce(OFFLINE);
    const view = renderScreen("person");
    const input = await screen.findByPlaceholderText("Card text — scan or type");
    fireEvent.change(input, { target: { value: "Ada Lovelace" } });
    fireEvent.click(screen.getByText("Save"));
    await screen.findByText("Saved");
    return view;
  }

  it("saves a raw note instead of parking the capture in the opaque queue", async () => {
    await capturePersonOffline();
    expect(saveRawPersonOffline).toHaveBeenCalledWith(
      expect.objectContaining({
        person: expect.objectContaining({ ocrResult: "Ada Lovelace" }),
      }),
    );
    // The retry is queued INSIDE saveRawPersonOffline, against the note on
    // disk — the screen must not also enqueue a second, note-less copy.
    expect(enqueue).not.toHaveBeenCalled();
    expect(screen.getByText(/Enriching is optional/)).toBeTruthy();
    expect(screen.queryByText("Offline — capture queued.")).toBeNull();
  });

  it("offers a single optional Enrich — no Edit", async () => {
    await capturePersonOffline();
    expect(screen.getByText("Enrich")).toBeTruthy();
    expect(screen.queryByText("Edit")).toBeNull();
  });

  it("Enrich enriches the saved note in place and closes on success", async () => {
    const { navigation } = await capturePersonOffline();
    fireEvent.click(screen.getByText("Enrich"));
    await waitFor(() => expect(enrichRawPersonInPlace).toHaveBeenCalledTimes(1));
    expect(enrichRawPersonInPlace).toHaveBeenCalledWith(
      expect.objectContaining({
        filepath: "file:///v/People/ada-lovelace.md",
        person: expect.objectContaining({ ocrResult: "Ada Lovelace" }),
      }),
    );
    await waitFor(() => expect(navigation.goBack).toHaveBeenCalled());
  });

  it("Edit tapped mid raw-person-write resumes that note instead of writing a second", async () => {
    const written = deferred<Awaited<ReturnType<typeof saveRawPersonOffline>>>();
    vi.mocked(enrichPerson).mockRejectedValueOnce(OFFLINE);
    vi.mocked(saveRawPersonOffline).mockReturnValueOnce(written.promise);
    renderScreen("person");
    const input = await screen.findByPlaceholderText("Card text — scan or type");
    fireEvent.change(input, { target: { value: "Ada Lovelace" } });
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() => expect(saveRawPersonOffline).toHaveBeenCalled());

    fireEvent.click(await screen.findByText("Edit"));
    written.resolve({
      filepath: "file:///v/People/ada-lovelace.md",
      mtime: 5,
      markdown: "RAW",
      queued: true,
      historyWrite: Promise.resolve(),
    });
    await waitFor(() => expect(screen.getByDisplayValue("Ada Lovelace")).toBeTruthy());
    expect(screen.queryByText("Saved")).toBeNull();

    vi.mocked(saveRawPersonOffline).mockClear();
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() => expect(saveRawPersonOffline).toHaveBeenCalled());
    expect(saveRawPersonOffline).toHaveBeenCalledWith(
      expect.objectContaining({ resumeFilepath: "file:///v/People/ada-lovelace.md" }),
    );
  });

  it("Edit tapped DURING Enrich restores the saved words and resumes the same note", async () => {
    // The saved flow has already cleared the form, so Edit must put it back —
    // and aim the next Send at the raw note, or it overwrites that note's words
    // with whatever the user types into an empty form.
    await capturePersonOffline();
    const enriching = deferred<Awaited<ReturnType<typeof enrichRawPersonInPlace>>>();
    vi.mocked(enrichRawPersonInPlace).mockReturnValueOnce(enriching.promise);
    fireEvent.click(screen.getByText("Enrich"));
    await waitFor(() => expect(enrichRawPersonInPlace).toHaveBeenCalled());

    fireEvent.click(await screen.findByText("Edit"));
    expect(await screen.findByDisplayValue("Ada Lovelace")).toBeTruthy();

    vi.mocked(saveRawPersonOffline).mockClear();
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() => expect(saveRawPersonOffline).toHaveBeenCalled());
    expect(saveRawPersonOffline).toHaveBeenCalledWith(
      expect.objectContaining({
        resumeFilepath: "file:///v/People/ada-lovelace.md",
        person: expect.objectContaining({ ocrResult: "Ada Lovelace" }),
      }),
    );
    enriching.resolve({ kind: "updated", markdown: "# Ada\n" });
  });

  it("a permanent failure still surfaces its message and keeps the form (no raw note)", async () => {
    const { isPermanentError } = await import("../lib/dispatcher");
    vi.mocked(isPermanentError).mockReturnValueOnce(true);
    vi.mocked(enrichPerson).mockRejectedValueOnce(new Error("bad api key"));
    renderScreen("person");
    const input = await screen.findByPlaceholderText("Card text — scan or type");
    fireEvent.change(input, { target: { value: "Ada Lovelace" } });
    fireEvent.click(screen.getByText("Save"));

    expect(await screen.findByText("bad api key")).toBeTruthy();
    expect(saveRawPersonOffline).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue("Ada Lovelace")).toBeTruthy();
  });
});

describe("CaptureScreen (journal) — offline", () => {
  const OFFLINE = new Error("OmniRoute network error — no connection");

  async function captureJournalOffline(value = "walked to the office") {
    vi.mocked(enrichJournal).mockRejectedValueOnce(OFFLINE);
    const view = renderScreen("journal");
    const input = await screen.findByPlaceholderText("Transcript — speak or type");
    fireEvent.change(input, { target: { value } });
    fireEvent.click(screen.getByText("Save"));
    await screen.findByText("Saved");
    return view;
  }

  it("writes the raw entry into today's day file instead of the opaque queue", async () => {
    await captureJournalOffline();
    expect(saveRawJournalOffline).toHaveBeenCalledWith(
      expect.objectContaining({
        entry: expect.objectContaining({ text: "walked to the office" }),
      }),
    );
    // The retry is queued INSIDE saveRawJournalOffline, against the entry in the
    // file — the screen must not also enqueue a second, entry-less copy.
    expect(enqueue).not.toHaveBeenCalled();
    expect(screen.getByText(/Enriching is optional/)).toBeTruthy();
    expect(screen.queryByText("Offline — capture queued.")).toBeNull();
  });

  it("offers a single optional Enrich — no Edit — and clears the form", async () => {
    await captureJournalOffline();
    expect(screen.getByText("Enrich")).toBeTruthy();
    expect(screen.queryByText("Edit")).toBeNull();
    expect(clearDraftMock).toHaveBeenCalled();
  });

  it("Enrich enriches that entry in place and closes on success", async () => {
    const { navigation } = await captureJournalOffline();
    fireEvent.click(screen.getByText("Enrich"));
    await waitFor(() => expect(finishJournalEntry).toHaveBeenCalledTimes(1));
    expect(finishJournalEntry).toHaveBeenCalledWith(
      expect.objectContaining({ date: "2026-12-03", id: "k3x9a-q7w2" }),
      expect.any(Object),
    );
    await waitFor(() => expect(navigation.goBack).toHaveBeenCalled());
    // The index is refreshed from the WHOLE day file the enrichment produced.
    expect(upsertNoteInIndex).toHaveBeenCalledWith(
      "file:///v/Journal/2026-12-03.md",
      "ENRICHED DAY",
      expect.anything(),
    );
  });

  it("Enrich that fails offline again keeps the button", async () => {
    await captureJournalOffline();
    vi.mocked(finishJournalEntry).mockResolvedValueOnce({
      kind: "failed",
      transient: true,
      reason: "still offline",
    });
    fireEvent.click(screen.getByText("Enrich"));
    await waitFor(() => expect(finishJournalEntry).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("Enrich")).toBeTruthy();
    expect(screen.queryByText("Edit")).toBeNull();
  });

  it("a permanent failure on Enrich shows the degraded wording and Re-enrich", async () => {
    await captureJournalOffline();
    vi.mocked(finishJournalEntry).mockResolvedValueOnce({
      kind: "failed",
      transient: false,
      reason: "bad api key",
    });
    fireEvent.click(screen.getByText("Enrich"));
    expect(await screen.findByText(/bad api key/)).toBeTruthy();
    expect(screen.getByText("Re-enrich")).toBeTruthy();
  });

  it("an entry deleted in Obsidian is reported as kept-as-is, with no Enrich", async () => {
    await captureJournalOffline();
    vi.mocked(finishJournalEntry).mockResolvedValueOnce({ kind: "missing" });
    fireEvent.click(screen.getByText("Enrich"));
    expect(await screen.findByText(/your version was kept/)).toBeTruthy();
    expect(screen.queryByText("Enrich")).toBeNull();
  });

  it("Edit on an entry that is gone from the file falls back to a brand-new capture", async () => {
    await captureJournalOffline();
    const enriching = deferred<Awaited<ReturnType<typeof finishJournalEntry>>>();
    vi.mocked(finishJournalEntry).mockReturnValueOnce(enriching.promise);
    fireEvent.click(screen.getByText("Enrich"));
    await waitFor(() => expect(finishJournalEntry).toHaveBeenCalled());
    fireEvent.click(await screen.findByText("Edit"));
    await screen.findByDisplayValue("walked to the office");

    vi.mocked(saveRawJournalOffline).mockClear();
    // The user deleted that entry in Obsidian meanwhile.
    vi.mocked(editRawJournalEntry).mockResolvedValueOnce(null);
    vi.mocked(enrichJournal).mockRejectedValueOnce(OFFLINE);
    fireEvent.click(screen.getByText("Save"));

    // Nothing to resume, so the words are captured again rather than lost.
    await waitFor(() => expect(saveRawJournalOffline).toHaveBeenCalledTimes(1));
    enriching.resolve({ kind: "cancelled" });
  });

  it("a draft that becomes readable while the saved entry is re-edited stays out of it", async () => {
    vi.mocked(loadDraft).mockResolvedValueOnce("locked");
    await captureJournalOffline("walked to the office");
    vi.mocked(finishJournalEntry).mockReturnValueOnce(
      deferred<Awaited<ReturnType<typeof finishJournalEntry>>>().promise,
    );
    fireEvent.click(screen.getByText("Enrich"));
    await waitFor(() => expect(finishJournalEntry).toHaveBeenCalled());
    vi.mocked(loadDraft).mockResolvedValue({ text: "", transcript: "OLD", ocrText: "", savedAt: 1 });
    try {
      fireEvent.click(await screen.findByText("Edit"));
      await screen.findByDisplayValue("walked to the office");
      await new Promise((r) => setTimeout(r, 2300)); // one retry interval
      expect(screen.getByDisplayValue("walked to the office")).toBeTruthy();
    } finally {
      vi.mocked(loadDraft).mockResolvedValue(null);
    }
  });

  it("Edit tapped DURING Enrich restores the saved words and resumes the same entry", async () => {
    await captureJournalOffline("walked to the office");
    const enriching = deferred<Awaited<ReturnType<typeof finishJournalEntry>>>();
    vi.mocked(finishJournalEntry).mockReturnValueOnce(enriching.promise);
    fireEvent.click(screen.getByText("Enrich"));
    await waitFor(() => expect(finishJournalEntry).toHaveBeenCalled());

    fireEvent.click(await screen.findByText("Edit"));
    expect(await screen.findByDisplayValue("walked to the office")).toBeTruthy();

    // The abandoned enrichment must not land on words being rewritten.
    const apply = vi.mocked(finishJournalEntry).mock.calls[0][0].shouldApply;
    expect(apply?.()).toBe(false);

    vi.mocked(saveRawJournalOffline).mockClear();
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() => expect(editRawJournalEntry).toHaveBeenCalled());
    expect(editRawJournalEntry).toHaveBeenCalledWith(
      expect.objectContaining({ id: "k3x9a-q7w2", text: "walked to the office" }),
      expect.any(Object),
    );
    // Resumed — never a second raw entry beside the first.
    expect(saveRawJournalOffline).not.toHaveBeenCalled();
    enriching.resolve({ kind: "cancelled" });
  });

  it("Edit tapped during the enrichment that follows an Edit-then-Send resumes the entry again", async () => {
    await captureJournalOffline("walked to the ofice");
    const first = deferred<Awaited<ReturnType<typeof finishJournalEntry>>>();
    vi.mocked(finishJournalEntry).mockReturnValueOnce(first.promise);
    fireEvent.click(screen.getByText("Enrich"));
    await waitFor(() => expect(finishJournalEntry).toHaveBeenCalledTimes(1));

    // First Edit (mid-enrichment): restores the words and aims Send at the entry.
    fireEvent.click(await screen.findByText("Edit"));
    const input = (await screen.findByPlaceholderText("Transcript — speak or type")) as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "walked to the office" } });

    const second = deferred<Awaited<ReturnType<typeof finishJournalEntry>>>();
    vi.mocked(finishJournalEntry).mockReturnValueOnce(second.promise);
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() => expect(editRawJournalEntry).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(finishJournalEntry).toHaveBeenCalledTimes(2));

    // The Send cleared the form and dropped the edit target; Edit must restore both.
    fireEvent.click(await screen.findByText("Edit"));
    expect(await screen.findByDisplayValue("walked to the office")).toBeTruthy();

    vi.mocked(saveRawJournalOffline).mockClear();
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() => expect(editRawJournalEntry).toHaveBeenCalledTimes(2));
    expect(saveRawJournalOffline).not.toHaveBeenCalled();
    first.resolve({ kind: "cancelled" });
    second.resolve({ kind: "cancelled" });
  });

  it("a permanent failure surfaces its message and keeps the form (nothing is written)", async () => {
    const { isPermanentError } = await import("../lib/dispatcher");
    vi.mocked(isPermanentError).mockReturnValueOnce(true);
    vi.mocked(enrichJournal).mockRejectedValueOnce(new Error("bad api key"));
    renderScreen("journal");
    const input = await screen.findByPlaceholderText("Transcript — speak or type");
    fireEvent.change(input, { target: { value: "walked the dog" } });
    fireEvent.click(screen.getByText("Save"));

    expect(await screen.findByText("bad api key")).toBeTruthy();
    expect(saveRawJournalOffline).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue("walked the dog")).toBeTruthy();
  });

  it("an online capture is unchanged: preview, not a raw entry", async () => {
    vi.mocked(enrichJournal).mockResolvedValueOnce({ markdown: "# Day\n", model: "m" });
    renderScreen("journal");
    const input = await screen.findByPlaceholderText("Transcript — speak or type");
    fireEvent.change(input, { target: { value: "walked the dog" } });
    fireEvent.click(screen.getByText("Save"));
    expect(await screen.findByText("Save")).toBeTruthy();
    expect(saveRawJournalOffline).not.toHaveBeenCalled();
  });
});

describe("CaptureScreen — AI off", () => {
  beforeEach(() => {
    vi.mocked(getSettings).mockResolvedValue({
      aiEnabled: false,
      previewBeforeSave: true,
    } as Awaited<ReturnType<typeof getSettings>>);
  });

  it("appends a journal entry as written, with no model call, marker or queue row", async () => {
    vi.mocked(appendJournal).mockResolvedValueOnce({
      filepath: "file:///v/Journal/today.md",
      markdown: "plain day",
    } as Awaited<ReturnType<typeof appendJournal>>);
    renderScreen("journal");
    const input = await screen.findByPlaceholderText("Transcript — speak or type");
    fireEvent.change(input, { target: { value: "walked the dog" } });
    fireEvent.click(screen.getByText("Save"));

    await waitFor(() => expect(appendJournal).toHaveBeenCalledTimes(1));
    const written = vi.mocked(appendJournal).mock.calls[0][1];
    expect(written).toContain("walked the dog");
    expect(written).not.toContain("pending");
    expect(enrichJournal).not.toHaveBeenCalled();
    expect(saveRawJournalOffline).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("writes an idea at once even with preview-before-save on", async () => {
    vi.mocked(writeRawIdea).mockResolvedValueOnce({
      filepath: "file:///v/Ideas/a.md", slug: "a", mtime: null, markdown: "a\n",
    });
    renderScreen("idea");
    const input = await screen.findByPlaceholderText("What's on your mind?");
    fireEvent.change(input, { target: { value: "a" } });
    fireEvent.click(screen.getByText("Save"));

    await waitFor(() => expect(writeRawIdea).toHaveBeenCalledTimes(1));
    expect(enrichIdea).not.toHaveBeenCalled();
  });
});
