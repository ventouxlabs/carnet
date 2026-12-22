// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./attachments", () => ({ pickAttachment: vi.fn() }));
vi.mock("./attachmentPersistence", () => ({ persistAttachments: vi.fn(async () => []) }));
vi.mock("./vaultRoot", () => ({ resolveContextRoot: vi.fn() }));

import { persistAttachments } from "./attachmentPersistence";
import { pickAttachment, type PickedAttachment } from "./attachments";
import { useStagedCapture } from "./useStagedCapture";

const picked = { filename: "a.jpg", kind: "image" } as PickedAttachment;
const setError = vi.fn();

function setup() {
  const attemptVaultContextRef = { current: null };
  return renderHook(() => useStagedCapture({ setError, attemptVaultContextRef }));
}

/** Stage one of everything. */
async function fill(result: ReturnType<typeof setup>["result"]) {
  vi.mocked(pickAttachment).mockResolvedValue(picked);
  await act(() => result.current.addAttachment(true));
  act(() => {
    result.current.setSavedAttachments([{ filename: "b", kind: "file" }]);
    result.current.setTags(["t"]);
    result.current.setLocation("1,2");
    result.current.setPlaces([{ name: "x", coords: { lat: 1, lon: 2 } }]);
  });
}

beforeEach(() => vi.clearAllMocks());

describe("useStagedCapture", () => {
  it("flushes dictation, then stages and removes a picked attachment", async () => {
    const { result } = setup();
    const stopAndFlush = vi.fn();
    Object.assign(result.current.voiceRef, { current: { stopAndFlush } });
    vi.mocked(pickAttachment).mockResolvedValue(picked);
    await act(() => result.current.addAttachment(true));
    expect(stopAndFlush).toHaveBeenCalledTimes(1);
    expect(pickAttachment).toHaveBeenCalledWith({ imagesOnly: true });
    expect(result.current.pending).toEqual([picked]);
    await result.current.persistAttachments();
    expect(persistAttachments).toHaveBeenCalledWith([picked], expect.any(WeakMap), undefined);
    act(() => result.current.removeAttachment(0));
    expect(result.current.pending).toEqual([]);
    expect(stopAndFlush).toHaveBeenCalledTimes(1);
  });

  it("surfaces a picker error", async () => {
    const { result } = setup();
    vi.mocked(pickAttachment).mockRejectedValue(new Error("too big"));
    await act(() => result.current.addAttachment(false));
    expect(setError).toHaveBeenLastCalledWith("too big");
  });

  it("clears everything, or only the metadata", async () => {
    const { result } = setup();
    await fill(result);
    act(() => result.current.clearStagedMeta());
    expect(result.current.tags).toEqual([]);
    expect(result.current.location).toBeNull();
    expect(result.current.places).toEqual([]);
    expect(result.current.pending).toEqual([picked]);
    expect(result.current.savedAttachments).toHaveLength(1);

    await fill(result);
    act(() => result.current.clearStagedAttachmentsAndMeta());
    expect(result.current.pending).toEqual([]);
    expect(result.current.savedAttachments).toEqual([]);
    expect(result.current.tags).toEqual([]);
    expect(result.current.location).toBeNull();
    expect(result.current.places).toEqual([]);
  });
});
