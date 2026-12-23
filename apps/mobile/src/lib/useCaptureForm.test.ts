// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./settings", () => ({ getSettings: vi.fn() }));
vi.mock("./captureDraft", () => ({
  loadDraft: vi.fn(),
  releaseDraft: vi.fn(),
  saveDraft: vi.fn(),
}));

import { loadDraft, releaseDraft, saveDraft } from "./captureDraft";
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

afterEach(() => {
  // Or a hook left mounted fires its pending autosave during a later test.
  cleanup();
  vi.useRealTimers();
});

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
    // It may have been locked on an earlier visit; now it has been seen.
    expect(releaseDraft).toHaveBeenCalledWith("idea", result.current.draftProfileId);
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

  describe("when the stored draft is locked", () => {
    const STORED = { text: "old words", transcript: "", ocrText: "", savedAt: 1 };
    const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

    beforeEach(() => {
      vi.useFakeTimers();
      vi.mocked(loadDraft).mockResolvedValue("locked");
    });

    it("never autosaves over it, empty or typed", async () => {
      const { result } = render();
      await advance(5000);
      act(() => result.current.setText("new words"));
      await advance(5000);
      expect(saveDraft).not.toHaveBeenCalled();
      expect(releaseDraft).not.toHaveBeenCalled();
    });

    it("restores it once it can be read, then autosaves again", async () => {
      const { result } = render();
      await advance(100);
      vi.mocked(loadDraft).mockResolvedValue(STORED);
      await advance(2000);
      expect(result.current.text).toBe("old words");
      expect(releaseDraft).toHaveBeenCalledWith("idea", result.current.draftProfileId);
      const loads = vi.mocked(loadDraft).mock.calls.length;
      await advance(5000);
      expect(loadDraft).toHaveBeenCalledTimes(loads);
      expect(saveDraft).toHaveBeenCalledWith(
        "idea",
        { text: "old words", transcript: "", ocrText: "" },
        result.current.draftProfileId,
      );
    });

    it("keeps both the stored words and those typed meanwhile", async () => {
      const { result } = render();
      await advance(100);
      act(() => {
        result.current.setText("new words");
        result.current.setTranscript("new speech");
        result.current.setOcrText("new card");
      });
      vi.mocked(loadDraft).mockResolvedValue({
        text: "old words",
        transcript: "old speech",
        ocrText: "old card",
        savedAt: 1,
      });
      await advance(2000);
      expect(result.current.text).toBe("old words\n\nnew words");
      expect(result.current.transcript).toBe("old speech\n\nnew speech");
      expect(result.current.ocrText).toBe("old card\n\nnew card");
    });

    it("does not put it into a saved note that is being edited", async () => {
      const { result, rerender } = renderHook(
        (editingSaved: boolean) => useCaptureForm("idea", "input", editingSaved),
        { initialProps: true },
      );
      await advance(100);
      act(() => result.current.setText("saved note"));
      vi.mocked(loadDraft).mockResolvedValue(STORED);
      await advance(5000);
      expect(result.current.text).toBe("saved note");
      expect(saveDraft).not.toHaveBeenCalled();
      expect(releaseDraft).not.toHaveBeenCalled();
      // A new capture again: now it may come back.
      rerender(false);
      await advance(2000);
      expect(result.current.text).toBe("old words\n\nsaved note");
    });

    it("does not put it into a form that is being submitted", async () => {
      const { result, rerender } = render();
      await advance(100);
      act(() => result.current.setText("new words"));
      rerender("submitting");
      vi.mocked(loadDraft).mockResolvedValue(STORED);
      await advance(5000);
      expect(result.current.text).toBe("new words");
      expect(releaseDraft).not.toHaveBeenCalled();
    });

    it("drops a read that finishes after Send", async () => {
      const { result, rerender } = render();
      await advance(100);
      let resolve: (d: Awaited<ReturnType<typeof loadDraft>>) => void = () => undefined;
      vi.mocked(loadDraft).mockReturnValue(new Promise((r) => (resolve = r)));
      await advance(2000);
      rerender("submitting");
      await act(async () => resolve(STORED));
      expect(result.current.text).toBe("");
      expect(releaseDraft).not.toHaveBeenCalled();
    });
  });

  it("still arms autosave when the settings read fails", async () => {
    vi.mocked(getSettings).mockRejectedValue(new Error("no storage"));
    const { result } = render();
    act(() => result.current.setText("kept"));
    await waitFor(() => expect(saveDraft).toHaveBeenCalled(), { timeout: 2000 });
  });
});
