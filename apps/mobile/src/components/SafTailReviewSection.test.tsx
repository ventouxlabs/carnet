// @vitest-environment jsdom
//
// The manual leftover-text check in Settings. Pins that it never runs by itself,
// that results stay tied to the vault they came from, and that the review list
// stays usable on short screens.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { PaperProvider } from "react-native-paper";
import { useWindowDimensions } from "react-native";

import { carnetDark, carnetLight } from "../lib/theme";
import type { CaptureEntry } from "../lib/storage";

const navigate = vi.hoisted(() => vi.fn());
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({ navigate }) }));
vi.mock("react-native", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-native")>(),
  useWindowDimensions: vi.fn(() => ({ width: 360, height: 640, scale: 1, fontScale: 1 })),
}));
vi.mock("../lib/settings", () => ({ getSettings: vi.fn() }));
vi.mock("../lib/vaultRoot", () => ({
  resolveContextRoot: vi.fn((context: { rootUri: string }) => ({ uri: context.rootUri, fs: {} })),
}));
vi.mock("../lib/vault", () => ({
  resolveNoteEntry: vi.fn(),
  scanPossibleSafStaleTails: vi.fn(),
}));

import { SafTailReviewSection } from "./SafTailReviewSection";
import { getSettings } from "../lib/settings";
import { resolveNoteEntry, scanPossibleSafStaleTails } from "../lib/vault";

const PROFILES = [
  { id: "default", name: "Personal", rootUri: "file:///personal", createdAt: 0 },
  { id: "work", name: "Work", rootUri: "file:///work", createdAt: 1 },
];
const activate = (id: "default" | "work") =>
  vi.mocked(getSettings).mockResolvedValue({
    captureFolderPath: PROFILES.find((p) => p.id === id)!.rootUri,
    vaultProfiles: PROFILES,
    activeVaultProfileId: id,
  } as Awaited<ReturnType<typeof getSettings>>);

const TAIL = { uri: "file:///personal/Ideas/tail.md", name: "tail.md", subdir: "Ideas" as const };
const ENTRY: CaptureEntry = { id: "tail", mode: "idea", title: "Tail", filepath: TAIL.uri, createdAt: 0 };
const found = { candidates: [TAIL], scanned: 1, unreadable: 0 };

const renderSection = (theme: typeof carnetLight | typeof carnetDark = carnetLight) =>
  render(<PaperProvider theme={theme}><SafTailReviewSection /></PaperProvider>);

beforeEach(() => {
  vi.clearAllMocks();
  activate("default");
  vi.mocked(resolveNoteEntry).mockResolvedValue(ENTRY);
  vi.mocked(scanPossibleSafStaleTails).mockResolvedValue({ candidates: [], scanned: 0, unreadable: 0 });
});
afterEach(cleanup);

describe("SafTailReviewSection", () => {
  it("scans only when asked and opens a candidate for manual review", async () => {
    renderSection();
    expect(scanPossibleSafStaleTails).not.toHaveBeenCalled();
    vi.mocked(scanPossibleSafStaleTails).mockResolvedValueOnce(found);

    fireEvent.click(screen.getByText("Check notes"));
    expect(await screen.findByText("Possible leftover text")).toBeTruthy();
    expect(screen.getByText("Ideas/tail.md")).toBeTruthy();
    expect(scanPossibleSafStaleTails).toHaveBeenCalledWith(expect.objectContaining({ uri: "file:///personal" }));

    fireEvent.click(screen.getByText("Open note"));
    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith("RecentDetail", {
        entry: ENTRY,
        vaultContext: { profileId: "default", rootUri: "file:///personal" },
      }),
    );
  });

  it("drops results from a scan that finishes after the vault changed", async () => {
    let finish!: (scan: typeof found) => void;
    vi.mocked(scanPossibleSafStaleTails).mockImplementationOnce(
      () => new Promise((resolve) => { finish = resolve; }),
    );
    renderSection();
    fireEvent.click(screen.getByText("Check notes"));
    await waitFor(() => expect(scanPossibleSafStaleTails).toHaveBeenCalledOnce());
    activate("work");
    await act(async () => finish(found));
    expect(await screen.findByText("Check notes")).toBeTruthy();
    expect(screen.queryByText("Ideas/tail.md")).toBeNull();
  });

  it("clears completed results when Review is tapped after a vault change", async () => {
    vi.mocked(scanPossibleSafStaleTails).mockResolvedValueOnce(found);
    renderSection();
    fireEvent.click(screen.getByText("Check notes"));
    fireEvent.click(await screen.findByText("Close"));
    activate("work");
    fireEvent.click(screen.getByText("Review"));
    await waitFor(() => expect(screen.queryByText("Review")).toBeNull());
    expect(screen.getByText("Check notes")).toBeTruthy();
  });

  it("does not open a candidate when the vault changes while the note resolves", async () => {
    let finish!: (entry: CaptureEntry | null) => void;
    vi.mocked(scanPossibleSafStaleTails).mockResolvedValueOnce(found);
    vi.mocked(resolveNoteEntry).mockImplementationOnce(
      () => new Promise((resolve) => { finish = resolve; }),
    );
    renderSection();
    fireEvent.click(screen.getByText("Check notes"));
    fireEvent.click(await screen.findByText("Open note"));
    await waitFor(() => expect(resolveNoteEntry).toHaveBeenCalledOnce());
    activate("work");
    await act(async () => finish(ENTRY));
    await waitFor(() => expect(screen.getByText("Check notes")).toBeTruthy());
    expect(navigate).not.toHaveBeenCalled();
  });

  it("starts only one scan for rapid repeated taps", async () => {
    vi.mocked(scanPossibleSafStaleTails).mockResolvedValue({ candidates: [], scanned: 1, unreadable: 0 });
    renderSection();
    const button = screen.getByText("Check notes");
    fireEvent.click(button);
    fireEvent.click(button);
    expect(await screen.findByText("Scan complete: 1 note checked; 0 skipped because they could not be read. No possible leftover text found in the notes checked.")).toBeTruthy();
    expect(scanPossibleSafStaleTails).toHaveBeenCalledOnce();
  });

  it("says so when the scan fails, and can be run again", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.mocked(scanPossibleSafStaleTails).mockRejectedValueOnce(new Error("revoked"));
    renderSection();
    fireEvent.click(screen.getByText("Check notes"));
    expect(await screen.findByText(/could not finish/)).toBeTruthy();
    fireEvent.click(await screen.findByText("Check notes"));
    expect(await screen.findByText(/No notes found/)).toBeTruthy();
    expect(screen.queryByText(/could not finish/)).toBeNull();
  });

  it.each([
    [0, 0, "No notes found in this vault. 0 notes checked; 0 skipped."],
    [6, 0, "Scan complete: 6 notes checked; 0 skipped because they could not be read. No possible leftover text found in the notes checked."],
    [6, 2, "Partial scan: 4 notes checked; 2 skipped because they could not be read. No possible leftover text found in the notes checked."],
    [6, 6, "Scan incomplete: no notes could be read. 0 notes checked; 6 skipped because they could not be read."],
  ])("reports coverage for %i attempts and %i unreadable notes", async (scanned, unreadable, message) => {
    vi.mocked(scanPossibleSafStaleTails).mockResolvedValueOnce({ candidates: [], scanned, unreadable });
    renderSection();
    fireEvent.click(screen.getByText("Check notes"));
    expect(await screen.findByText(message)).toBeTruthy();
    expect(screen.queryByText("Review")).toBeNull();
  });

  it.each([[640, carnetLight], [320, carnetDark]] as const)("keeps candidates scrollable with coverage and Close outside the list at height %i", async (height, theme) => {
    vi.mocked(useWindowDimensions).mockReturnValue({ width: 360, height, scale: 1, fontScale: 1 });
    vi.mocked(scanPossibleSafStaleTails).mockResolvedValueOnce({
      candidates: Array.from({ length: 40 }, (_, i) => ({ ...TAIL, uri: `${TAIL.uri}-${i}`, name: `tail-${i}.md` })),
      scanned: 42,
      unreadable: 2,
    });
    renderSection(theme);
    fireEvent.click(screen.getByText("Check notes"));
    const list = await screen.findByTestId("saf-tail-candidates");
    expect(within(list).getAllByText("Open note")).toHaveLength(40);
    expect(getComputedStyle(list).overflowY).toMatch(/auto|scroll/);
    expect(Number.parseFloat(list.parentElement!.style.maxHeight)).toBe(height * 0.35);
    const summary = screen.getByText("40 notes checked; 2 skipped because they could not be read.");
    expect(list.contains(summary)).toBe(false);
    const close = screen.getByText("Close");
    expect(list.contains(close)).toBe(false);
    fireEvent.click(close);
    await waitFor(() => expect(screen.queryByTestId("saf-tail-candidates")).toBeNull());
    fireEvent.click(screen.getByText("Review"));
    expect(await screen.findByTestId("saf-tail-candidates")).toBeTruthy();
  });
});
