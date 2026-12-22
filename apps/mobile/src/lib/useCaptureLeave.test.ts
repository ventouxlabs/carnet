// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./captureDraft", () => ({ clearDraft: vi.fn(async () => undefined) }));

import { Alert } from "react-native";

import { clearDraft } from "./captureDraft";
import { useCaptureLeave } from "./useCaptureLeave";

function setup(text: string) {
  let listener: ((e: { preventDefault: () => void; data: { action: unknown } }) => void) | null = null;
  const navigation = {
    addListener: (_e: "beforeRemove", cb: NonNullable<typeof listener>) => {
      listener = cb;
      return () => {
        listener = null;
      };
    },
    dispatch: vi.fn(),
    goBack: vi.fn(),
  };
  const hook = renderHook(() =>
    useCaptureLeave({
      navigation,
      mode: "idea",
      draftProfileId: "p1",
      phase: "input",
      text,
      transcript: "",
      ocrText: "",
      pendingCount: 0,
    }),
  );
  const tryLeave = () => {
    const e = { preventDefault: vi.fn(), data: { action: {} } };
    listener?.(e);
    return e;
  };
  return { ...hook, navigation, tryLeave };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(Alert, "alert").mockImplementation(() => undefined);
});

describe("useCaptureLeave", () => {
  it("guards a back-out while there are unsaved words", () => {
    expect(setup("words").tryLeave().preventDefault).toHaveBeenCalled();
  });

  it("does not guard an empty form", () => {
    expect(setup("").tryLeave().preventDefault).not.toHaveBeenCalled();
  });

  it("leaveSaved goes back without prompting", () => {
    const s = setup("words");
    s.result.current.leaveSaved();
    expect(s.navigation.goBack).toHaveBeenCalled();
    expect(s.tryLeave().preventDefault).not.toHaveBeenCalled();
  });

  it("discardDraft clears this profile's draft and lifts the guard", () => {
    const s = setup("words");
    s.result.current.discardDraft();
    expect(clearDraft).toHaveBeenCalledWith("idea", "p1");
    expect(s.tryLeave().preventDefault).not.toHaveBeenCalled();
  });
});
