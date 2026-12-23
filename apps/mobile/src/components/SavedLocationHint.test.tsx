// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { PaperProvider } from "react-native-paper";

vi.mock("../lib/settings", () => ({ getSettings: vi.fn() }));
vi.mock("expo-file-system/legacy", () => ({
  documentDirectory: "file:///data/user/0/app/files/",
  StorageAccessFramework: {},
}));

import { internalVaultRoot } from "../lib/vaultRoot";
import { SavedLocationHint } from "./SavedLocationHint";

afterEach(cleanup);

const show = (filepath: string | null) =>
  render(
    <PaperProvider>
      <SavedLocationHint filepath={filepath} />
    </PaperProvider>,
  );

describe("SavedLocationHint", () => {
  it("does not claim a sandbox note is in the vault folder", () => {
    show(`${internalVaultRoot().uri}/Ideas/a.md`);
    expect(screen.getByText(/only inside Carnet/)).toBeTruthy();
    expect(screen.queryByText(/in your vault folder/)).toBeNull();
  });

  it.each(["content://docs/tree/x/document/x%2FIdeas%2Fa.md", "file:///sdcard/Carnet/Ideas/a.md"])(
    "points at the vault folder for %s",
    (uri) => {
      show(uri);
      expect(screen.getByText(/in your vault folder/)).toBeTruthy();
    },
  );
});
