/**
 * Maps the banner's failure slot to its Retry and Dismiss behaviour, so the
 * screen supplies raw handlers once and this decides which apply. Retry is
 * omitted (undefined) for slots where re-running makes no sense.
 */

import type { NoteIssueSlot } from "./recentDetailView";

export interface NoteIssueHandlerSources {
  /** Retry a failed save; only meaningful while still editing. */
  retrySave?: () => void;
  retryArchive: () => void;
  retryKarakeep: () => void;
  retryTranscribe: () => void;
  retryReEnrich: () => void;
  retryEnhance: () => void;
  retryAttachPhoto: () => void;
  clear: Record<NoteIssueSlot, () => void>;
}

export function issueHandlers(
  slot: NoteIssueSlot,
  src: NoteIssueHandlerSources,
): { onRetry: (() => void) | undefined; onDismiss: () => void } {
  const retry: Record<NoteIssueSlot, (() => void) | undefined> = {
    edit: src.retrySave,
    archive: src.retryArchive,
    karakeep: src.retryKarakeep,
    transcribe: src.retryTranscribe,
    reEnrich: src.retryReEnrich,
    enhance: src.retryEnhance,
    attachPhoto: src.retryAttachPhoto,
  };
  return { onRetry: retry[slot], onDismiss: src.clear[slot] };
}
