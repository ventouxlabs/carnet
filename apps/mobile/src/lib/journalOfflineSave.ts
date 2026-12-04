/**
 * The offline Journal capture, end to end: write the raw entry into the day
 * file, record it, index it, and queue an in-place retry — so the screen only
 * wires state. Mirrors personOfflineSave.ts.
 *
 * Called when a Journal capture's enrichment failed TRANSIENTLY (no
 * connection). A permanent or not-configured failure never lands here: saving a
 * raw entry would not help, so the screen surfaces the message and keeps the
 * form.
 */

import { chainHistoryWrite } from "./captureHistory";
import { localId } from "./captureLocalIds";
import {
  saveRawJournalEntry,
  type RawJournalEntryInput,
  type SavedRawJournalEntry,
} from "./journalRawEntry";
import type { FinishJournalEntryOutcome } from "./journalRawEntry";
import type { EnrichIdeaOutcome } from "./ideaSaveFirst";
import { enqueue, type QueuePayload } from "./queue";
import { upsertNoteInIndex } from "./vault";
import type { VaultContext } from "./vaultContext";

/** The in-place retry the queue drains: it enriches the entry already in the
 * day file (found by id) rather than appending a second copy. */
export function buildJournalRetryPayload(
  entry: { date: string; text: string },
  id: string,
  vaultContext?: VaultContext,
): QueuePayload {
  return {
    mode: "journal",
    transcript: entry.text,
    notes: "",
    date: entry.date,
    pendingEntryId: id,
    vaultContext,
  };
}

/** Title shown in Recent for a raw entry, before enrichment gives it one. */
function rawJournalTitle(text: string): string {
  const line = text
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  return line ? line.slice(0, 80) : "Journal entry";
}

export interface SaveRawJournalOfflineResult extends SavedRawJournalEntry {
  /** False when the retry could not be queued: the entry is still safely in the
   * day file, but nothing will finish it automatically — the user has Enrich
   * now. */
  queued: boolean;
  /** The settled history chain, for the screen to hand to the next attempt. */
  historyWrite: Promise<void>;
}

export async function saveRawJournalOffline(input: {
  entry: RawJournalEntryInput;
  vaultContext?: VaultContext;
  /** A prior attempt's history chain, awaited so the two don't interleave. */
  priorHistoryWrite?: Promise<void> | null;
}): Promise<SaveRawJournalOfflineResult> {
  const { entry, vaultContext } = input;
  const saved = await saveRawJournalEntry(entry, vaultContext);

  const historyWrite = chainHistoryWrite({
    priorWrite: input.priorHistoryWrite ?? null,
    resuming: false,
    filepath: saved.filepath,
    mode: "journal",
    title: rawJournalTitle(entry.text),
    id: localId(),
    createdAt: Date.now(),
    profileId: vaultContext?.profileId,
  });
  // History is bookkeeping: the entry is already safe on disk, so a failed
  // Recent write must not turn a saved capture into an error.
  await historyWrite.catch(() => undefined);

  void upsertNoteInIndex(saved.filepath, saved.markdown, vaultContext?.profileId).catch(
    () => undefined,
  );

  let queued = true;
  try {
    await enqueue(buildJournalRetryPayload(entry, saved.id, vaultContext));
  } catch {
    queued = false;
  }
  return { ...saved, queued, historyWrite: historyWrite.catch(() => undefined) };
}

/**
 * Map a journal-entry outcome onto the save-first one the saved screen already
 * knows how to present. An entry that is gone (deleted or reworked in Obsidian)
 * or empty is the same situation the screen calls a conflict: the user's version
 * of the file was kept, and there is nothing to retry.
 */
export function toSaveFirstOutcome(outcome: FinishJournalEntryOutcome): EnrichIdeaOutcome {
  switch (outcome.kind) {
    case "updated":
      return { kind: "updated", markdown: outcome.markdown };
    case "missing":
    case "empty":
    case "cancelled":
      return { kind: "conflict" };
    case "failed":
      return { kind: "failed", transient: outcome.transient, reason: outcome.reason };
  }
}
