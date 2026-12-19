/**
 * Plain-language names, helper text and success/busy copy for the note detail
 * screen's actions. One module so the sheet, the banners, the snackbars and
 * the busy row can never drift apart (the same action used to be "Re-enrich"
 * in one place and "Re-running vision enrichment" in another).
 *
 * React-free by design.
 */

export const ACTION_COPY = {
  enhance: {
    title: "Enhance writing",
    helper: "Rewrite this note's prose with a stronger AI model. Replaces the text.",
    busy: "Enhancing writing…",
    failed: "Enhance writing failed",
  },
  /** Re-run AI cleanup on an image-backed note. */
  reEnrichImage: {
    title: "Re-run AI cleanup",
    helper: "Read the original image again and refresh the title, tags and text.",
  },
  /** Re-run AI cleanup on a text note the user edited. */
  reEnrichText: {
    title: "Re-run AI cleanup",
    helper: "Run AI on this note's current text to refresh its title and tags.",
  },
  reEnrich: {
    busy: "Running AI cleanup…",
    failed: "AI cleanup failed",
    success: "AI cleanup finished.",
  },
  finish: {
    title: "Finish AI cleanup",
    helper: "Saved without AI (offline or failed). Add its title and tags now.",
    success: "AI cleanup finished.",
  },
  transcribe: {
    title: "Transcribe",
    helper: "Turn the audio into a text transcript.",
    busy: "Transcribing audio…",
    failed: "Transcribe failed",
    success: "Transcript added.",
  },
  archive: {
    /** Sheet row, dialog confirm button and failure banner share this verb. */
    title: "Move to Archive",
    helper: "Remove from your notes. The file is kept in Archive/ in your vault.",
    dialogTitle: "Move to Archive?",
    failed: "Couldn't move to Archive",
  },
  save: {
    success: "Note saved.",
    failed: "Save failed",
  },
} as const;

/** Heading for the tag editor in the editing surfaces. */
export const TAGS_AND_DETAILS_LABEL = "Tags & details";

/** Snackbar text after Enhance lands. */
export function enhanceSuccessMessage(providerLabel: string): string {
  return `Writing enhanced with ${providerLabel}.`;
}
