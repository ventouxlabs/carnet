/**
 * The offline Person capture, end to end: write the raw note, record it, index
 * it, and queue an in-place retry — so the screen only wires state.
 *
 * Called when a Person capture's enrichment failed TRANSIENTLY (no connection).
 * A permanent or not-configured failure never lands here: those keep the form
 * and surface the message, because saving a raw note would not help.
 */

import { chainHistoryWrite } from "./captureHistory";
import { localId } from "./captureLocalIds";
import { enqueue } from "./queue";
import { upsertNoteInIndex } from "./vault";
import type { VaultContext } from "./vaultContext";
import { resolveContextRoot } from "./vaultRoot";
import {
  buildPersonRetryPayload,
  rewriteRawPerson,
  writeRawPerson,
  type RawPersonInput,
  type WriteRawPersonResult,
} from "./personSaveFirst";

export interface SaveRawPersonOfflineInput {
  person: RawPersonInput;
  /** Set when resubmitting after Edit: overwrite THIS note, don't write a twin. */
  resumeFilepath?: string | null;
  /** The note's original capture time, pinned across an edit. */
  createdAt?: Date;
  vaultContext?: VaultContext;
  /** A prior attempt's history chain, awaited so the two don't interleave. */
  priorHistoryWrite?: Promise<void> | null;
}

export interface SaveRawPersonOfflineResult extends WriteRawPersonResult {
  /** False when the retry could not be queued: the raw note is still safe, but
   * nothing will finish it automatically — the user has Enrich now. */
  queued: boolean;
  /** The settled history chain, for the screen to hand to the next attempt. */
  historyWrite: Promise<void>;
}

/** Title shown in Recent for a raw Person note, before enrichment names it. */
function rawPersonTitle(person: RawPersonInput): string {
  const line = [person.ocrResult, person.context]
    .flatMap((t) => t.split("\n"))
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  return line ? line.slice(0, 80) : "Person";
}

export async function saveRawPersonOffline(
  input: SaveRawPersonOfflineInput,
): Promise<SaveRawPersonOfflineResult> {
  const { person, vaultContext } = input;
  const root = vaultContext ? resolveContextRoot(vaultContext) : undefined;
  const written = input.resumeFilepath
    ? await rewriteRawPerson({ ...person, filepath: input.resumeFilepath }, input.createdAt)
    : await writeRawPerson(person, input.createdAt, root);

  const historyWrite = chainHistoryWrite({
    priorWrite: input.priorHistoryWrite ?? null,
    resuming: Boolean(input.resumeFilepath),
    filepath: written.filepath,
    mode: "person",
    title: rawPersonTitle(person),
    id: localId(),
    createdAt: Date.now(),
    profileId: vaultContext?.profileId,
  });
  // History is bookkeeping: the note is already safe on disk, so a failed
  // Recent write must not turn a saved capture into an error.
  await historyWrite.catch(() => undefined);

  void upsertNoteInIndex(written.filepath, written.markdown, vaultContext?.profileId).catch(
    () => undefined,
  );

  let queued = true;
  try {
    await enqueue(
      buildPersonRetryPayload(person, {
        filepath: written.filepath,
        baselineMtime: written.mtime,
        baselineContent: written.markdown,
        vaultContext,
      }),
    );
  } catch {
    queued = false;
  }
  return { ...written, queued, historyWrite: historyWrite.catch(() => undefined) };
}
