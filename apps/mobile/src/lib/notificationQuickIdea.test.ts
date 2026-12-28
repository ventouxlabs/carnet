import { beforeEach, describe, expect, it, vi } from "vitest";

// notificationQuickIdea orchestrates the save-first path for the notification
// inline-reply (B5). Its disk-write / enrichment / mtime internals live in
// ideaSaveFirst.ts and are covered by ideaSaveFirst.test.ts; here we mock those
// collaborators and assert the HEADLESS orchestration: the empty-input no-op,
// that the save-first write happens before enrichment (no app open), the
// recents bookkeeping, and the transient-failure enqueue — exactly what B5 adds.

// ── Mock the save-first primitives ───────────────────────────────────────────

const writeRawIdeaMock = vi.fn();
const enrichIdeaInPlaceMock = vi.fn();

vi.mock("./ideaSaveFirst", () => ({
  DRIVE_INBOX_RECEIPT_FIELD: "carnet_drive_inbox_receipt",
  PENDING_ENRICH_STATUS: "pending-enrich",
  writeRawIdea: (...args: unknown[]) => writeRawIdeaMock(...args),
  enrichIdeaInPlace: (...args: unknown[]) => enrichIdeaInPlaceMock(...args),
}));

const listNoteFilesInRootMock = vi.fn(async (_root: unknown) => []);
const readNoteMock = vi.fn();
const getModificationTimeMock = vi.fn(async (_filepath: string) => null);
vi.mock("./writer", () => ({
  listNoteFilesInRoot: (root: unknown) => listNoteFilesInRootMock(root),
  readNote: (...args: unknown[]) => readNoteMock(...args),
  getModificationTime: (filepath: string) => getModificationTimeMock(filepath),
}));
vi.mock("./frontmatter", () => ({
  extractFrontmatterField: vi.fn(() => null),
}));
const completeDriveInboxReceiptMock = vi.fn(async (_receiptId: string) => true);
const releaseDriveInboxReceiptForRetryMock = vi.fn(async (_receiptId: string) => true);
vi.mock("./captureNotification", () => ({
  completeDriveInboxReceipt: (receiptId: string) => completeDriveInboxReceiptMock(receiptId),
  releaseDriveInboxReceiptForRetry: (receiptId: string) => releaseDriveInboxReceiptForRetryMock(receiptId),
}));

// ── Mock recents / index / queue side effects ────────────────────────────────

const recordCaptureMock = vi.fn().mockResolvedValue(undefined);
const invalidateTagIndexMock = vi.fn().mockResolvedValue(undefined);
const enqueueMock = vi.fn().mockResolvedValue(undefined);

vi.mock("./storage", () => ({
  recordCapture: (...args: unknown[]) => recordCaptureMock(...args),
}));
vi.mock("./vault", () => ({
  invalidateTagIndex: (...args: unknown[]) => invalidateTagIndexMock(...args),
}));
vi.mock("./queue", () => ({
  enqueue: (...args: unknown[]) => enqueueMock(...args),
}));
vi.mock("./settings", () => ({
  getSettings: vi.fn(async () => ({ captureFolderPath: "" })),
}));
vi.mock("./vaultRoot", () => ({
  resolveContextRoot: vi.fn((context: { rootUri: string }) => ({ uri: context.rootUri })),
}));
vi.mock("@carnet/shared", () => ({
  deriveTitle: vi.fn((text: string) => text.split("\n")[0]?.trim() || ""),
}));

const findQuickIdeaWriteMock = vi.fn();
const recordQuickIdeaWriteMock = vi.fn();
vi.mock("./quickIdeaLedger", () => ({
  findQuickIdeaWrite: (id: string) => findQuickIdeaWriteMock(id),
  recordQuickIdeaWrite: (entry: unknown) => recordQuickIdeaWriteMock(entry),
  fingerprint: (markdown: string) => markdown,
}));

import { extractFrontmatterField } from "./frontmatter";
import { handleQuickIdeaCapture } from "./notificationQuickIdea";
import { getSettings } from "./settings";

/** What writeRawIdea actually returns alongside filepath/mtime. Stubs MUST
 * carry it: it is the content baseline the SAF conflict guard runs on. */
const RAW_MD = "---\ncreated: 2026-08-09\nstatus: pending-enrich\n---\nquick idea\n";

beforeEach(() => {
  writeRawIdeaMock.mockReset();
  enrichIdeaInPlaceMock.mockReset();
  recordCaptureMock.mockReset().mockResolvedValue(undefined);
  invalidateTagIndexMock.mockReset().mockResolvedValue(undefined);
  enqueueMock.mockReset().mockResolvedValue(undefined);
  listNoteFilesInRootMock.mockReset().mockResolvedValue([]);
  readNoteMock.mockReset();
  getModificationTimeMock.mockReset();
  completeDriveInboxReceiptMock.mockReset().mockResolvedValue(true);
  releaseDriveInboxReceiptForRetryMock.mockReset().mockResolvedValue(true);
  vi.mocked(getSettings).mockReset();
  vi.mocked(getSettings).mockResolvedValue({ captureFolderPath: "" } as Awaited<ReturnType<typeof getSettings>>);
});

/** Default happy-path stubs: raw write lands, enrichment updates in place. */
function happyPath(): void {
  writeRawIdeaMock.mockResolvedValue({
    filepath: "file:///data/Ideas/quick.md",
    slug: "quick",
    mtime: 1001,
    markdown: RAW_MD,
  });
  enrichIdeaInPlaceMock.mockResolvedValue({ kind: "updated" });
}

// ── Empty-input no-op (required behavior 3) ──────────────────────────────────

describe("handleQuickIdeaCapture — empty input", () => {
  it("no-ops on an empty string — nothing written, nothing enriched", async () => {
    const result = await handleQuickIdeaCapture("");
    expect(result).toEqual({ kind: "empty" });
    expect(writeRawIdeaMock).not.toHaveBeenCalled();
    expect(enrichIdeaInPlaceMock).not.toHaveBeenCalled();
    expect(recordCaptureMock).not.toHaveBeenCalled();
  });

  it("no-ops on whitespace-only input", async () => {
    const result = await handleQuickIdeaCapture("   \n\t  ");
    expect(result).toEqual({ kind: "empty" });
    expect(writeRawIdeaMock).not.toHaveBeenCalled();
  });

  it("no-ops on null/undefined-ish input without throwing", async () => {
    // The native bridge could hand across a missing extra.
    const result = await handleQuickIdeaCapture(undefined as unknown as string);
    expect(result).toEqual({ kind: "empty" });
    expect(writeRawIdeaMock).not.toHaveBeenCalled();
  });
});

// ── Save-first write lands before enrichment (required behavior 1) ────────────

describe("handleQuickIdeaCapture — save-first ordering", () => {
  it("writes the raw note via the save-first path BEFORE enriching (app never opens)", async () => {
    const order: string[] = [];
    writeRawIdeaMock.mockImplementation(async () => {
      order.push("write");
      return {
        filepath: "file:///data/Ideas/kite.md",
        slug: "kite",
        mtime: 1001,
        markdown: RAW_MD,
      };
    });
    enrichIdeaInPlaceMock.mockImplementation(async () => {
      order.push("enrich");
      return { kind: "updated" };
    });

    const result = await handleQuickIdeaCapture("Build a kite");

    expect(order).toEqual(["write", "enrich"]);
    // The raw text (trimmed) is what gets written — no LLM in the write path.
    expect(writeRawIdeaMock).toHaveBeenCalledWith(
      { text: "Build a kite", tags: [] },
      undefined,
      { uri: "" },
    );
    expect(result).toEqual({ kind: "enriched" });
  });

  it("trims the submitted text before writing", async () => {
    happyPath();
    await handleQuickIdeaCapture("  padded idea  ");
    expect(writeRawIdeaMock).toHaveBeenCalledWith(
      { text: "padded idea", tags: [] },
      undefined,
      { uri: "" },
    );
  });

  it("records a recents entry and invalidates the tag index after the write", async () => {
    happyPath();
    await handleQuickIdeaCapture("Note me");
    expect(recordCaptureMock).toHaveBeenCalledTimes(1);
    const entry = recordCaptureMock.mock.calls[0][0];
    expect(entry).toMatchObject({
      mode: "idea",
      title: "Note me",
      filepath: "file:///data/Ideas/quick.md",
    });
    expect(entry.id).toBeTruthy();
    expect(invalidateTagIndexMock).toHaveBeenCalledTimes(1);
  });

  it("pins all headless bookkeeping to the profile active at task start", async () => {
    vi.mocked(getSettings).mockResolvedValue({
      captureFolderPath: "file:///work",
      vaultProfiles: [
        { id: "default", name: "Personal", rootUri: "file:///personal", createdAt: 0 },
        { id: "work", name: "Work", rootUri: "file:///work", createdAt: 1 },
      ],
      activeVaultProfileId: "work",
    } as Awaited<ReturnType<typeof getSettings>>);
    happyPath();

    await handleQuickIdeaCapture("work reply");

    expect(writeRawIdeaMock).toHaveBeenCalledWith(expect.anything(), undefined, { uri: "file:///work" });
    expect(enrichIdeaInPlaceMock).toHaveBeenCalledWith(
      expect.objectContaining({
        vaultContext: { profileId: "work", rootUri: "file:///work" },
      }),
    );
    expect(recordCaptureMock).toHaveBeenCalledWith(expect.anything(), "work");
    expect(invalidateTagIndexMock).toHaveBeenCalledWith("work");
  });

  it("uses a valid receipt-time context instead of rereading the now-active profile", async () => {
    vi.mocked(getSettings).mockResolvedValue({
      captureFolderPath: "file:///later-active",
      vaultProfiles: [
        { id: "later", name: "Later active", rootUri: "file:///later-active", createdAt: 0 },
      ],
      activeVaultProfileId: "later",
    } as Awaited<ReturnType<typeof getSettings>>);
    happyPath();

    const receiptId = "33333333-3333-3333-3333-333333333333";
    await handleQuickIdeaCapture(
      "car reply",
      {
        profileId: "receipt-profile",
        rootUri: "content://provider/tree/receipt-vault",
      },
      receiptId,
    );

    expect(getSettings).not.toHaveBeenCalled();
    expect(writeRawIdeaMock).toHaveBeenCalledWith(
      { text: "car reply", tags: [], receiptId },
      undefined,
      { uri: "content://provider/tree/receipt-vault" },
    );
    expect(recordCaptureMock).toHaveBeenCalledWith(expect.anything(), "receipt-profile");
    expect(invalidateTagIndexMock).toHaveBeenCalledWith("receipt-profile");
    expect(enrichIdeaInPlaceMock).toHaveBeenCalledWith(
      expect.objectContaining({
        vaultContext: {
          profileId: "receipt-profile",
          rootUri: "content://provider/tree/receipt-vault",
        },
      }),
    );
    expect(completeDriveInboxReceiptMock).toHaveBeenCalledWith(receiptId);
    expect(releaseDriveInboxReceiptForRetryMock).not.toHaveBeenCalled();
  });

  it("keeps a valid receipt-time context on a transient retry queue row", async () => {
    writeRawIdeaMock.mockResolvedValue({
      filepath: "content://provider/tree/receipt-vault/document/Ideas%2Fcar.md",
      slug: "car",
      mtime: null,
      markdown: RAW_MD,
    });
    enrichIdeaInPlaceMock.mockResolvedValue({
      kind: "failed",
      transient: true,
      reason: "network down",
    });
    const receiptContext = {
      profileId: "receipt-profile",
      rootUri: "content://provider/tree/receipt-vault",
    };

    const result = await handleQuickIdeaCapture(
      "queue car reply",
      receiptContext,
      "44444444-4444-4444-4444-444444444444",
    );

    expect(result).toEqual({ kind: "queued" });
    expect(getSettings).not.toHaveBeenCalled();
    expect(enqueueMock).toHaveBeenCalledWith(
      expect.objectContaining({ vaultContext: receiptContext }),
    );
  });

  it("falls back to the generic quick-idea Settings snapshot for malformed receipt context", async () => {
    happyPath();

    await handleQuickIdeaCapture("generic fallback", {
      profileId: "not a valid profile id",
      rootUri: "file:///ignored",
    });

    expect(getSettings).toHaveBeenCalledTimes(1);
    expect(writeRawIdeaMock).toHaveBeenCalledWith(
      { text: "generic fallback", tags: [] },
      undefined,
      { uri: "" },
    );
  });

  it("fails closed for a Drive Inbox receipt with malformed context", async () => {
    happyPath();

    const result = await handleQuickIdeaCapture(
      "never route this to the active vault",
      { profileId: "bad id", rootUri: "file:///wrong-vault" },
      "11111111-1111-1111-1111-111111111111",
    );

    expect(result).toEqual({ kind: "write-failed", reason: "Drive Inbox vault context missing" });
    expect(getSettings).not.toHaveBeenCalled();
    expect(writeRawIdeaMock).not.toHaveBeenCalled();
    expect(recordCaptureMock).not.toHaveBeenCalled();
    expect(invalidateTagIndexMock).not.toHaveBeenCalled();
    expect(enrichIdeaInPlaceMock).not.toHaveBeenCalled();
    expect(enqueueMock).not.toHaveBeenCalled();
    expect(releaseDriveInboxReceiptForRetryMock).toHaveBeenCalledWith(
      "11111111-1111-1111-1111-111111111111",
    );
  });

  it("releases a Drive Inbox receipt for retry when the handler throws", async () => {
    happyPath();
    completeDriveInboxReceiptMock.mockRejectedValueOnce(new Error("native bridge unavailable"));
    const receiptId = "22222222-2222-2222-2222-222222222222";

    await expect(
      handleQuickIdeaCapture(
        "retry this receipt",
        { profileId: "receipt-profile", rootUri: "file:///receipt-vault" },
        receiptId,
      ),
    ).rejects.toThrow("native bridge unavailable");

    expect(releaseDriveInboxReceiptForRetryMock).toHaveBeenCalledWith(receiptId);
  });

  it("still reports success if recents bookkeeping throws (note is safe on disk)", async () => {
    happyPath();
    recordCaptureMock.mockRejectedValue(new Error("AsyncStorage unavailable"));
    const result = await handleQuickIdeaCapture("resilient");
    expect(result).toEqual({ kind: "enriched" });
  });
});

// ── Enrichment fires async after the write (required behavior 2) ──────────────

describe("handleQuickIdeaCapture — async enrichment outcomes", () => {
  it("passes the raw-write mtime baseline into enrichIdeaInPlace as the guard", async () => {
    happyPath();
    await handleQuickIdeaCapture("guard me");
    expect(enrichIdeaInPlaceMock).toHaveBeenCalledWith(
      expect.objectContaining({
        filepath: "file:///data/Ideas/quick.md",
        expectedMtime: 1001,
        text: "guard me",
        tags: [],
      }),
    );
  });

  it("passes the raw markdown as the content baseline, the only guard SAF vaults get", async () => {
    // getModificationTime returns null for every content:// URI — the normal
    // Android/Syncthing vault — so `expectedMtime` alone leaves the guard inert
    // (pinned at the writer level in writerSaf.test.ts). Dropping `markdown` in
    // writeRawIdea's destructure was exactly how this path lost its guard: a
    // stale enrichment could overwrite an edit made during the model call.
    happyPath();
    await handleQuickIdeaCapture("guard me");
    expect(enrichIdeaInPlaceMock).toHaveBeenCalledWith(
      expect.objectContaining({ expectedMtime: 1001, expectedContent: RAW_MD }),
    );
  });

  it("queues the capture for a later drain on a TRANSIENT enrichment failure", async () => {
    writeRawIdeaMock.mockResolvedValue({
      filepath: "file:///data/Ideas/offline.md",
      slug: "offline",
      mtime: 2002,
      markdown: RAW_MD,
    });
    enrichIdeaInPlaceMock.mockResolvedValue({
      kind: "failed",
      transient: true,
      reason: "network down",
    });

    const result = await handleQuickIdeaCapture("offline idea");

    expect(result).toEqual({ kind: "queued" });
    // Re-enqueue must target the note already on disk (filepath + baselineMtime)
    // so the drain updates it in place instead of writing a duplicate.
    expect(enqueueMock).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: "idea",
        text: "offline idea",
        filepath: "file:///data/Ideas/offline.md",
        baselineMtime: 2002,
      }),
    );
  });

  it("carries the content baseline into the queue row so the drain still has a guard", async () => {
    // The more dangerous half: this row is drained by queue.ts hours later,
    // with no UI in the loop. Without baselineContent the drain's in-place
    // overwrite is completely unguarded on a SAF vault.
    writeRawIdeaMock.mockResolvedValue({
      filepath: "file:///data/Ideas/offline.md",
      slug: "offline",
      mtime: 2002,
      markdown: RAW_MD,
    });
    enrichIdeaInPlaceMock.mockResolvedValue({
      kind: "failed",
      transient: true,
      reason: "network down",
    });

    await handleQuickIdeaCapture("offline idea");

    expect(enqueueMock).toHaveBeenCalledWith(
      expect.objectContaining({ baselineMtime: 2002, baselineContent: RAW_MD }),
    );
  });

  it("does NOT queue on a PERMANENT enrichment failure — reports degraded", async () => {
    happyPath();
    enrichIdeaInPlaceMock.mockResolvedValue({
      kind: "failed",
      transient: false,
      reason: "HTTP 400",
    });
    const result = await handleQuickIdeaCapture("bad request");
    expect(result).toEqual({ kind: "degraded", reason: "HTTP 400" });
    expect(enqueueMock).not.toHaveBeenCalled();
  });

  it("reports conflict (user version kept) when the note changed during enrichment", async () => {
    happyPath();
    enrichIdeaInPlaceMock.mockResolvedValue({ kind: "conflict" });
    const result = await handleQuickIdeaCapture("racey");
    expect(result).toEqual({ kind: "conflict" });
    expect(enqueueMock).not.toHaveBeenCalled();
  });

  it("still reports queued if the enqueue itself fails (raw note remains on disk)", async () => {
    happyPath();
    enrichIdeaInPlaceMock.mockResolvedValue({
      kind: "failed",
      transient: true,
      reason: "timeout",
    });
    enqueueMock.mockRejectedValue(new Error("queue write failed"));
    const result = await handleQuickIdeaCapture("still safe");
    expect(result).toEqual({ kind: "queued" });
  });
});

// ── Raw-write failure — nothing saved, no enrichment attempted ────────────────

describe("handleQuickIdeaCapture — raw write failure", () => {
  it("reports write-failed and does not enrich when the raw write throws", async () => {
    writeRawIdeaMock.mockRejectedValue(new Error("disk full"));
    const result = await handleQuickIdeaCapture("cannot save");
    expect(result).toEqual({ kind: "write-failed", reason: "disk full" });
    expect(enrichIdeaInPlaceMock).not.toHaveBeenCalled();
    expect(recordCaptureMock).not.toHaveBeenCalled();
  });
});

// ── Drive Inbox receipt resume (characterization — note-capture-mode Task 5) ─
//
// Pinned BEFORE ideaSaveFirst learns the note mode. findReceiptRawNote scans
// Ideas/ only — which is why a Drive Inbox receipt must never be written as a
// note: its raw file would land in Notes/, a restarted task would never find
// it, and the retry would write a duplicate.

describe("handleQuickIdeaCapture — Drive Inbox receipt resume", () => {
  const RECEIPT = "55555555-5555-5555-5555-555555555555";
  const CONTEXT = { profileId: "receipt-profile", rootUri: "file:///receipt-vault" };
  const MARKED = `---\ncreated: 2026-09-27\nstatus: pending-enrich\ncarnet_drive_inbox_receipt: ${RECEIPT}\n---\ncar reply\n`;

  it("resumes the raw note already in Ideas/ instead of writing a second one", async () => {
    const { extractFrontmatterField } = await import("./frontmatter");
    // Once: the scan reads exactly one file (the Ideas/ one), so nothing leaks
    // into later tests — this file's beforeEach never resets this mock.
    vi.mocked(extractFrontmatterField).mockImplementationOnce((markdown, field) =>
      field === "carnet_drive_inbox_receipt" && markdown.includes(RECEIPT) ? RECEIPT : null,
    );
    listNoteFilesInRootMock.mockResolvedValueOnce([
      { uri: "file:///receipt-vault/Notes/car-reply.md", name: "car-reply.md", subdir: "Notes" },
      { uri: "file:///receipt-vault/Ideas/car-reply.md", name: "car-reply.md", subdir: "Ideas" },
    ] as never[]);
    readNoteMock.mockResolvedValue(MARKED);
    enrichIdeaInPlaceMock.mockResolvedValue({ kind: "updated" });

    const result = await handleQuickIdeaCapture("car reply", CONTEXT, RECEIPT);

    expect(result).toEqual({ kind: "enriched" });
    expect(writeRawIdeaMock).not.toHaveBeenCalled();
    // The Notes/ entry carries the same marker but is never even read.
    expect(readNoteMock).toHaveBeenCalledTimes(1);
    expect(readNoteMock).toHaveBeenCalledWith("file:///receipt-vault/Ideas/car-reply.md");
    expect(enrichIdeaInPlaceMock).toHaveBeenCalledWith(
      expect.objectContaining({
        filepath: "file:///receipt-vault/Ideas/car-reply.md",
        expectedContent: MARKED,
        vaultContext: CONTEXT,
      }),
    );
    expect(completeDriveInboxReceiptMock).toHaveBeenCalledWith(RECEIPT);
  });
});

// Android redelivers a reply if it stops the app before the task finishes.
describe("handleQuickIdeaCapture — a redelivered reply", () => {
  const written = { id: "reply-1", filepath: "file:///Ideas/quick-idea.md", fingerprint: RAW_MD };

  beforeEach(() => {
    findQuickIdeaWriteMock.mockReset().mockResolvedValue(null);
    recordQuickIdeaWriteMock.mockReset().mockResolvedValue(undefined);
    writeRawIdeaMock.mockResolvedValue({ filepath: written.filepath, mtime: null, markdown: RAW_MD });
    enrichIdeaInPlaceMock.mockResolvedValue({ kind: "updated", markdown: "done" });
    vi.mocked(extractFrontmatterField).mockReturnValue(null);
  });

  it("records the reply's file before enriching", async () => {
    await handleQuickIdeaCapture("quick idea", undefined, undefined, "reply-1");
    expect(recordQuickIdeaWriteMock).toHaveBeenCalledWith(expect.objectContaining(written));
  });

  it("finishes the unfinished note instead of writing a second one", async () => {
    findQuickIdeaWriteMock.mockResolvedValue(written);
    readNoteMock.mockResolvedValue(RAW_MD);
    vi.mocked(extractFrontmatterField).mockReturnValue("pending-enrich");

    const result = await handleQuickIdeaCapture("quick idea", undefined, undefined, "reply-1");

    expect(result).toEqual({ kind: "enriched" });
    expect(writeRawIdeaMock).not.toHaveBeenCalled();
    expect(recordCaptureMock).not.toHaveBeenCalled();
    expect(enrichIdeaInPlaceMock).toHaveBeenCalledWith(
      expect.objectContaining({ filepath: written.filepath, expectedContent: RAW_MD }),
    );
  });

  it.each([
    ["was already finished", async () => "a tidied note"],
    ["was edited", async () => `${RAW_MD}my addition`],
    ["was deleted or archived", async () => Promise.reject(new Error("gone"))],
  ])("leaves a note that %s alone", async (_case, read) => {
    findQuickIdeaWriteMock.mockResolvedValue(written);
    readNoteMock.mockImplementation(read);

    const result = await handleQuickIdeaCapture("quick idea", undefined, undefined, "reply-1");

    expect(result).toEqual({ kind: "saved" });
    expect(writeRawIdeaMock).not.toHaveBeenCalled();
    expect(enrichIdeaInPlaceMock).not.toHaveBeenCalled();
  });

  it("writes a new note for a new reply with the same words", async () => {
    await handleQuickIdeaCapture("quick idea", undefined, undefined, "reply-2");
    expect(writeRawIdeaMock).toHaveBeenCalledTimes(1);
  });
});
