// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./settings", () => ({ getSettings: vi.fn(async () => ({})) }));
vi.mock("./vault", () => ({ getTagIndex: vi.fn() }));

import { getTagIndex } from "./vault";
import { useKnownTags } from "./useKnownTags";

type Index = Awaited<ReturnType<typeof getTagIndex>>;
const index = (tag: string) => ({ tags: [{ tag }] }) as unknown as Index;

function navigation() {
  let focus: () => void = () => undefined;
  const unsubscribe = vi.fn();
  return {
    nav: {
      addListener: (_e: "focus", cb: () => void) => {
        focus = cb;
        return unsubscribe;
      },
    },
    focus: () => focus(),
    unsubscribe,
  };
}

beforeEach(() => vi.mocked(getTagIndex).mockReset());

describe("useKnownTags", () => {
  it("loads on mount, reloads on focus, and unsubscribes on unmount", async () => {
    vi.mocked(getTagIndex).mockResolvedValueOnce(index("a")).mockResolvedValue(index("b"));
    const n = navigation();
    const { result, unmount } = renderHook(() => useKnownTags(n.nav));
    await waitFor(() => expect(result.current).toEqual(["a"]));
    act(() => n.focus());
    await waitFor(() => expect(result.current).toEqual(["b"]));
    unmount();
    expect(n.unsubscribe).toHaveBeenCalled();
  });

  it("ignores a slow earlier load that resolves after a newer one", async () => {
    let resolveFirst: (i: Index) => void = () => undefined;
    vi.mocked(getTagIndex)
      .mockReturnValueOnce(new Promise((r) => (resolveFirst = r)))
      .mockResolvedValue(index("new"));
    const n = navigation();
    const { result } = renderHook(() => useKnownTags(n.nav));
    await waitFor(() => expect(getTagIndex).toHaveBeenCalledTimes(1));
    act(() => n.focus());
    await waitFor(() => expect(result.current).toEqual(["new"]));
    await act(async () => resolveFirst(index("stale")));
    expect(result.current).toEqual(["new"]);
  });
});
