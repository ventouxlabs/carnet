import { beforeEach, describe, expect, it, vi } from "vitest";

const _store = new Map<string, string>();
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: vi.fn(async (k: string) => _store.get(k) ?? null),
    setItem: vi.fn(async (k: string, v: string) => {
      _store.set(k, v);
    }),
  },
}));

import { dismissFabHint, shouldShowFabHint } from "./fabHint";

beforeEach(() => {
  _store.clear();
});

describe("fabHint", () => {
  it("shows until dismissed, then never again", async () => {
    expect(await shouldShowFabHint()).toBe(true);
    await dismissFabHint();
    expect(await shouldShowFabHint()).toBe(false);
  });
});
