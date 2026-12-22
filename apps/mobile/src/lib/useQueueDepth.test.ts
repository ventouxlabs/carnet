// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./queue", () => ({ drainQueue: vi.fn(), getQueueDepth: vi.fn() }));

import { drainQueue, getQueueDepth } from "./queue";
import { useQueueDepth } from "./useQueueDepth";
import { publishVaultDataChange } from "./vaultDataChanges";

beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);

describe("useQueueDepth", () => {
  it("drains on mount and re-reads the depth afterwards", async () => {
    vi.mocked(getQueueDepth).mockResolvedValueOnce(2).mockResolvedValue(0);
    let drained: () => void = () => undefined;
    vi.mocked(drainQueue).mockReturnValue(new Promise((r) => (drained = () => r(undefined as never))));
    const { result } = renderHook(() => useQueueDepth());
    await waitFor(() => expect(result.current.queueDepth).toBe(2));
    await act(async () => drained());
    await waitFor(() => expect(result.current.queueDepth).toBe(0));
    expect(drainQueue).toHaveBeenCalledTimes(1);
  });

  it("follows queue changes made elsewhere without draining again, until unmounted", async () => {
    vi.mocked(getQueueDepth).mockResolvedValue(2);
    vi.mocked(drainQueue).mockResolvedValue(undefined);
    const { result, unmount } = renderHook(() => useQueueDepth());
    await waitFor(() => expect(getQueueDepth).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(result.current.queueDepth).toBe(2));

    vi.mocked(getQueueDepth).mockResolvedValue(1);
    await act(async () => publishVaultDataChange({ vaults: [], queue: false }));
    expect(result.current.queueDepth).toBe(2);
    await act(async () => publishVaultDataChange({ vaults: [], queue: true }));
    expect(result.current.queueDepth).toBe(1);
    expect(drainQueue).toHaveBeenCalledTimes(1);

    unmount();
    publishVaultDataChange({ vaults: [], queue: true });
    expect(getQueueDepth).toHaveBeenCalledTimes(3);
  });
});
