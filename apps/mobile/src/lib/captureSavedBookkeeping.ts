/**
 * What follows a confirmed (previewed) capture's vault write, identical for
 * Idea, Journal and Person: the recents-history row, the cached tag index, and
 * dropping the draft.
 */

import type { MutableRefObject } from "react";

import { clearDraft } from "./captureDraft";
import { localId } from "./captureLocalIds";
import { recordCapture, type CaptureMode } from "./storage";
import { upsertNoteInIndex } from "./vault";
import type { VaultContext } from "./vaultContext";

export interface ConfirmedCapture {
  mode: CaptureMode;
  title: string;
  filepath: string;
  /** The whole note as it now stands on disk — the index row is replaced by it. */
  markdown: string;
  attemptVaultContextRef: MutableRefObject<VaultContext | null>;
  draftProfileId: string;
}

/** Rejects only if the history write does; the index upsert and draft removal
 * are best-effort and not awaited. */
export async function bookkeepConfirmedCapture({
  mode,
  title,
  filepath,
  markdown,
  attemptVaultContextRef,
  draftProfileId,
}: ConfirmedCapture): Promise<void> {
  await recordCapture(
    { id: localId(), mode, title, filepath, createdAt: Date.now() },
    attemptVaultContextRef.current?.profileId,
  );
  void upsertNoteInIndex(
    filepath,
    markdown,
    attemptVaultContextRef.current?.profileId,
  ).catch(() => undefined);
  void clearDraft(mode, attemptVaultContextRef.current?.profileId ?? draftProfileId).catch(() => undefined);
}
