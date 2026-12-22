import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createQueueRetry, runWhileForeground } from "./queueRetry";

const DELAYS = [30, 60, 120];

function setup(initialDepth: number) {
  const state = { depth: initialDepth };
  const listeners = new Set<() => void>();
  const drain = vi.fn(async () => {});
  const getDepth = vi.fn(async () => state.depth);
  const retry = createQueueRetry(
    {
      drain,
      getDepth,
      subscribe: (cb) => {
        listeners.add(cb);
        return () => void listeners.delete(cb);
      },
    },
    DELAYS,
  );
  return { state, listeners, drain, getDepth, retry, changed: () => listeners.forEach((l) => l()) };
}
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("createQueueRetry", () => {
  it("drains on its own once rows are waiting, and stops when they are gone", async () => {
    const t = setup(1);
    t.drain.mockImplementation(async () => { t.state.depth = 0; });
    t.retry.start();
    await pass(29);
    expect(t.drain).not.toHaveBeenCalled();
    await pass(1);
    expect(t.drain).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("backs off while nothing drains, and starts over after progress", async () => {
    const t = setup(3);
    t.retry.start();
    await pass(30);
    await pass(60);
    await pass(120);
    await pass(120);
    expect(t.drain).toHaveBeenCalledTimes(4);
    t.drain.mockImplementationOnce(async () => { t.state.depth = 2; });
    await pass(120);
    await pass(30);
    expect(t.drain).toHaveBeenCalledTimes(6);
  });

  it("has no timer and does not poll while the queue is empty", async () => {
    const t = setup(0);
    t.retry.start();
    await pass(0);
    expect(vi.getTimerCount()).toBe(0);
    await pass(100_000);
    expect(t.getDepth).toHaveBeenCalledTimes(1);
    expect(t.drain).not.toHaveBeenCalled();
  });

  it("arms when a capture is queued, once however many arrive, and disarms when they drain elsewhere", async () => {
    const t = setup(0);
    t.retry.start();
    await pass(0);
    t.state.depth = 2;
    t.changed();
    t.changed();
    await pass(0);
    expect(vi.getTimerCount()).toBe(1);
    t.state.depth = 0;
    t.changed();
    await pass(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps retrying after a drain that throws", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const t = setup(1);
    t.drain.mockRejectedValueOnce(new Error("storage"));
    t.retry.start();
    await pass(30);
    await pass(60);
    expect(t.drain).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });

  it("stop() clears the timer and the listener, even with a depth read or a drain under way", async () => {
    const t = setup(1);
    t.retry.start();
    t.retry.stop(); // the first depth read has not answered yet
    await pass(0);
    expect(vi.getTimerCount()).toBe(0);
    expect(t.listeners.size).toBe(0);

    let finish!: () => void;
    t.drain.mockImplementationOnce(() => new Promise<void>((r) => { finish = r; }));
    t.retry.start();
    await pass(30);
    t.retry.stop();
    finish();
    await pass(1_000);
    expect(t.drain).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("never overlaps passes when the app leaves and returns during one", async () => {
    const t = setup(1);
    let finish!: () => void;
    t.drain.mockImplementationOnce(() => new Promise<void>((r) => { finish = r; }));
    t.retry.start();
    await pass(30);
    t.retry.stop();
    t.retry.start();
    await pass(1_000);
    expect(t.drain).toHaveBeenCalledTimes(1);
    finish();
    await pass(120);
    expect(t.drain).toHaveBeenCalledTimes(2);
  });
});

describe("runWhileForeground", () => {
  function fakeAppState(currentState: string) {
    let listener: ((s: string) => void) | null = null;
    return {
      currentState,
      addEventListener: (_type: "change", cb: (s: string) => void) => {
        listener = cb;
        return { remove: () => { listener = null; } };
      },
      go: (s: string) => listener?.(s),
      listening: () => listener !== null,
    };
  }

  it("runs only in the foreground and cleans up", async () => {
    const t = setup(1);
    const app = fakeAppState("background");
    const cleanup = runWhileForeground(app, t.retry);
    await pass(1_000);
    expect(t.getDepth).not.toHaveBeenCalled();

    app.go("active");
    await pass(30);
    expect(t.drain).toHaveBeenCalledTimes(1);

    app.go("background");
    await pass(1_000);
    expect(t.drain).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);

    app.go("active");
    await pass(0);
    cleanup();
    expect(vi.getTimerCount()).toBe(0);
    expect(app.listening()).toBe(false);
    expect(t.listeners.size).toBe(0);
  });
});
