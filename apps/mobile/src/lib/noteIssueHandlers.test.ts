import { describe, expect, it, vi } from "vitest";

import { issueHandlers, type NoteIssueHandlerSources } from "./noteIssueHandlers";
import type { NoteIssueSlot } from "./recentDetailView";

const SLOTS: NoteIssueSlot[] = [
  "edit",
  "archive",
  "karakeep",
  "transcribe",
  "reEnrich",
  "enhance",
  "attachPhoto",
];

function sources(): NoteIssueHandlerSources {
  return {
    retrySave: vi.fn(),
    retryArchive: vi.fn(),
    retryKarakeep: vi.fn(),
    retryTranscribe: vi.fn(),
    retryReEnrich: vi.fn(),
    retryEnhance: vi.fn(),
    retryAttachPhoto: vi.fn(),
    clear: Object.fromEntries(SLOTS.map((s) => [s, vi.fn()])) as unknown as NoteIssueHandlerSources["clear"],
  };
}

describe("issueHandlers", () => {
  it("routes each slot to its own retry and its own dismiss", () => {
    const src = sources();
    const retries: Record<NoteIssueSlot, unknown> = {
      edit: src.retrySave,
      archive: src.retryArchive,
      karakeep: src.retryKarakeep,
      transcribe: src.retryTranscribe,
      reEnrich: src.retryReEnrich,
      enhance: src.retryEnhance,
      attachPhoto: src.retryAttachPhoto,
    };
    for (const slot of SLOTS) {
      const h = issueHandlers(slot, src);
      expect(h.onRetry).toBe(retries[slot]);
      h.onDismiss();
      expect(src.clear[slot]).toHaveBeenCalledTimes(1);
    }
  });

  it("offers no Retry for a save error when not editing", () => {
    const src = { ...sources(), retrySave: undefined };
    expect(issueHandlers("edit", src).onRetry).toBeUndefined();
  });
});
