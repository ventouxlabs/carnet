// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./settings", () => ({ getSettings: vi.fn() }));
vi.mock("./captureDraft", () => ({ loadDraft: vi.fn(), saveDraft: vi.fn() }));

import { loadDraft, saveDraft } from "./captureDraft";
import type { CapturePhase } from "./captureDisplay";
import { getSettings } from "./settings";
import { useCaptureForm } from "./useCaptureForm";

type Settings = Awaited<ReturnType<typeof getSettings>>;

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getSettings).mockResolvedValue({
    previewBeforeSave: true,
    activeProviderId: "relais",
  } as Settings);
  vi.mocked(loadDraft).mockResolvedValue(null);
  vi.mocked(saveDraft).mockResolvedValue(undefined);
});

afterEach(() => vi.useRealTimers());

const render = (phase: CapturePhase = "input") =>
  renderHook((p: CapturePhase) => useCaptureForm("idea", p), { initialProps: phase });

describe("useCaptureForm", () => {
  it("restores the stored draft and reads the capture settings", async () => {
    vi.mocked(loadDraft).mockResolvedValue({ text: "a", transcript: "b", ocrText: "c", savedAt: 1 });
    const { result } = render();
    await waitFor(() => expect(result.current.text).toBe("a"));
    expect(result.current.transcript).toBe("b");
    expect(result.current.ocrText).toBe("c");
    expect(result.current.previewBeforeSave).toBe(true);
    expect(result.current.llmBackend).toBe("local");
  });

  it("keeps words typed before the draft load resolves", async () => {
    let resolve: (d: Awaited<ReturnType<typeof loadDraft>>) => void = () => undefined;
    vi.mocked(loadDraft).mockReturnValue(new Promise((r) => (resolve = r)));
    const { result } = render();
    await waitFor(() => expect(loadDraft).toHaveBeenCalled());
    act(() => result.current.setText("typed"));
    await act(async () => resolve({ text: "old", transcript: "", ocrText: "", savedAt: 1 }));
    expect(result.current.text).toBe("typed");
  });

  it("autosaves 500ms after typing, and only during input", async () => {
    const { result, rerender } = render();
    await waitFor(() => expect(result.current.llmBackend).toBe("local"));
    await act(async () => undefined);
    vi.useFakeTimers();
    act(() => result.current.setText("hello"));
    void act(() => vi.advanceTimersByTime(500));
    expect(saveDraft).toHaveBeenCalledWith(
      "idea",
      { text: "hello", transcript: "", ocrText: "" },
      result.current.draftProfileId,
    );
    vi.mocked(saveDraft).mockClear();
    rerender("submitting");
    act(() => result.current.setText("more"));
    void act(() => vi.advanceTimersByTime(500));
    expect(saveDraft).not.toHaveBeenCalled();
  });

  it("still arms autosave when the settings read fails", async () => {
    vi.mocked(getSettings).mockRejectedValue(new Error("no storage"));
    const { result } = render();
    act(() => result.current.setText("kept"));
    await waitFor(() => expect(saveDraft).toHaveBeenCalled(), { timeout: 2000 });
  });
});
