import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./captureDraft", () => ({ clearDraft: vi.fn() }));
vi.mock("./storage", () => ({ recordCapture: vi.fn() }));
vi.mock("./vault", () => ({ upsertNoteInIndex: vi.fn() }));

import { clearDraft } from "./captureDraft";
import { bookkeepConfirmedCapture } from "./captureSavedBookkeeping";
import { recordCapture } from "./storage";
import { upsertNoteInIndex } from "./vault";
import type { VaultContext } from "./vaultContext";

const input = (profileId?: string) => ({
  mode: "idea" as const,
  title: "T",
  filepath: "f.md",
  markdown: "# T\n",
  attemptVaultContextRef: {
    current: profileId ? ({ profileId } as VaultContext) : null,
  },
  draftProfileId: "draft-profile",
});

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(recordCapture).mockResolvedValue(undefined);
  vi.mocked(upsertNoteInIndex).mockRejectedValue(new Error("index"));
  vi.mocked(clearDraft).mockRejectedValue(new Error("draft"));
});

describe("bookkeepConfirmedCapture", () => {
  it("records, indexes and clears the draft under the attempt's profile", async () => {
    await bookkeepConfirmedCapture(input("work"));
    expect(recordCapture).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "idea", title: "T", filepath: "f.md" }),
      "work",
    );
    expect(upsertNoteInIndex).toHaveBeenCalledWith("f.md", "# T\n", "work");
    expect(clearDraft).toHaveBeenCalledWith("idea", "work");
  });

  it("falls back to the draft's profile when the attempt has none", async () => {
    await bookkeepConfirmedCapture(input());
    expect(clearDraft).toHaveBeenCalledWith("idea", "draft-profile");
  });

  it("rejects, touching nothing else, when the history write fails", async () => {
    vi.mocked(recordCapture).mockRejectedValue(new Error("history"));
    await expect(bookkeepConfirmedCapture(input())).rejects.toThrow("history");
    expect(upsertNoteInIndex).not.toHaveBeenCalled();
    expect(clearDraft).not.toHaveBeenCalled();
  });
});
