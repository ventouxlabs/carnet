import { beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, string>();
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: vi.fn(async (key: string) => store.get(key) ?? null),
    setItem: vi.fn(async (key: string, value: string) => {
      store.set(key, value);
    }),
  },
}));

import { findQuickIdeaWrite, fingerprint, recordQuickIdeaWrite } from "./quickIdeaLedger";

const entry = (id: string) => ({ id, filepath: `file:///Ideas/${id}.md`, fingerprint: "f" });

beforeEach(() => store.clear());

describe("quickIdeaLedger", () => {
  it("finds what was recorded for a reply, and nothing for another", async () => {
    await recordQuickIdeaWrite(entry("a"));
    expect(await findQuickIdeaWrite("a")).toEqual(entry("a"));
    expect(await findQuickIdeaWrite("b")).toBeNull();
  });

  it("keeps only the newest 20 replies", async () => {
    for (let i = 0; i < 25; i++) await recordQuickIdeaWrite(entry(`r${i}`));
    expect(await findQuickIdeaWrite("r4")).toBeNull();
    expect(await findQuickIdeaWrite("r5")).not.toBeNull();
  });

  it("treats a corrupt store as empty", async () => {
    store.set("carnet:quickidea:written", "not json");
    expect(await findQuickIdeaWrite("a")).toBeNull();
  });

  it("changes the fingerprint when the note changes", () => {
    expect(fingerprint("abc")).toBe(fingerprint("abc"));
    expect(fingerprint("abc")).not.toBe(fingerprint("abd"));
  });
});
