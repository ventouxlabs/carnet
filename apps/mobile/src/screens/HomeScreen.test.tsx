// @vitest-environment jsdom
//
// Screen smoke test for Home (pattern: see TagBrowserScreen.test.tsx).
// Covers the redesign's load-bearing wiring: recents as cards with the
// note-index metadata join (tags/pending stamps), card → detail navigation,
// and the capture FAB (tap = straight to Idea; chevron sheet for the other
// modes). The header sync dot renders via navigation.setOptions →
// headerRight, outside this component tree — its presence is asserted via
// the setOptions call.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PaperProvider } from "react-native-paper";

import { carnetLight } from "../lib/theme";
import type { CaptureEntry } from "../lib/storage";

const RECENTS: CaptureEntry[] = [
  {
    id: "r1",
    mode: "idea",
    title: "Jack's Baseball Team",
    filepath: "file:///v/Ideas/jacks-baseball-team.md",
    createdAt: Date.now() - 60_000,
  },
  {
    id: "r2",
    mode: "journal",
    title: "A journal day",
    filepath: "file:///v/Journal/2026-07-08.md",
    createdAt: Date.now() - 3_600_000,
  },
];

vi.mock("../lib/storage", () => ({
  getRecentCaptures: vi.fn(async () => RECENTS),
  removeManyFromHistory: vi.fn(async () => {}),
}));

vi.mock("../lib/settings", () => ({
  getSettings: vi.fn(async () => ({ captureFolderPath: "" })),
}));
vi.mock("../lib/vaultRoot", () => ({
  resolveContextRoot: vi.fn((context: { rootUri: string }) => ({ uri: context.rootUri, fs: {} })),
}));

// writer.ts imports expo-file-system at module scope — never load the real one.
vi.mock("../lib/writer", () => ({
  moveToArchive: vi.fn(async () => {}),
  listNoteFiles: vi.fn(async () => []),
  listSyncConflictFiles: vi.fn(async () => []),
}));

vi.mock("../lib/vault", () => ({
  loadCachedNoteIndex: vi.fn(async () => ({
    builtAt: 1,
    notes: [
      {
        uri: "file:///v/Ideas/jacks-baseball-team.md",
        subdir: "Ideas",
        title: "Jack's Baseball Team",
        createdOrDate: 1,
        tags: ["sports"],
        mode: "idea",
        excerpt: "Jack made the team",
        status: "pending-enrich",
      },
    ],
  })),
  refreshNoteIndex: vi.fn(async () => ({ builtAt: 2, notes: [] })),
  resolveNoteEntry: vi.fn(async () => null),
}));
vi.mock("../lib/vaultRefreshService", () => ({ refreshActiveVault: vi.fn(async () => {}) }));

vi.mock("../lib/syncStatus", () => ({
  getSyncStatus: vi.fn(async () => ({
    state: "idle",
    pending: 0,
    failed: 0,
    detail: "All captures are written to the vault and enriched.",
  })),
}));

vi.mock("../lib/queue", () => ({
  drainQueue: vi.fn(async () => {}),
  listQueueRows: vi.fn(async () => []),
  dismissFailedRows: vi.fn(async () => {}),
  isDismissableRow: (row: { attempts: number }) => row.attempts >= 10,
  MAX_AUTO_RETRY_ATTEMPTS: 10,
}));

// Pending Karakeep exports (host-unreachable retry queue) — default: empty.
// The captured subscriber lets tests simulate a background drain mutating
// the queue while Home is focused (the stale-banner fix under test).
const pendingSyncListeners = new Set<() => void>();
vi.mock("../lib/pendingSync", () => ({
  getPendingExportCount: vi.fn(async () => 0),
  subscribePendingSyncChanges: vi.fn((cb: () => void) => {
    pendingSyncListeners.add(cb);
    return () => pendingSyncListeners.delete(cb);
  }),
}));
vi.mock("../lib/pendingSyncRunner", () => ({
  drainPendingKarakeepExports: vi.fn(async () => {}),
}));

// Pulls in VoiceButton's native speech stack — irrelevant to Home's layout.
vi.mock("../voice/VoiceReadinessBanner", () => ({
  VoiceReadinessBanner: () => null,
}));

// Mocked for two reasons: the real module's breach warn can fire as noise on
// a slow CI collect phase (>3s between module eval and first render), and
// mocking lets the wiring test below pin that Home actually reports.
vi.mock("../lib/folderPrompt", () => ({
  shouldPromptForFolder: vi.fn(async () => false),
  dismissFolderPrompt: vi.fn(async () => undefined),
}));
vi.mock("../lib/startupTiming", () => ({ reportColdStart: vi.fn() }));

import HomeScreen from "./HomeScreen";
import { dismissFailedRows, listQueueRows } from "../lib/queue";
import { getSyncStatus } from "../lib/syncStatus";
import { getRecentCaptures } from "../lib/storage";
import { getSettings } from "../lib/settings";
import { dismissFolderPrompt, shouldPromptForFolder } from "../lib/folderPrompt";
import { getPendingExportCount } from "../lib/pendingSync";
import { drainPendingKarakeepExports } from "../lib/pendingSyncRunner";
import { listNoteFiles, listSyncConflictFiles } from "../lib/writer";
import { reportColdStart } from "../lib/startupTiming";
import { refreshActiveVault } from "../lib/vaultRefreshService";

type ScreenProps = Parameters<typeof HomeScreen>[0];

function makeNavigation() {
  const listeners = new Map<string, () => void>();
  return {
    setOptions: vi.fn(),
    navigate: vi.fn(),
    addListener: vi.fn((event: string, listener: () => void) => {
      listeners.set(event, listener);
      return () => listeners.delete(event);
    }),
    goBack: vi.fn(),
    emit: (event: string) => listeners.get(event)?.(),
  };
}

function renderScreen(theme = carnetLight) {
  const navigation = makeNavigation();
  render(
    <PaperProvider theme={theme}>
      <HomeScreen
        navigation={navigation as unknown as ScreenProps["navigation"]}
        route={{ key: "h", name: "Home" } as ScreenProps["route"]}
      />
    </PaperProvider>,
  );
  return { navigation };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getSettings).mockResolvedValue({ captureFolderPath: "" } as Awaited<ReturnType<typeof getSettings>>);
  pendingSyncListeners.clear();
});

afterEach(cleanup);

describe("HomeScreen", () => {
  it("renders recents as cards with excerpt, tag and pending stamps joined from the index", async () => {
    renderScreen();
    expect(await screen.findByText("Jack's Baseball Team")).toBeTruthy();
    expect(screen.getByText("A journal day")).toBeTruthy();
    expect(screen.getByText("Jack made the team")).toBeTruthy();
    expect(screen.getByText("#sports")).toBeTruthy();
    expect(screen.getByText("pending")).toBeTruthy();
    // The second note has no index row — card still renders, just plainer.
    expect(screen.getByText("Journal")).toBeTruthy();
  });

  it("schedules a background vault reconciliation on Home focus", async () => {
    renderScreen();
    await screen.findByText("Jack's Baseball Team");
    expect(refreshActiveVault).toHaveBeenCalledTimes(1);
  });

  it("shows the empty state pointing at the FAB when nothing is captured", async () => {
    vi.mocked(getRecentCaptures).mockResolvedValueOnce([]);
    renderScreen();
    expect(await screen.findByText("Nothing captured yet")).toBeTruthy();
    // The copy must name the button actually on screen.
    const fab = screen.getByLabelText("Capture an idea (long-press for more modes)");
    expect(fab.textContent).toContain("New idea");
    expect(screen.getByText("Tap New idea below to make your first capture.")).toBeTruthy();
  });

  it("asks for a folder while notes are only in the app, and opens Settings at Storage", async () => {
    vi.mocked(shouldPromptForFolder).mockResolvedValueOnce(true);
    const { navigation } = renderScreen();
    fireEvent.click(await screen.findByText("Pick a folder"));
    expect(shouldPromptForFolder).toHaveBeenCalledWith("");
    expect(navigation.navigate).toHaveBeenCalledWith("Settings", { focus: "storage" });
  });

  it("remembers Not now on the folder prompt", async () => {
    vi.mocked(shouldPromptForFolder).mockResolvedValueOnce(true);
    renderScreen();
    fireEvent.click(await screen.findByText("Not now"));
    expect(dismissFolderPrompt).toHaveBeenCalledTimes(1);
  });

  it("reads only the active profile's recents", async () => {
    vi.mocked(getSettings).mockResolvedValue({
      captureFolderPath: "file:///work",
      vaultProfiles: [
        { id: "default", name: "Personal", rootUri: "file:///personal", createdAt: 0 },
        { id: "work", name: "Work", rootUri: "file:///work", createdAt: 1 },
      ],
      activeVaultProfileId: "work",
    } as Awaited<ReturnType<typeof getSettings>>);
    renderScreen();
    await screen.findByText("Jack's Baseball Team");
    expect(getRecentCaptures).toHaveBeenCalledWith("work");
  });

  it("opens a card into RecentDetail with its entry", async () => {
    const { navigation } = renderScreen();
    fireEvent.click(await screen.findByText("Jack's Baseball Team"));
    await waitFor(() =>
      expect(navigation.navigate).toHaveBeenCalledWith("RecentDetail", {
        entry: expect.objectContaining({ id: "r1" }),
        vaultContext: { profileId: "default", rootUri: "" },
      }),
    );
  });

  it("FAB tap goes straight into Idea capture; the chevron sheet reaches the other modes", async () => {
    const { navigation } = renderScreen();
    await screen.findByText("Jack's Baseball Team");

    fireEvent.click(
      screen.getByLabelText("Capture an idea (long-press for more modes)"),
    );
    expect(navigation.navigate).toHaveBeenCalledWith("Capture", { mode: "idea" });

    fireEvent.click(screen.getByLabelText("More capture modes"));
    fireEvent.click(await screen.findByText("Photo"));
    await waitFor(() =>
      expect(navigation.navigate).toHaveBeenCalledWith("PhotoCapture"),
    );
  });

  it("the chevron sheet offers a Note capture", async () => {
    const { navigation } = renderScreen();
    await screen.findByText("Jack's Baseball Team");
    fireEvent.click(screen.getByLabelText("More capture modes"));
    fireEvent.click(await screen.findByText("A task list or working notes"));
    await waitFor(() =>
      expect(navigation.navigate).toHaveBeenCalledWith("Capture", { mode: "note" }),
    );
  });

  it("shows no Karakeep banner when nothing is waiting", async () => {
    renderScreen();
    await screen.findByText("Jack's Baseball Team");
    expect(screen.queryByText(/waiting for Karakeep/)).toBeNull();
  });

  it("shows the pending-export banner with a Retry that drains the queue", async () => {
    vi.mocked(getPendingExportCount)
      .mockResolvedValueOnce(2) // initial refresh
      .mockResolvedValue(0); // re-read after the retry drain
    renderScreen();
    expect(
      await screen.findByText(
        "2 exports waiting for Karakeep — will send when the server is reachable",
      ),
    ).toBeTruthy();

    fireEvent.click(screen.getByText("Retry"));
    await waitFor(() =>
      expect(drainPendingKarakeepExports).toHaveBeenCalledTimes(1),
    );
    // Everything drained — the banner clears.
    await waitFor(() =>
      expect(screen.queryByText(/waiting for Karakeep/)).toBeNull(),
    );
  });

  it("reports cold-start completion on first mount", async () => {
    renderScreen();
    await screen.findByText("Jack's Baseball Team");
    expect(reportColdStart).toHaveBeenCalled();
  });

  it("updates the pending-Karakeep banner when a background drain mutates the queue", async () => {
    // Focus-time read sees 1 waiting export…
    vi.mocked(getPendingExportCount).mockResolvedValue(1);
    renderScreen();
    expect(
      await screen.findByText(
        "1 export waiting for Karakeep — will send when the server is reachable",
      ),
    ).toBeTruthy();

    // …then the App.tsx foreground drain empties the queue while Home stays
    // focused. The mutation ping must clear the banner without a refocus.
    vi.mocked(getPendingExportCount).mockResolvedValue(0);
    expect(pendingSyncListeners.size).toBeGreaterThan(0);
    for (const cb of pendingSyncListeners) cb();
    await waitFor(() =>
      expect(screen.queryByText(/waiting for Karakeep/)).toBeNull(),
    );
  });

  it("shows no conflict banner when the vault has no sync conflicts", async () => {
    renderScreen();
    await screen.findByText("Jack's Baseball Team");
    expect(screen.queryByText(/sync conflict/)).toBeNull();
  });

  it("shows no maintenance banner for the old SAF rewrite check (it lives in Settings)", async () => {
    renderScreen();
    await screen.findByText("Jack's Baseball Team");
    expect(screen.queryByText(/leftover text/i)).toBeNull();
    expect(screen.queryByText("Scan")).toBeNull();
  });

  it("shows the sync-conflict banner and pairs copies to originals in the review dialog", async () => {
    const conflict = {
      uri: "file:///v/Ideas/note.sync-conflict-20260716-093012-ABC123X.md",
      name: "note.sync-conflict-20260716-093012-ABC123X.md",
      subdir: "Ideas" as const,
    };
    const original = { uri: "file:///v/Ideas/note.md", name: "note.md", subdir: "Ideas" as const };
    vi.mocked(listSyncConflictFiles).mockResolvedValue([conflict]);
    vi.mocked(listNoteFiles).mockResolvedValue([original]);
    renderScreen();

    expect(
      await screen.findByText(
        "1 sync conflict in the vault — two versions of the same note exist",
      ),
    ).toBeTruthy();

    fireEvent.click(screen.getByText("Review"));
    // Pairing (real pairConflicts) joins the copy to Ideas/note.md.
    expect(await screen.findByText("Ideas/note.md")).toBeTruthy();
    expect(screen.getByText("Open copy")).toBeTruthy();
    expect(screen.getByText("Open original")).toBeTruthy();
  });

  it("installs the header actions (sync dot, search, settings) once sync status loads", async () => {
    const { navigation } = renderScreen();
    await screen.findByText("Jack's Baseball Team");
    await waitFor(() => {
      const calls = navigation.setOptions.mock.calls;
      expect(calls.some(([opts]) => typeof opts.headerRight === "function")).toBe(true);
    });
  });

  it("dismisses only the failed captures listed in the sync dialog", async () => {
    vi.mocked(getSyncStatus).mockResolvedValue({ state: "error", pending: 1, failed: 1, detail: "1 failed" });
    const base = { mode: "idea" as const, payload_json: "{}", created_at: 1, last_error: null };
    vi.mocked(listQueueRows).mockResolvedValue([
      { ...base, id: "failed", attempts: 10 },
      { ...base, id: "waiting", attempts: 2 },
    ]);
    const { navigation } = renderScreen();
    await screen.findByText("Jack's Baseball Team");
    await waitFor(() => expect(getSyncStatus).toHaveBeenCalled());
    const header = await waitFor(() => {
      const options = navigation.setOptions.mock.calls.at(-1)?.[0];
      expect(options?.headerRight).toBeTypeOf("function");
      return options;
    });
    render(<PaperProvider theme={carnetLight}>{header.headerRight()}</PaperProvider>);
    fireEvent.click(screen.getByLabelText(/^Sync status/));
    fireEvent.click(await screen.findByText("Dismiss"));
    await waitFor(() => expect(dismissFailedRows).toHaveBeenCalledWith(["failed"]));
  });
});
