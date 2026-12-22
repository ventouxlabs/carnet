// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./queue", () => ({ drainQueue: vi.fn(), getQueueDepth: vi.fn() }));

import { drainQueue, getQueueDepth } from "./queue";
import { useQueueDepth } from "./useQueueDepth";

beforeEach(() => vi.resetAllMocks());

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
});
