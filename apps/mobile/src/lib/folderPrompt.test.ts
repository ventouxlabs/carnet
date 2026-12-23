import AsyncStorage from "@react-native-async-storage/async-storage";
import { beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => new Map<string, string>());
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: vi.fn(async (k: string) => store.get(k) ?? null),
    setItem: vi.fn(async (k: string, v: string) => void store.set(k, v)),
  },
}));

import { dismissFolderPrompt, shouldPromptForFolder } from "./folderPrompt";

beforeEach(() => store.clear());

describe("shouldPromptForFolder", () => {
  it("asks only while no folder is picked", async () => {
    expect(await shouldPromptForFolder("")).toBe(true);
    expect(await shouldPromptForFolder("  ")).toBe(true);
    expect(await shouldPromptForFolder("content://tree/primary%3ACarnet")).toBe(false);
  });

  it("stays quiet after Not now", async () => {
    await dismissFolderPrompt();
    expect(await shouldPromptForFolder("")).toBe(false);
  });

  it("still asks when the flag cannot be read, and dismissing never throws", async () => {
    vi.mocked(AsyncStorage.getItem).mockRejectedValueOnce(new Error("io"));
    expect(await shouldPromptForFolder("")).toBe(true);
    vi.mocked(AsyncStorage.setItem).mockRejectedValueOnce(new Error("io"));
    await expect(dismissFolderPrompt()).resolves.toBeUndefined();
  });
});
