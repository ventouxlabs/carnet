import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./personSaveFirst", () => ({
  writeRawPerson: vi.fn(async () => ({ filepath: "file:///v/People/ada.md", mtime: 9, markdown: "RAW" })),
  rewriteRawPerson: vi.fn(async () => ({ filepath: "file:///v/People/ada.md", mtime: 10, markdown: "RAW2" })),
  buildPersonRetryPayload: vi.fn((_p: unknown, r: object) => ({ mode: "person", ...r })),
}));
vi.mock("./captureHistory", () => ({ chainHistoryWrite: vi.fn(async () => undefined) }));
vi.mock("./queue", () => ({ enqueue: vi.fn(async () => undefined) }));
vi.mock("./vault", () => ({ upsertNoteInIndex: vi.fn(async () => undefined) }));
vi.mock("./captureLocalIds", () => ({ localId: () => "id-1" }));
vi.mock("./vaultRoot", () => ({ resolveContextRoot: vi.fn(() => ({ uri: "file:///work" })) }));

import { saveRawPersonOffline } from "./personOfflineSave";
import { rewriteRawPerson, writeRawPerson } from "./personSaveFirst";
import { chainHistoryWrite } from "./captureHistory";
import { enqueue } from "./queue";
import { upsertNoteInIndex } from "./vault";

const PERSON = { ocrResult: "Ada Lovelace", context: "met", tags: [], location: undefined };
const CTX = { profileId: "work", rootUri: "file:///work" } as never;

beforeEach(() => vi.clearAllMocks());

describe("saveRawPersonOffline", () => {
  it("writes a new raw note, records it, indexes it and queues an in-place retry", async () => {
    const res = await saveRawPersonOffline({ person: PERSON, vaultContext: CTX });
    expect(writeRawPerson).toHaveBeenCalledWith(PERSON, undefined, { uri: "file:///work" });
    expect(chainHistoryWrite).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "person", title: "Ada Lovelace", resuming: false, profileId: "work" }),
    );
    expect(upsertNoteInIndex).toHaveBeenCalledWith("file:///v/People/ada.md", "RAW", "work");
    expect(enqueue).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "person", filepath: "file:///v/People/ada.md", baselineMtime: 9, baselineContent: "RAW" }),
    );
    expect(res).toMatchObject({ filepath: "file:///v/People/ada.md", queued: true });
  });

  it("on resubmit after Edit, overwrites the same note and replaces its history row", async () => {
    await saveRawPersonOffline({ person: PERSON, resumeFilepath: "file:///v/People/ada.md" });
    expect(rewriteRawPerson).toHaveBeenCalled();
    expect(writeRawPerson).not.toHaveBeenCalled();
    expect(chainHistoryWrite).toHaveBeenCalledWith(expect.objectContaining({ resuming: true }));
  });

  it("keeps the note and reports queued:false when the retry can't be queued", async () => {
    vi.mocked(enqueue).mockRejectedValueOnce(new Error("storage full"));
    const res = await saveRawPersonOffline({ person: PERSON });
    expect(res.queued).toBe(false);
    expect(res.filepath).toBe("file:///v/People/ada.md");
  });

  it("a failed history write does not fail a capture that is already on disk", async () => {
    vi.mocked(chainHistoryWrite).mockRejectedValueOnce(new Error("asyncstorage down"));
    const res = await saveRawPersonOffline({ person: PERSON });
    expect(res.queued).toBe(true);
    await expect(res.historyWrite).resolves.toBeUndefined();
  });

  it("propagates a failure of the raw write itself — nothing was saved", async () => {
    vi.mocked(writeRawPerson).mockRejectedValueOnce(new Error("permission denied"));
    await expect(saveRawPersonOffline({ person: PERSON })).rejects.toThrow("permission denied");
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("titles a context-only capture from the context", async () => {
    await saveRawPersonOffline({ person: { ...PERSON, ocrResult: "", context: "met at a bar" } });
    expect(chainHistoryWrite).toHaveBeenCalledWith(expect.objectContaining({ title: "met at a bar" }));
  });
});
