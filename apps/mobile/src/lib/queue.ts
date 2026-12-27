/**
 * Offline capture queue for carnet v0.2.
 *
 * When OmniRoute is unreachable (network error or 5xx), a capture is stored
 * in AsyncStorage (a JSON array under a single key). On reconnect or app
 * foreground, a drain loop processes the queue oldest-first:
 *   - Success → write file to disk + remove row
 *   - 4xx (permanent failure) → mark as failed, stop auto-retrying
 *   - Network error / 5xx → leave in queue, retry next drain
 * While the app stays open, queueRetry.ts re-runs the drain on a backoff timer.
 *
 * The API key is NOT stored in the queue — it is read fresh from SecureStore
 * on each drain pass. Only the raw user input is persisted.
 *
 * Storage note: this used expo-sqlite, but that native module throws a SharedRef
 * ABI error on-device (expo-sqlite@55 against the SDK-54 expo-modules-core), so
 * the queue never persisted. AsyncStorage's native module is already present and
 * working (see storage.ts), needs no native rebuild, and the queue only holds a
 * handful of small text rows — SQLite was overkill.
 *
 * Note: background execution on Android is limited. If the app is fully killed,
 * draining happens on next foreground open — not a regression vs. navetted.
 */

import { isAiEnabled } from "./aiEnabled";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Haptics from "expo-haptics";

import { createLock, localId, sanitizeError } from "./asyncQueueUtils";
import {
  decryptPayload,
  encryptPayload,
  isEncryptedEnvelope,
  QueueKeyUnavailableError,
} from "./queueCrypto";

import {
  enrichIdea,
  enrichJournal,
  enrichNote,
  enrichPerson,
  isPermanentError,
  isNotConfiguredError,
  isInsecureTransportError,
} from "./dispatcher";
import {
  writeIdea,
  writeNote,
  appendJournal,
  writePerson,
  slugify,
  injectAttachments,
  injectPlaces,
  updateNoteIfUnchanged,
  readNote,
  type AttachmentRef,
  type Place,
} from "./writer";
import { mergeUserTags } from "./tags";
import { applyEnrichedPerson, RAW_NOTE_MARKER_FIELDS } from "./personInPlace";
import { watchJournalHold } from "./journalEntryHold";
import { enrichPendingJournalEntry } from "./journalRawEntry";
import { upsertFrontmatterField } from "./frontmatter";
import { HttpError } from "./httpClient";
import { createQueueBackoff } from "./queueBackoff";
import { invalidateNoteIndex, upsertNoteInIndex } from "./vault";
import { publishVaultDataChange } from "./vaultDataChanges";
import { getSettings } from "./settings";
import { captureVaultContext, isVaultContext, type VaultContext } from "./vaultContext";
import { resolveContextRoot, type Root } from "./vaultRoot";
import {
  DEFAULT_VAULT_PROFILE_ID,
  normaliseVaultProfileState,
  activeVaultProfile,
} from "./vaultProfiles";
import { deriveTitle } from "@carnet/shared";

/** Inject a `location: lat,lon` frontmatter field, or a no-op when unset. */
function injectLocation(markdown: string, location?: string): string {
  return location ? upsertFrontmatterField(markdown, "location", location) : markdown;
}

/** The modes a queue row can carry — derived, so it can never drift from the
 * payload union below. Row-level plaintext metadata only (the Sync dialog
 * stamps it); the drain routes on the decrypted payload's own `mode`. */
export type CaptureMode = QueuePayload["mode"];


/** Raw user input stored in the queue — no credentials. Attachments carry only
 * their `../{subdir}/{name}` rel-paths: the binaries are written to disk before
 * enqueue (local + offline-safe), so the queue stays small and never holds
 * base64 — same rule as "the API key is read fresh, never queued". */
export interface IdeaPayload {
  mode: "idea";
  text: string;
  attachments?: AttachmentRef[];
  /** User-entered tags, merged into frontmatter on drain (offline parity). */
  tags?: string[];
  /** User-selected `lat,lon`, injected into frontmatter on drain. */
  location?: string;
  /**
   * Save-first (B4): when set, the raw Idea note already exists on disk at this
   * path (written immediately on Save, before a transient enrichment failure
   * queued it). The drain then updates THIS file in place instead of creating a
   * new one — otherwise the drain would write a duplicate note. Absent for the
   * classic offline path where nothing was written before queuing.
   */
  filepath?: string;
  /** mtime baseline captured at the raw write, guarding the in-place overwrite
   * so a synced/user edit during the queue window isn't clobbered. */
  baselineMtime?: number | null;
  /** The raw note's exact bytes at that same write. SAF vaults report no mtime,
   * so this is what carries the guard there — see updateNoteIfUnchanged. */
  baselineContent?: string | null;
}

/** A note captured offline — or a save-first note whose enrichment failed
 * transiently. Mirrors IdeaPayload exactly (attachments, tags, location, the
 * save-first filepath + baselines); only the prompt and the folder differ. */
export interface NotePayload extends Omit<IdeaPayload, "mode"> {
  mode: "note";
}

export interface JournalPayload {
  mode: "journal";
  transcript: string;
  notes: string;
  date: string;
  attachments?: AttachmentRef[];
  /** User-entered tags, merged into frontmatter on drain (offline parity). */
  tags?: string[];
  /** User-selected `lat,lon`, injected into frontmatter on drain. */
  location?: string;
  /** Named places for this entry, injected into its body on drain. Journal
   * only — Idea/Person captures have no places surface. */
  places?: Place[];
  /**
   * Raw-first (offline): when set, the entry's raw words are ALREADY in the day
   * file `date`, between a marker pair carrying this id (see journalPending.ts).
   * The drain then enriches THAT span in place instead of appending a second
   * copy of the entry. If the span is gone (the user deleted or reworked it) the
   * row counts as processed — there is nothing left to enrich.
   */
  pendingEntryId?: string;
}

export interface PersonPayload {
  mode: "person";
  ocrResult: string;
  context: string;
  /** User-entered tags, merged into frontmatter on drain (offline parity). */
  tags?: string[];
  /** User-selected `lat,lon`, injected into frontmatter on drain. */
  location?: string;
  /**
   * Raw-first (offline): when set, the raw Person note already exists on disk at
   * this path (see personSaveFirst.ts), so the drain enriches THAT file in place
   * instead of writing a second one. Absent for a classic queued capture.
   */
  filepath?: string;
  /** mtime baseline captured at the raw write. */
  baselineMtime?: number | null;
  /** The raw note's exact bytes at that write — the SAF conflict guard. */
  baselineContent?: string | null;
}

/** Every new row records the vault root it belonged to when queued. */
export type QueuePayload = (IdeaPayload | JournalPayload | PersonPayload | NotePayload) & {
  vaultContext?: VaultContext;
};

export interface QueueRow {
  id: string;
  mode: CaptureMode;
  payload_json: string;
  created_at: number;
  attempts: number;
  last_error: string | null;
}

const QUEUE_KEY = "carnet:queue:v1";
/** Exported so UI surfaces (the sync-detail sheet) can classify a row as
 * permanently failed with the same threshold the drain uses — a duplicated
 * literal would silently drift if this cap changes. */
export const MAX_AUTO_RETRY_ATTEMPTS = 10;
/** Sentinel attempts value meaning "permanent failure — do not auto-retry".
 * Set when OmniRoute returns a 4xx (auth, bad model, malformed input). */
const PERMANENT_FAILURE_ATTEMPTS = MAX_AUTO_RETRY_ATTEMPTS;

/** Single-flight guard. CaptureScreen mounts re-trigger drainQueue and a
 * connectivity event could fire in parallel. Without this, two drains read
 * the same rows and both try to write — double-write to disk + double-charge
 * OmniRoute. */
let _draining = false;

/** Limits what the unattended retry may re-send. See queueBackoff.ts. */
const backoff = createQueueBackoff();

// ── AsyncStorage-backed storage ──────────────────────────────────────────
// The queue is a JSON array of QueueRow under QUEUE_KEY. Mirrors storage.ts's
// recents-history persistence.

/** Read the queue, decrypting each row's payload.
 *
 * Rows are sealed at rest (see queueCrypto) but plaintext in memory — every
 * consumer below this line works with a normal `payload_json` string.
 *
 * Two kinds of unsealed row are passed through untouched rather than decrypted:
 *   - Legacy rows written before encryption shipped. They are still valid JSON
 *     and drain normally; the next `saveRows` seals them (see below), so the
 *     migration completes on the first write after upgrade with no separate
 *     migration step and no risk of dropping a queued capture.
 *   - Rows whose decryption fails. These keep their sealed text; `drainQueue`
 *     tries them again and decides whether they are lost or only locked for now. */
async function loadRows(): Promise<QueueRow[]> {
  const raw = await AsyncStorage.getItem(QUEUE_KEY);
  if (!raw) return [];
  let parsed: QueueRow[];
  try {
    const candidate = JSON.parse(raw) as QueueRow[];
    if (!Array.isArray(candidate)) return [];
    parsed = candidate;
  } catch {
    return [];
  }
  return Promise.all(
    parsed.map(async (row) => {
      if (!isEncryptedEnvelope(row.payload_json)) return row;
      try {
        return { ...row, payload_json: await decryptPayload(row.payload_json) };
      } catch {
        return row;
      }
    }),
  );
}

/** Write the queue, sealing each row's payload.
 *
 * Only `payload_json` is sealed. The surrounding metadata — `mode`,
 * `created_at`, `attempts`, `last_error` — stays plaintext, which is a
 * deliberate call rather than an oversight: it lets the queue be counted,
 * sorted and triaged without touching the keystore, and it leaks only that a
 * capture of some kind happened and when, not its content. (`last_error` is
 * already run through sanitizeError, so it carries no credentials.) If the
 * capture MODE alone is ever considered sensitive — `person` implies a
 * business card was scanned — the envelope would need to cover the whole row.
 *
 * Encrypting here rather than at each call site means every write path —
 * enqueue, attempt bumps, removals — is covered by construction, and a new
 * caller cannot forget to encrypt. Already-sealed values are left alone so a
 * row that failed to decrypt is not double-wrapped; real payloads are
 * `JSON.stringify` output and so never collide with the envelope prefix. */
async function saveRows(rows: QueueRow[]): Promise<void> {
  const sealed = await Promise.all(
    rows.map(async (row) =>
      isEncryptedEnvelope(row.payload_json)
        ? row
        : { ...row, payload_json: await encryptPayload(row.payload_json) },
    ),
  );
  await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(sealed));
}

/** Serialize read-modify-write so a concurrent enqueue during a drain pass
 * (CaptureScreen mount drains while a new failed capture enqueues) can't lose a
 * row. This queue's own lock instance (see asyncQueueUtils.createLock). */
const withLock = createLock();

/** Remove a row by id (locked read-modify-write). */
function removeRow(id: string): Promise<void> {
  return withLock(async () => {
    const rows = await loadRows();
    await saveRows(rows.filter((r) => r.id !== id));
  });
}

/** Bump a row's attempt count + last_error by id (locked read-modify-write).
 * Computes the next attempts value from the freshly-loaded row (not a stale
 * drain snapshot), collapsing a permanent (4xx) failure to the sentinel. */
function bumpAttempts(
  id: string,
  permanent: boolean,
  last_error: string,
): Promise<void> {
  return withLock(async () => {
    const rows = await loadRows();
    const i = rows.findIndex((r) => r.id === id);
    if (i === -1) return;
    const attempts = permanent
      ? PERMANENT_FAILURE_ATTEMPTS
      : rows[i].attempts + 1;
    rows[i] = { ...rows[i], attempts, last_error };
    await saveRows(rows);
  });
}

/** Returns the current depth of the pending queue (excluding permanently failed). */
export async function getQueueDepth(): Promise<number> {
  const rows = await loadRows();
  return rows.filter((r) => r.attempts < MAX_AUTO_RETRY_ATTEMPTS).length;
}

/** Read-only snapshot of the queue rows — feeds the sync-detail sheet so it
 * can list what's waiting (mode, age, failure) without exposing the locked
 * mutation paths. */
export async function listQueueRows(): Promise<QueueRow[]> {
  const rows = await loadRows();
  return rows.map((r) => ({ ...r }));
}

/** Pending vs permanently-failed row counts in one read — feeds the sync
 * status indicator so it can distinguish "working through a backlog" from
 * "something needs your attention" without two storage round-trips. */
export async function getQueueCounts(): Promise<{
  pending: number;
  failed: number;
  /** Rows of either kind whose capture is not in a vault file yet. */
  unsaved: number;
}> {
  const rows = await loadRows();
  let pending = 0;
  let failed = 0;
  for (const r of rows) {
    if (r.attempts < MAX_AUTO_RETRY_ATTEMPTS) pending += 1;
    else failed += 1;
  }
  return { pending, failed, unsaved: rows.filter((r) => !isSavedToVault(r)).length };
}


/** Enqueue a failed capture for later retry. */
export async function enqueue(payload: QueuePayload): Promise<void> {
  // Capture the routing decision before taking the storage lock. A caller with
  // a longer-running operation supplies its earlier snapshot; the fallback
  // protects short paths such as notification capture.
  const vaultContext =
    payload.vaultContext ?? captureVaultContext(await getSettings());
  const queuedPayload: QueuePayload = { ...payload, vaultContext };
  await withLock(async () => {
    const rows = await loadRows();
    rows.push({
      id: localId(),
      mode: payload.mode,
      payload_json: JSON.stringify(queuedPayload),
      created_at: Date.now(),
      attempts: 0,
      last_error: null,
    });
    await saveRows(rows);
  });
  publishVaultDataChange({ vaults: [], queue: true });
  // Light haptic so the user feels the offline queue accept the capture.
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
}

/** Map a pre-profile row to the migrated default vault, never a later switch. */
function legacyQueueContext(settings: Awaited<ReturnType<typeof getSettings>>): VaultContext {
  const state = normaliseVaultProfileState({
    profiles: settings.vaultProfiles,
    activeProfileId: settings.activeVaultProfileId,
    legacyCaptureFolderPath: settings.captureFolderPath,
  });
  const profile =
    state.profiles.find((candidate) => candidate.id === DEFAULT_VAULT_PROFILE_ID) ??
    activeVaultProfile(state);
  return { profileId: profile.id, rootUri: profile.rootUri };
}

/**
 * Drain the queue: process all pending captures oldest-first.
 * Resolves when the drain pass is complete (or queue is empty).
 * Each successful item writes its file and removes the row.
 *
 * Single-flight: parallel callers are a no-op once one drain is in flight.
 * Errors are classified — 4xx from OmniRoute marks the row as permanent
 * failure (won't auto-retry), network/5xx increments attempts normally.
 *
 * `background` marks the unattended retry (queueRetry.ts). It repeats on a
 * timer, so an outage must not use up the attempts of captures that are fine:
 *   - Provider known to be unreachable (pre-flight, nothing sent) → end the pass;
 *     it costs the row nothing and the rows behind it would meet the same answer.
 *   - Any other failure except a 4xx (timeout, 5xx, malformed reply, failed
 *     vault write) → the row waits longer before its next unattended send, up to
 *     a limit (queueBackoff.ts), and the pass goes on: a capture that always
 *     fails must not hold up the ones behind it.
 *
 * Any pass leaves a raw Journal entry alone while a screen is working on it
 * (journalEntryHold.ts); the row stays queued.
 *
 * Open screens are told once, after the pass, if it changed anything — and
 * straight away for each raw Journal entry finished in its day file.
 */
export async function drainQueue(opts: { background?: boolean } = {}): Promise<void> {
  if (_draining) return;
  _draining = true;
  let changed = false;
  // With AI off, queued rows wait untouched: no attempts used, nothing lost.
  if (!(await isAiEnabled())) {
    _draining = false;
    return;
  }
  const vaults: VaultContext[] = [];
  try {
    const rows = (await loadRows())
      .filter((r) => r.attempts < MAX_AUTO_RETRY_ATTEMPTS)
      .sort((a, b) => a.created_at - b.created_at);

    for (const row of rows) {
      if (opts.background && !backoff.isDue(row.id)) continue;
      let payload: QueuePayload;
      try {
        // Still sealed means loadRows could not open it. Ask again to learn why.
        const json = isEncryptedEnvelope(row.payload_json)
          ? await decryptPayload(row.payload_json)
          : row.payload_json;
        payload = JSON.parse(json) as QueuePayload;
      } catch (e: unknown) {
        // The key could not be read, so the capture may be fine. Keep every row,
        // at no cost in attempts, for a later pass.
        if (e instanceof QueueKeyUnavailableError) break;
        // Corrupt row, or sealed under a key that no longer exists — remove it
        await removeRow(row.id);
        changed = true;
        continue;
      }

      try {
        const drained = await processRow(payload);
        if (drained === null) continue;
        // Success: remove from queue
        await removeRow(row.id);
        backoff.forget(row.id);
        changed = true;
        vaults.push(drained.vaultContext);
        await indexDrainedNote(drained);
        // The rest of the pass can take minutes. A day file on screen has to show
        // this entry now: an edit begun on the old text would undo it on Save.
        if (payload.mode === "journal" && payload.pendingEntryId) {
          publishVaultDataChange({ vaults: [drained.vaultContext], queue: true });
        }
      } catch (e: unknown) {
        // Blank OmniRoute URL: every remaining row would fail identically.
        // Stop the pass and leave all rows intact — do NOT burn retry attempts
        // (which would eventually mark genuine captures permanently failed).
        // They'll drain on the next open once the user sets a URL.
        //
        // A plain-http remote URL is the same shape of problem: the request is
        // rejected before it leaves the device and no number of drains will
        // change that until Settings do, so it takes the same break rather
        // than burning attempts down to a permanent failure.
        if (isNotConfiguredError(e) || isInsecureTransportError(e)) break;
        if (opts.background && !isPermanentError(e)) {
          if (e instanceof HttpError && e.unreachable) break;
          backoff.recordFailure(row.id);
          continue;
        }
        const raw = e instanceof Error ? e.message : String(e);
        const msg = sanitizeError(raw);
        // 4xx → mark as permanent failure immediately. Retrying a 401 ten
        // times in seconds doesn't help — the user needs to fix the cause.
        // The attempts increment is computed inside the lock from the current
        // row, not this drain's snapshot.
        await bumpAttempts(row.id, isPermanentError(e), msg);
        changed = true;
      }
    }
  } finally {
    _draining = false;
    if (changed) publishVaultDataChange({ vaults, queue: true });
  }
}

/** What one processed row left behind. `filepath` is null when nothing was
 * written (the note or entry it was for is gone, or has moved on). */
interface DrainedRow {
  vaultContext: VaultContext;
  root: Root;
  filepath: string | null;
}

/** Put the drained note's fresh title/tags/status in its vault's cached index.
 * An upsert, not an invalidation: a vault refresh usually runs at the same time
 * (both start on foreground) and would otherwise cache the pre-drain note it had
 * already read, and dropping the cache would cost the next screen a full scan.
 * Best-effort: the capture is already safe on disk. */
async function indexDrainedNote({ vaultContext, root, filepath }: DrainedRow): Promise<void> {
  if (!filepath) return;
  const { profileId } = vaultContext;
  try {
    const markdown = await readNote(filepath);
    if (await upsertNoteInIndex(filepath, markdown, profileId, root)) return;
  } catch {
    // Fall through: an index that may be wrong is worse than a rebuild.
  }
  await invalidateNoteIndex(profileId, root).catch(() => undefined);
}

/** Drain an Idea or Note row. One body for both on purpose: the compose order
 * and the save-first in-place update are identical; only the prompt and the
 * folder differ by mode. */
async function drainSaveFirstText(
  payload: IdeaPayload | NotePayload,
  vaultContext: VaultContext,
  root: Root,
): Promise<string> {
  const enrich = payload.mode === "note" ? enrichNote : enrichIdea;
  const result = await enrich(payload.text, { vaultContext });
  // Binaries were already written to disk at enqueue; fold their rel-paths
  // back into the body so the drained note matches the online capture.
  // Tags are merged AFTER attachments so the frontmatter merge sees the final body.
  const md = injectLocation(
    mergeUserTags(injectAttachments(result.markdown, payload.attachments ?? []), payload.tags),
    payload.location,
  );
  if (payload.filepath) {
    // Save-first: the raw note is already on disk — update it in place,
    // guarded so a synced/user edit during the queue window is kept rather
    // than clobbered. A skipped write (conflict) still counts as processed;
    // the raw note stays and the user's edit wins.
    await updateNoteIfUnchanged(
      payload.filepath,
      md,
      payload.baselineMtime ?? null,
      payload.baselineContent ?? null,
    );
    return payload.filepath;
  }
  const title = deriveTitle(result.markdown);
  const slug = slugify(title) || "untitled";
  const write = payload.mode === "note" ? writeNote : writeIdea;
  return (await write(slug, md, root)).filepath;
}

/** Process a single queued payload: enrich + write to disk. Null when it was
 * left for a later pass because Journal entries are held. */
async function processRow(payload: QueuePayload): Promise<DrainedRow | null> {
  // Legacy rows have no context. Their pre-profile settings root is normalized
  // to the default registration, not reinterpreted as whichever profile the
  // user selected after upgrading.
  const vaultContext = payload.vaultContext && isVaultContext(payload.vaultContext)
    ? payload.vaultContext
    : legacyQueueContext(await getSettings());
  const root = resolveContextRoot(vaultContext);
  let filepath: string | null = null;
  if (payload.mode === "idea" || payload.mode === "note") {
    filepath = await drainSaveFirstText(payload, vaultContext, root);
  } else if (payload.mode === "journal" && payload.pendingEntryId) {
    // Raw-first: enrich the entry already in the day file. The typed model
    // error propagates (drainQueue classifies the row from it); `missing` and
    // `empty` are terminal, not failures — a thrown error would burn retry
    // attempts on a row that can never succeed.
    const shouldApply = watchJournalHold();
    if (!shouldApply) return null;
    const outcome = await enrichPendingJournalEntry(
      { date: payload.date, id: payload.pendingEntryId, shouldApply },
      vaultContext,
    );
    if (outcome.kind === "cancelled") return null;
    if (outcome.kind === "updated") filepath = outcome.filepath;
  } else if (payload.mode === "journal") {
    const result = await enrichJournal(
      { transcript: payload.transcript, notes: payload.notes },
      { vaultContext },
    );
    // Same compose order as the online path (confirmSaveJournal): places go in
    // last, on this entry's own fragment, before appendJournal accumulates it.
    const md = injectPlaces(
      injectLocation(
        mergeUserTags(injectAttachments(result.markdown, payload.attachments ?? []), payload.tags),
        payload.location,
      ),
      payload.places ?? [],
    );
    ({ filepath } = await appendJournal(payload.date, md, root));
  } else if (payload.mode === "person" && payload.filepath) {
    // Raw-first: enrich the note already on disk, in place and guarded. A
    // conflict (the note was edited meanwhile) still counts as processed — the
    // user's version wins and the note stays as it is.
    // Skip a STALE row before paying for a model call. Edit-then-Send and Enrich
    // now each leave the row queued by the earlier save behind; by the time it
    // drains, the note has been rewritten or already enriched, and the baseline
    // guard below would drop the reply anyway — after a full LLM round trip.
    // Only checked when the baseline bytes are known (a file:// vault with an
    // mtime baseline relies on that guard alone).
    if (payload.baselineContent != null) {
      const current = await readNote(payload.filepath).catch(() => null);
      if (current !== payload.baselineContent) return { vaultContext, root, filepath };
    }
    // The model call stays HERE (not inside enrichPersonInPlace) so a failure
    // keeps its type — drainQueue classifies a row as permanent or not-configured
    // from it. Only the guarded merge-and-write is shared.
    const result = await enrichPerson(
      { ocrResult: payload.ocrResult, context: payload.context },
      { vaultContext },
    );
    await applyEnrichedPerson(
      {
        filepath: payload.filepath,
        expectedMtime: payload.baselineMtime ?? null,
        expectedContent: payload.baselineContent ?? null,
        preserveFrontmatterFrom: payload.baselineContent ?? undefined,
        neverPreserve: RAW_NOTE_MARKER_FIELDS,
        tags: payload.tags ?? [],
        location: payload.location,
        vaultContext,
      },
      result.markdown,
    );
    filepath = payload.filepath;
  } else if (payload.mode === "person") {
    const result = await enrichPerson(
      { ocrResult: payload.ocrResult, context: payload.context },
      { vaultContext },
    );
    // Extract name — pass empty strings to writePerson so it falls back to markdown
    ({ filepath } = await writePerson(
      "",
      "",
      injectLocation(mergeUserTags(result.markdown, payload.tags), payload.location),
      root,
    ));
  } else {
    // A row this build can't route (e.g. written by a newer build, then the
    // app was downgraded). Throwing keeps it in the queue — it burns attempts
    // and ends up failed, visible in the Sync dialog — instead of drainQueue
    // removing it as if it had drained.
    const unhandled: never = payload;
    throw new Error(
      `Unsupported queued capture mode: ${String((unhandled as { mode?: unknown }).mode)}`,
    );
  }
  return { vaultContext, root, filepath };
}

/**
 * Returns all rows including permanently-failed ones (for debugging / admin).
 */
export async function getAllQueueRows(): Promise<QueueRow[]> {
  const rows = await loadRows();
  return [...rows].sort((a, b) => a.created_at - b.created_at);
}

/**
 * True for a permanently failed row whose words are already in the vault, so
 * removing it only gives up on the enrichment. Rows from older builds, rows from
 * newer ones and rows that cannot be decrypted may hold the only copy: false.
 */
export function isDismissableRow(row: QueueRow): boolean {
  return row.attempts >= MAX_AUTO_RETRY_ATTEMPTS && isSavedToVault(row);
}

/** Whether the row's words are already in a vault file, so the row only asks for
 * enrichment. False for a row that may be the only copy of a capture. */
function isSavedToVault(row: QueueRow): boolean {
  let payload: QueuePayload;
  try {
    payload = JSON.parse(row.payload_json) as QueuePayload;
  } catch {
    return false;
  }
  switch (payload?.mode) {
    case "idea":
    case "note":
    case "person":
      return !!payload.filepath;
    case "journal":
      return !!payload.pendingEntryId;
    default:
      return false;
  }
}

/** Remove the given rows, keeping any that `isDismissableRow` rejects. Takes the
 * ids the user was shown, so a row that failed since then stays visible. */
export async function dismissFailedRows(ids: readonly string[]): Promise<void> {
  await withLock(async () => {
    const rows = await loadRows();
    await saveRows(rows.filter((r) => !(ids.includes(r.id) && isDismissableRow(r))));
  });
  publishVaultDataChange({ vaults: [], queue: true });
}
