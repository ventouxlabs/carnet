import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./journalRawEntry", () => ({
  saveRawJournalEntry: vi.fn(async () => ({
    id: "k3x9a-q7w2",
    date: "2026-12-03",
    filepath: "file:///v/Journal/2026-12-03.md",
    markdown: "DAYFILE",
  })),
}));
vi.mock("./captureHistory", () => ({ chainHistoryWrite: vi.fn(async () => undefined) }));
vi.mock("./queue", () => ({ enqueue: vi.fn(async () => undefined) }));
vi.mock("./vault", () => ({ upsertNoteInIndex: vi.fn(async () => undefined) }));
vi.mock("./captureLocalIds", () => ({ localId: () => "id-1" }));

import { buildJournalRetryPayload, saveRawJournalOffline } from "./journalOfflineSave";
import { saveRawJournalEntry } from "./journalRawEntry";
import { chainHistoryWrite } from "./captureHistory";
import { enqueue } from "./queue";
import { upsertNoteInIndex } from "./vault";

const ENTRY = { date: "2026-12-03", text: "walked to the office\nthen coffee", refs: [], tags: [], location: null };
const CTX = { profileId: "work", rootUri: "file:///work" } as never;

beforeEach(() => vi.clearAllMocks());

describe("buildJournalRetryPayload", () => {
  it("points the drain at the entry already in the day file, by id", () => {
    expect(buildJournalRetryPayload(ENTRY, "k3x9a-q7w2", CTX)).toEqual({
      mode: "journal",
      transcript: "walked to the office\nthen coffee",
      notes: "",
      date: "2026-12-03",
      pendingEntryId: "k3x9a-q7w2",
      vaultContext: CTX,
    });
  });
  it("carries no attachments/tags/places: those are already in the file", () => {
    const p = buildJournalRetryPayload(ENTRY, "a-b") as unknown as Record<string, unknown>;
    expect(p).not.toHaveProperty("attachments");
    expect(p).not.toHaveProperty("tags");
    expect(p).not.toHaveProperty("places");
  });
});

describe("saveRawJournalOffline", () => {
  it("writes the entry, records it, indexes the WHOLE day file and queues the in-place retry", async () => {
    const res = await saveRawJournalOffline({ entry: ENTRY, vaultContext: CTX });
    expect(saveRawJournalEntry).toHaveBeenCalledWith(ENTRY, CTX);
    expect(chainHistoryWrite).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: "journal",
        title: "walked to the office",
        resuming: false,
        profileId: "work",
        filepath: "file:///v/Journal/2026-12-03.md",
      }),
    );
    expect(upsertNoteInIndex).toHaveBeenCalledWith("file:///v/Journal/2026-12-03.md", "DAYFILE", "work");
    expect(enqueue).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "journal", pendingEntryId: "k3x9a-q7w2", date: "2026-12-03" }),
    );
    expect(res).toMatchObject({ id: "k3x9a-q7w2", queued: true });
  });

  it("keeps the entry and reports queued:false when the retry can't be queued", async () => {
    vi.mocked(enqueue).mockRejectedValueOnce(new Error("storage full"));
    const res = await saveRawJournalOffline({ entry: ENTRY });
    expect(res.queued).toBe(false);
    expect(res.filepath).toBe("file:///v/Journal/2026-12-03.md");
  });

  it("a failed history write does not fail an entry already in the day file", async () => {
    vi.mocked(chainHistoryWrite).mockRejectedValueOnce(new Error("asyncstorage down"));
    const res = await saveRawJournalOffline({ entry: ENTRY });
    expect(res.queued).toBe(true);
    await expect(res.historyWrite).resolves.toBeUndefined();
  });

  it("propagates a failure of the write itself — nothing was saved, nothing queued", async () => {
    vi.mocked(saveRawJournalEntry).mockRejectedValueOnce(new Error("permission denied"));
    await expect(saveRawJournalOffline({ entry: ENTRY })).rejects.toThrow("permission denied");
    expect(enqueue).not.toHaveBeenCalled();
    expect(chainHistoryWrite).not.toHaveBeenCalled();
  });

  it("titles an empty-first-line entry sensibly", async () => {
    await saveRawJournalOffline({ entry: { ...ENTRY, text: "\n\n  " } });
    expect(chainHistoryWrite).toHaveBeenCalledWith(expect.objectContaining({ title: "Journal entry" }));
  });
});
