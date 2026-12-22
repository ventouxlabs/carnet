import { describe, expect, it } from "vitest";

import { folderAfterProfileChange, hasPendingFolder } from "./pendingCaptureFolder";
import type { VaultProfileState } from "./vaultProfiles";

const state: VaultProfileState = {
  profiles: [
    { id: "a", name: "A", rootUri: "file:///a", createdAt: 0 },
    { id: "b", name: "B", rootUri: "file:///b", createdAt: 1 },
  ],
  activeProfileId: "a",
};

describe("pendingCaptureFolder", () => {
  it("treats only a real difference from the saved root as pending", () => {
    expect(hasPendingFolder("file:///a ", state)).toBe(false);
    expect(hasPendingFolder("file:///picked", state)).toBe(true);
    expect(hasPendingFolder("", state)).toBe(true);
  });

  it("keeps the draft while the active profile stays the same", () => {
    expect(folderAfterProfileChange("file:///picked", state, state)).toBe("file:///picked");
  });

  it("never carries the draft to a different profile", () => {
    const switched = { ...state, activeProfileId: "b" };
    expect(folderAfterProfileChange("file:///picked", state, switched)).toBe("file:///b");
  });
});
