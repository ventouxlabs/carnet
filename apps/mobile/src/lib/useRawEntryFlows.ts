/**
 * The offline Person and Journal capture flows, lifted out of CaptureScreen.
 *
 * When a Person or Journal capture's enrichment fails offline, the user's words
 * are saved into the vault first (a raw note in People/, a raw entry in today's
 * Journal day file — see personSaveFirst.ts / journalRawEntry.ts) and the saved
 * screen offers Enrich now and Edit. This hook owns everything specific to that:
 * the raw writes, re-enrichment, Edit-then-Send, and what to restore when Edit is
 * tapped mid-flight. The screen keeps the form, the phase machine and the Idea /
 * Note flows, and reaches in through the small surface this returns.
 *
 * It is a straight relocation of code that lived inline (CaptureScreen had grown
 * past 1,500 lines): the functions are recreated each render from the deps they
 * close over, exactly as before, so behaviour — including every race guard — is
 * unchanged. The screen's tests are the contract.
 */

import { useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from "react";

import { clearDraft } from "./captureDraft";
import type { CapturePhase } from "./captureDisplay";
import { todayLocal } from "./captureLocalIds";
import { buildJournalRetryPayload, saveRawJournalOffline, toSaveFirstOutcome } from "./journalOfflineSave";
import { editRawJournalEntry, finishJournalEntry } from "./journalRawEntry";
import type { EnrichIdeaOutcome } from "./ideaSaveFirst";
import { saveRawPersonOffline } from "./personOfflineSave";
import { buildPersonRetryPayload, enrichRawPersonInPlace, type RawPersonInput } from "./personSaveFirst";
import { getQueueDepth, type QueuePayload } from "./queue";
import { saveFirstQueuedNotice, SAVE_FIRST_QUEUE_FAILED_NOTICE } from "./saveFirstOutcome";
import type { CaptureMode } from "./storage";
import { upsertNoteInIndex } from "./vault";
import type { VaultContext } from "./vaultContext";
import { getModificationTime, readNote, type AttachmentRef, type Place } from "./writer";

/** A raw Journal entry saved offline: which day file it is in, which entry, and
 * the form values to put back on Edit. `text` is the combined words that were
 * written into the file. */
export interface SavedJournalEntry {
  date: string;
  id: string;
  text: string;
  transcript: string;
  notes: string;
  tags: string[];
  location: string | null;
  places: Place[];
}

/** What the flows read and write on the screen. Everything here is owned by
 * CaptureScreen (the form, the phase machine, the shared race-guard refs); the
 * hook never creates screen state of its own beyond the raw-entry bookkeeping. */
export interface RawEntryFlowDeps {
  mode: CaptureMode;
  // The form.
  text: string;
  setText: Dispatch<SetStateAction<string>>;
  ocrText: string;
  setOcrText: Dispatch<SetStateAction<string>>;
  transcript: string;
  setTranscript: Dispatch<SetStateAction<string>>;
  tags: string[];
  setTags: Dispatch<SetStateAction<string[]>>;
  location: string | null;
  setLocation: Dispatch<SetStateAction<string | null>>;
  places: Place[];
  setPlaces: Dispatch<SetStateAction<Place[]>>;
  // The phase machine and the saved-screen banners.
  setPhase: Dispatch<SetStateAction<CapturePhase>>;
  setError: Dispatch<SetStateAction<string | null>>;
  setDegradedReason: Dispatch<SetStateAction<string | null>>;
  setEnrichNotice: Dispatch<SetStateAction<string | null>>;
  setEnrichPending: Dispatch<SetStateAction<boolean>>;
  setSavedFilepath: Dispatch<SetStateAction<string | null>>;
  setQueueDepth: Dispatch<SetStateAction<number>>;
  savedFilepath: string | null;
  editingFilepath: string | null;
  setEditingFilepath: Dispatch<SetStateAction<string | null>>;
  providerLabel: string;
  draftProfileId: string;
  // Race-guard refs shared with the Idea/Note flows.
  submitGenerationRef: MutableRefObject<number>;
  attemptVaultContextRef: MutableRefObject<VaultContext | null>;
  recordCaptureRef: MutableRefObject<Promise<void> | null>;
  rawCreatedAtRef: MutableRefObject<Date | null>;
  // Shared helpers.
  persistAttachments: (vaultContext?: VaultContext | null) => Promise<AttachmentRef[]>;
  clearStagedAttachmentsAndMeta: () => void;
  clearStagedMeta: () => void;
  finishSaveFirst: (
    outcome: EnrichIdeaOutcome,
    ctx: null,
    filepath: string,
    mtime: number | null,
    baselineContent: string | null,
    superseded: () => boolean,
    retryPayload?: QueuePayload,
  ) => Promise<void>;
}

export function useRawEntryFlows(deps: RawEntryFlowDeps) {
  const {
    mode, text, setText, ocrText, setOcrText, transcript, setTranscript, tags, setTags,
    location, setLocation, places, setPlaces, setPhase, setError, setDegradedReason,
    setEnrichNotice, setEnrichPending, setSavedFilepath, setQueueDepth, savedFilepath,
    editingFilepath, setEditingFilepath, providerLabel, draftProfileId, submitGenerationRef,
    attemptVaultContextRef, recordCaptureRef, rawCreatedAtRef, persistAttachments,
    clearStagedAttachmentsAndMeta, clearStagedMeta, finishSaveFirst,
  } = deps;

  // The raw Person note saved offline (see savePersonOffline) — what the saved
  // screen's Enrich now / Edit act on, as saveFirstCtxRef is for Idea/Note.
  const savedPersonRef = useRef<{
    person: RawPersonInput;
    rawMarkdown: string;
  } | null>(null);
  // The raw Journal entry saved offline (see saveJournalOffline).
  const savedJournalRef = useRef<SavedJournalEntry | null>(null);
  // The raw writes of the attempt in flight, published BEFORE they are awaited
  // (the same rule rawWriteRef follows) so an Edit tapped mid-write can await
  // them and learn which note/entry to resume — otherwise the next Send would
  // write a second copy.
  const journalWriteRef = useRef<Promise<{ date: string; id: string }> | null>(null);
  const personWriteRef = useRef<Promise<{ filepath: string }> | null>(null);
  // Set by Edit on a saved raw entry: the next Send rewrites THAT entry's words
  // in the day file and enriches it in place, rather than appending a new one.
  const [editingJournal, setEditingJournal] = useState<{ date: string; id: string } | null>(null);

  /** Enrich now, for a raw Person note saved offline. Same shape as the Idea
   * path above: baseline first, then the bytes at that baseline, then a guarded
   * in-place write — a transient failure re-queues, a permanent one degrades. */
  const reEnrichSavedPerson = async (
    saved: { person: RawPersonInput; rawMarkdown: string },
    filepath: string,
  ): Promise<void> => {
    setError(null);
    setDegradedReason(null);
    setEnrichNotice(null);
    setEnrichPending(false);
    const myGeneration = ++submitGenerationRef.current;
    const superseded = (): boolean => submitGenerationRef.current !== myGeneration;
    setPhase("submitting");
    const baseline = await getModificationTime(filepath);
    const baselineContent = await readNote(filepath).catch(() => null);
    if (superseded()) return;
    const outcome = await enrichRawPersonInPlace({
      filepath,
      expectedMtime: baseline,
      expectedContent: baselineContent,
      rawMarkdown: baselineContent ?? saved.rawMarkdown,
      person: saved.person,
      vaultContext: attemptVaultContextRef.current ?? undefined,
    });
    if (superseded()) return;
    await finishSaveFirst(
      outcome,
      null,
      filepath,
      baseline,
      baselineContent,
      superseded,
      buildPersonRetryPayload(saved.person, {
        filepath,
        baselineMtime: baseline,
        baselineContent,
        vaultContext: attemptVaultContextRef.current ?? undefined,
      }),
    );
  };

  /** Enrich one raw Journal entry in the day file and present the outcome. The
   * model call is not under any lock; the result is applied to the file as it
   * is NOW (see journalRawEntry.ts), so entries appended meanwhile survive. */
  const finishJournalSaved = async (
    saved: SavedJournalEntry,
    filepath: string,
    superseded: () => boolean,
  ): Promise<void> => {
    const vaultContext = attemptVaultContextRef.current ?? undefined;
    const outcome = await finishJournalEntry(
      // An abandoned enrichment (Edit tapped) must not land on words the user
      // is rewriting.
      { date: saved.date, id: saved.id, shouldApply: () => !superseded() },
      vaultContext,
    );
    if (superseded()) return;
    await finishSaveFirst(
      toSaveFirstOutcome(outcome),
      null,
      filepath,
      null,
      null,
      superseded,
      buildJournalRetryPayload({ date: saved.date, text: saved.text }, saved.id, vaultContext),
    );
  };

  /** Enrich now, for a raw Journal entry saved offline. */
  const reEnrichSavedJournal = async (saved: SavedJournalEntry, filepath: string): Promise<void> => {
    setError(null);
    setDegradedReason(null);
    setEnrichNotice(null);
    setEnrichPending(false);
    const myGeneration = ++submitGenerationRef.current;
    const superseded = (): boolean => submitGenerationRef.current !== myGeneration;
    setPhase("submitting");
    await finishJournalSaved(saved, filepath, superseded);
  };

  /** A Journal capture whose enrichment failed transiently: put the words into
   * today's day file as a raw, pending entry rather than the opaque queue. */
  const saveJournalOffline = async (combined: string, superseded: () => boolean): Promise<void> => {
    try {
      // Binaries first (local + offline-safe): the entry embeds their rel-paths.
      const refs = await persistAttachments();
      if (superseded()) return;
      const write = saveRawJournalOffline({
        entry: { date: todayLocal(), text: combined, refs, tags, location, places },
        vaultContext: attemptVaultContextRef.current ?? undefined,
        priorHistoryWrite: recordCaptureRef.current,
      });
      journalWriteRef.current = write.then((w) => ({ date: w.date, id: w.id }));
      const saved = await write;
      recordCaptureRef.current = saved.historyWrite;
      if (superseded()) return;
      savedJournalRef.current = {
        date: saved.date,
        id: saved.id,
        text: combined,
        transcript,
        notes: text,
        tags,
        location,
        places,
      };
      setSavedFilepath(saved.filepath);
      // The capture is safely in the vault — clear the form so a back-out leaves
      // nothing staged and the next capture starts fresh.
      setTranscript("");
      setText("");
      clearStagedAttachmentsAndMeta();
      void clearDraft(mode, attemptVaultContextRef.current?.profileId ?? draftProfileId).catch(() => undefined);
      setQueueDepth(await getQueueDepth());
      setEnrichPending(true);
      setEnrichNotice(saved.queued ? saveFirstQueuedNotice(providerLabel) : SAVE_FIRST_QUEUE_FAILED_NOTICE);
      setPhase("saved");
    } catch (e: unknown) {
      if (superseded()) return;
      // The write itself failed (disk/permission): nothing was saved, so keep
      // the form and say so.
      setError(e instanceof Error ? e.message : String(e));
      setPhase("input");
    }
  };

  /** Send after Edit on a saved raw entry: rewrite its words in the day file,
   * then enrich it in place. Returns false when the entry is no longer in the
   * file (deleted or reworked in Obsidian) — the caller then treats the form as
   * a brand-new capture. */
  const resubmitJournalEdit = async (
    editing: { date: string; id: string },
    combined: string,
    superseded: () => boolean,
  ): Promise<boolean> => {
    const vaultContext = attemptVaultContextRef.current ?? undefined;
    const edited = await editRawJournalEntry(
      { ...editing, text: combined, tags, location },
      vaultContext,
    );
    if (superseded()) return true;
    if (!edited) return false;
    const saved: SavedJournalEntry = {
      ...editing,
      text: combined,
      transcript,
      notes: text,
      tags,
      location,
      places,
    };
    savedJournalRef.current = saved;
    setEditingJournal(null);
    setSavedFilepath(edited.filepath);
    setTranscript("");
    setText("");
    clearStagedAttachmentsAndMeta();
    void clearDraft(mode, attemptVaultContextRef.current?.profileId ?? draftProfileId).catch(() => undefined);
    void upsertNoteInIndex(edited.filepath, edited.markdown, vaultContext?.profileId).catch(() => undefined);
    await finishJournalSaved(saved, edited.filepath, superseded);
    return true;
  };

  /** Write (or, after Edit, rewrite) the raw Person note and queue its retry.
   * The write is published on personWriteRef before it is awaited. */
  const writeRawPersonNote = async (): Promise<{
    person: RawPersonInput;
    saved: Awaited<ReturnType<typeof saveRawPersonOffline>>;
  }> => {
    const person: RawPersonInput = {
      ocrResult: ocrText.trim(),
      context: text.trim(),
      tags,
      location: location ?? undefined,
    };
    const resuming = editingFilepath;
    // Pinned across an Edit — the capture moment did not change.
    const createdAt = (resuming && rawCreatedAtRef.current) || new Date();
    rawCreatedAtRef.current = createdAt;
    const write = saveRawPersonOffline({
      person,
      resumeFilepath: resuming,
      createdAt,
      vaultContext: attemptVaultContextRef.current ?? undefined,
      priorHistoryWrite: recordCaptureRef.current,
    });
    personWriteRef.current = write.then((w) => ({ filepath: w.filepath }));
    const saved = await write;
    recordCaptureRef.current = saved.historyWrite;
    return { person, saved };
  };

  /** The raw note is safely on disk: clear the form so a back-out leaves nothing
   * staged, and remember what Enrich now / Edit act on. */
  const settlePersonSaved = (
    person: RawPersonInput,
    saved: { filepath: string; markdown: string },
  ): void => {
    setEditingFilepath(null);
    setSavedFilepath(saved.filepath);
    savedPersonRef.current = { person, rawMarkdown: saved.markdown };
    setText("");
    setOcrText("");
    clearStagedMeta();
    void clearDraft(mode, attemptVaultContextRef.current?.profileId ?? draftProfileId).catch(() => undefined);
  };

  /** A Person capture whose enrichment failed transiently: keep what the user
   * entered as a raw note in People/ (visible, editable, finishable) instead of
   * parking it in the opaque queue. */
  const savePersonOffline = async (superseded: () => boolean): Promise<void> => {
    try {
      const { person, saved } = await writeRawPersonNote();
      if (superseded()) return;
      settlePersonSaved(person, saved);
      setQueueDepth(await getQueueDepth());
      setEnrichPending(true);
      setEnrichNotice(saved.queued ? saveFirstQueuedNotice(providerLabel) : SAVE_FIRST_QUEUE_FAILED_NOTICE);
      setPhase("saved");
    } catch (e: unknown) {
      if (superseded()) return;
      // The raw write itself failed (disk/permission): nothing was saved, so
      // keep the form and say so.
      setError(e instanceof Error ? e.message : String(e));
      setPhase("input");
    }
  };

  /** Send after Edit on a saved raw Person note: rewrite THAT note, then enrich
   * it in place — online it completes, offline it stays pending. Never the
   * preview-and-confirm path, which would write a second note beside it. */
  const resubmitPersonEdit = async (superseded: () => boolean): Promise<void> => {
    try {
      const { person, saved } = await writeRawPersonNote();
      if (superseded()) return;
      settlePersonSaved(person, saved);
      await reEnrichSavedPerson({ person, rawMarkdown: saved.markdown }, saved.filepath);
    } catch (e: unknown) {
      if (superseded()) return;
      setError(e instanceof Error ? e.message : String(e));
      setPhase("input");
    }
  };

  /** Edit from the saved screen, for a raw Person note or Journal entry: put the
   * form back from what was saved and aim the next Send at that same note/entry.
   * Returns false when nothing raw is saved (the caller then handles an Idea). */
  const editSavedRaw = (): boolean => {
    const savedPerson = savedPersonRef.current;
    if (savedPerson && savedFilepath) {
      submitGenerationRef.current += 1;
      setError(null);
      setDegradedReason(null);
      setEnrichNotice(null);
      setEnrichPending(false);
      setText(savedPerson.person.context);
      setOcrText(savedPerson.person.ocrResult);
      setTags(savedPerson.person.tags);
      setLocation(savedPerson.person.location ?? null);
      setEditingFilepath(savedFilepath);
      setPhase("input");
      return true;
    }
    const savedJournal = savedJournalRef.current;
    if (savedJournal && savedFilepath) {
      submitGenerationRef.current += 1;
      setError(null);
      setDegradedReason(null);
      setEnrichNotice(null);
      setEnrichPending(false);
      setTranscript(savedJournal.transcript);
      setText(savedJournal.notes);
      setTags(savedJournal.tags);
      setLocation(savedJournal.location);
      setPlaces(savedJournal.places);
      setEditingJournal({ date: savedJournal.date, id: savedJournal.id });
      setPhase("input");
      return true;
    }
    return false;
  };

  /** Enrich now / Re-enrich from the saved screen, for a raw Person note or
   * Journal entry. Null when nothing raw is saved (the caller handles an Idea). */
  const reEnrichSavedRaw = (): Promise<void> | null => {
    const savedPerson = savedPersonRef.current;
    if (savedPerson && savedFilepath) return reEnrichSavedPerson(savedPerson, savedFilepath);
    const savedJournal = savedJournalRef.current;
    if (savedJournal && savedFilepath) return reEnrichSavedJournal(savedJournal, savedFilepath);
    return null;
  };

  /** Edit tapped while a raw capture's write or enrichment is in flight. */
  const resumeRawEntryOnEdit = async (): Promise<void> => {
    // Journal and Person write nothing BEFORE enrichment, so their form is still
    // in state — there is nothing to restore. But once enrichment has failed
    // offline they write a raw entry/note, and there are two ways to be here with
    // a raw one already on disk:
    //  - Edit landed MID-write: the form is intact, but the next Send must resume
    //    the entry being written (journalWriteRef/personWriteRef), or it writes a
    //    second copy.
    //  - Edit landed during Enrich now, or an Edit-then-Send: the saved flow has
    //    already CLEARED the form, so it is put back from what was saved — as
    //    editSaved does — and pointed at that same entry/note.
    // The form-is-empty test is what tells the two apart: a mid-write form holds
    // the user's words, and restoring over it would replace them with older ones.
    if (mode === "journal") {
      let target: { date: string; id: string } | null = null;
      if (journalWriteRef.current) {
        try {
          target = await journalWriteRef.current;
        } catch {
          // The write failed: nothing is on disk, so the resubmit starts afresh.
        }
      }
      const saved = savedJournalRef.current;
      if (saved && !transcript.trim() && !text.trim()) {
        setTranscript(saved.transcript);
        setText(saved.notes);
        setTags(saved.tags);
        setLocation(saved.location);
        setPlaces(saved.places);
        target = target ?? { date: saved.date, id: saved.id };
      }
      if (target) setEditingJournal(target);
    }
    if (mode === "person") {
      let path: string | null = null;
      if (personWriteRef.current) {
        try {
          path = (await personWriteRef.current).filepath;
        } catch {
          // As above.
        }
      }
      const saved = savedPersonRef.current;
      if (saved && !text.trim() && !ocrText.trim()) {
        setText(saved.person.context);
        setOcrText(saved.person.ocrResult);
        setTags(saved.person.tags);
        setLocation(saved.person.location ?? null);
        path = path ?? savedFilepath;
      }
      if (path) setEditingFilepath(path);
    }
  };

  /** A new attempt starts: forget the previous attempt's in-flight raw writes. */
  const resetRawWrites = (): void => {
    journalWriteRef.current = null;
    personWriteRef.current = null;
  };

  const hasSavedRaw = (): boolean =>
    Boolean(savedPersonRef.current || savedJournalRef.current);

  return {
    editingJournal,
    setEditingJournal,
    savePersonOffline,
    resubmitPersonEdit,
    saveJournalOffline,
    resubmitJournalEdit,
    editSavedRaw,
    reEnrichSavedRaw,
    resumeRawEntryOnEdit,
    resetRawWrites,
    hasSavedRaw,
  };
}
