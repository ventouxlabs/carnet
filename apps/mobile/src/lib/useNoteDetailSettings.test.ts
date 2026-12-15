// @vitest-environment jsdom
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./settings", () => ({ getSettings: vi.fn() }));

import { getSettings } from "./settings";
import { useNoteDetailSettings } from "./useNoteDetailSettings";

type Settings = Awaited<ReturnType<typeof getSettings>>;

function settings(over: Partial<Settings>): Settings {
  return { richEditorOptIn: true, karakeepUrl: "", ...over } as Settings;
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("useNoteDetailSettings", () => {
  it("starts on the usable defaults before the read resolves", () => {
    vi.mocked(getSettings).mockReturnValue(new Promise(() => undefined));

    const { result } = renderHook(() => useNoteDetailSettings());

    expect(result.current).toEqual({
      karakeepConfigured: false,
      richEditorOptIn: false,
    });
  });

  it("enables the Karakeep action once a non-blank instance URL loads", async () => {
    vi.mocked(getSettings).mockResolvedValue(
      settings({ karakeepUrl: "https://keep.example" }),
    );

    const { result } = renderHook(() => useNoteDetailSettings());

    await waitFor(() => expect(result.current.karakeepConfigured).toBe(true));
  });

  it("treats a whitespace-only Karakeep URL as unconfigured", async () => {
    vi.mocked(getSettings).mockResolvedValue(settings({ karakeepUrl: "   " }));

    const { result } = renderHook(() => useNoteDetailSettings());

    await waitFor(() => expect(vi.mocked(getSettings)).toHaveBeenCalled());
    expect(result.current.karakeepConfigured).toBe(false);
  });

  it("reflects the persisted rich-editor opt-in", async () => {
    vi.mocked(getSettings).mockResolvedValue(settings({ richEditorOptIn: true }));

    const { result } = renderHook(() => useNoteDetailSettings());

    await waitFor(() => expect(result.current.richEditorOptIn).toBe(true));
  });

  // The effect's `active` unmount guard is deliberately untested: React 18
  // makes post-unmount setState a silent no-op, so a renderHook assertion on
  // result.current passes with or without the guard (verified by negative
  // control — commenting the guard out changes nothing observable here). The
  // guard stays as documentation of intent, not as testable behavior.

  it("keeps the defaults when the settings read rejects", async () => {
    vi.mocked(getSettings).mockRejectedValue(new Error("storage gone"));

    const { result } = renderHook(() => useNoteDetailSettings());

    await waitFor(() => expect(vi.mocked(getSettings)).toHaveBeenCalled());
    expect(result.current).toEqual({
      karakeepConfigured: false,
      richEditorOptIn: false,
    });
  });
});
