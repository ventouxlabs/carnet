/**
 * Raw-first Journal capture: save the entry into the day file NOW, enrich it
 * later, in place.
 *
 * A Journal capture normally enriches first and shows a preview before anything
 * is written. With no connection that left the capture in the opaque offline
 * queue — nothing in the vault, nothing to edit, no way to enrich it by hand.
 * Here the user's words are appended to today's day file inside a marker pair
 * (see journalPending.ts), where they are safe, visible in Obsidian at once and
 * editable. Enrichment — automatic via the queue, or "Enrich now" — later
 * replaces exactly that span.
 *
 * Only the OFFLINE path uses this; the online Journal capture is unchanged.
 *
 * Safety rules, because the file is shared with Obsidian and Syncthing:
 *  - The model call runs OUTSIDE any lock. Its result is applied by
 *    `updateJournalDayFile`, which re-reads the file under the same locks
 *    appendJournal takes and re-locates the entry by id in THAT content. So an
 *    entry appended, or an earlier drain applied, while the model was thinking
 *    is kept — nothing is overwritten from a stale snapshot, and nothing needs
 *    re-asking of the model.
 *  - If the entry has been deleted, or its markers damaged, the file is left
 *    exactly as the user has it and the outcome is `missing`.
 */

import { enrichJournal, isInsecureTransportError, isNotConfiguredError, isPermanentError } from "./dispatcher";
import {
  extractFrontmatterField,
  getFrontmatterTags,
  setFrontmatterTags,
  stripFrontmatter,
  upsertFrontmatterField,
} from "./frontmatter";
import {
  findPendingEntry,
  listPendingEntryIds,
  newJournalEntryId,
  pendingBlock,
  replacePendingEntry,
  setPendingEntryText,
} from "./journalPending";
import { mergeUserTags } from "./tags";
import {
  appendJournal,
  injectAttachments,
  injectPlaces,
  updateJournalDayFile,
  type AttachmentRef,
  type Place,
} from "./writer";
import type { VaultContext } from "./vaultContext";
import { resolveContextRoot, type Root } from "./vaultRoot";

/** `2026-12-03` from `…/Journal/2026-12-03.md` (file:// path or SAF content
 * URI, whose last segment is percent-encoded). Null for anything else. */
export function journalDateFromFilepath(filepath: string): string | null {
  const last = filepath.split(/[/\\]/).pop() ?? "";
  let name = last;
  try {
    // A SAF document URI ends in an encoded `Journal%2F2026-12-03.md`.
    name = decodeURIComponent(last).split(/[/\\]/).pop() ?? last;
  } catch {
    // Not valid percent-encoding: use the segment as it is.
  }
  const match = /^(\d{4}-\d{2}-\d{2})\.md$/.exec(name);
  return match ? match[1] : null;
}

export interface RawJournalEntryInput {
  /** `YYYY-MM-DD` — the day file this entry belongs to. */
  date: string;
  /** The user's words: transcript and notes combined. */
  text: string;
  refs: readonly AttachmentRef[];
  tags: string[];
  location: string | null;
  places?: readonly Place[];
}

/**
 * The fragment handed to appendJournal for one raw entry. Frontmatter is only
 * used when this entry CREATES the day file (appendJournal strips it for a later
 * entry and merges its tags/location into the existing block instead), and the
 * compose order matches the online path: attachments, then tags, then location,
 * then places last — on this entry's own fragment, so a second same-day entry
 * keeps its own list.
 */
export function buildRawJournalEntryMarkdown(input: RawJournalEntryInput, id: string): string {
  const base = `---\ndate: ${input.date}\ntags: [journal]\n---\n\n${pendingBlock(id, input.text)}\n`;
  let md = mergeUserTags(injectAttachments(base, [...input.refs]), input.tags);
  if (input.location) md = upsertFrontmatterField(md, "location", input.location);
  return injectPlaces(md, input.places ?? []);
}

export interface SavedRawJournalEntry {
  id: string;
  date: string;
  filepath: string;
  /** The whole day file as persisted — what the note index should be built from. */
  markdown: string;
}

/** Append the raw entry to its day file (creating it if need be). */
export async function saveRawJournalEntry(
  input: RawJournalEntryInput,
  vaultContext?: VaultContext,
): Promise<SavedRawJournalEntry> {
  const id = newJournalEntryId();
  const markdown = buildRawJournalEntryMarkdown(input, id);
  const root = vaultContext ? resolveContextRoot(vaultContext) : undefined;
  const { filepath, markdown: dayFile } = root
    ? await appendJournal(input.date, markdown, root)
    : await appendJournal(input.date, markdown);
  return { id, date: input.date, filepath, markdown: dayFile };
}

function rootOf(vaultContext?: VaultContext): Root | undefined {
  return vaultContext ? resolveContextRoot(vaultContext) : undefined;
}

/** Rewrite the words of a still-pending entry (the user tapped Edit). Tags the
 * user ADDED while editing are unioned into the day's; a location they set
 * replaces the day's (a day file has one, the latest capture's winning — as in
 * appendJournal). Removing a tag or place is not supported here: those live in
 * the file now and are the user's to edit. Returns the day file's new content,
 * or null when the entry is no longer there. */
export async function editRawJournalEntry(
  input: { date: string; id: string; text: string; tags?: string[]; location?: string | null },
  vaultContext?: VaultContext,
): Promise<{ filepath: string; markdown: string } | null> {
  return updateJournalDayFile(
    input.date,
    (current) => {
      let next = setPendingEntryText(current, input.id, input.text);
      if (next === null) return null;
      next = mergeUserTags(next, input.tags);
      if (input.location) next = upsertFrontmatterField(next, "location", input.location);
      return next;
    },
    rootOf(vaultContext),
  );
}

/** The current words of a pending entry, read from the file (which the user may
 * have edited in Obsidian). Null when the entry is gone. */
export async function readPendingEntryText(
  input: { date: string; id: string },
  vaultContext?: VaultContext,
): Promise<string | null> {
  // An object, not a `let`: TypeScript does not see a closure's assignment.
  const found: { text: string | null } = { text: null };
  await updateJournalDayFile(
    input.date,
    (current) => {
      found.text = findPendingEntry(current, input.id)?.text ?? null;
      return null; // read only — never write
    },
    rootOf(vaultContext),
  );
  return found.text;
}

export type JournalEntryOutcome =
  | { kind: "updated"; filepath: string; markdown: string }
  /** The entry (or its markers, or the day file) is gone — the file was left
   * exactly as it is. Nothing to retry. */
  | { kind: "missing" }
  /** The entry has no words to enrich. Left in place. */
  | { kind: "empty" }
  /** The caller withdrew (`shouldApply` said no) after the model had answered.
   * The reply was discarded and the file left exactly as it was. */
  | { kind: "cancelled" };

/** `people:`/`ideas:` are carried onto the day file only when this entry made
 * it the day's FIRST — online, the first entry's whole frontmatter becomes the
 * day's, and a later entry's is dropped (see appendJournal). A raw first entry
 * has only date/tags, so without this an offline-first day would lack them. */
const FIRST_ENTRY_FIELDS = ["people", "ideas"] as const;

function hasValue(raw: string | null): boolean {
  if (raw === null) return false;
  const v = raw.trim();
  return v !== "" && v !== "[]" && v !== "''" && v !== '""';
}

/**
 * Fold an enrichment reply into the day file's content: replace the entry span
 * with the reply's body, union its tags into the day's, and carry people/ideas
 * when the day has none. Null when the entry cannot be found cleanly.
 */
export function applyEnrichedJournalEntry(
  current: string,
  id: string,
  enrichedMarkdown: string,
): string | null {
  const body = stripFrontmatter(enrichedMarkdown).trim();
  if (!body) return null;
  let next = replacePendingEntry(current, id, body);
  if (next === null) return null;
  const enrichedTags = getFrontmatterTags(enrichedMarkdown);
  if (enrichedTags.length > 0) {
    next = setFrontmatterTags(next, [...getFrontmatterTags(next), ...enrichedTags]);
  }
  for (const field of FIRST_ENTRY_FIELDS) {
    const value = extractFrontmatterField(enrichedMarkdown, field);
    if (hasValue(value) && !hasValue(extractFrontmatterField(next, field))) {
      next = upsertFrontmatterField(next, field, (value as string).trim());
    }
  }
  return next;
}

/**
 * Enrich one pending entry in place. THROWS the model call's typed error on
 * failure — the queue drain classifies a row as permanent or not-configured from
 * it — so UI callers use {@link finishJournalEntry}, which flattens it.
 */
export async function enrichPendingJournalEntry(
  input: {
    date: string;
    id: string;
    /** Asked once, after the model has answered and before anything is written.
     * False discards the reply — how a screen abandons an enrichment (the user
     * tapped Edit) without it landing on words they are about to rewrite. */
    shouldApply?: () => boolean;
  },
  vaultContext?: VaultContext,
): Promise<JournalEntryOutcome> {
  const text = await readPendingEntryText(input, vaultContext);
  if (text === null) return { kind: "missing" };
  if (!text) return { kind: "empty" };

  // No lock held across this call: it can take a minute.
  const result = await enrichJournal({ transcript: text, notes: "" }, { vaultContext });
  if (input.shouldApply && !input.shouldApply()) return { kind: "cancelled" };

  const applied = await updateJournalDayFile(
    input.date,
    (current) => applyEnrichedJournalEntry(current, input.id, result.markdown),
    rootOf(vaultContext),
  );
  return applied
    ? { kind: "updated", filepath: applied.filepath, markdown: applied.markdown }
    : { kind: "missing" };
}

export type FinishJournalEntryOutcome =
  | JournalEntryOutcome
  | { kind: "failed"; transient: boolean; reason: string };

/** {@link enrichPendingJournalEntry} for screens: never throws; a failure is
 * classified so the caller can say "offline" rather than "error". */
export async function finishJournalEntry(
  input: { date: string; id: string; shouldApply?: () => boolean },
  vaultContext?: VaultContext,
): Promise<FinishJournalEntryOutcome> {
  try {
    return await enrichPendingJournalEntry(input, vaultContext);
  } catch (e: unknown) {
    const reason = e instanceof Error ? e.message : String(e);
    // Not-configured, 4xx and insecure-transport are permanent: no retry helps.
    const transient =
      !isNotConfiguredError(e) && !isPermanentError(e) && !isInsecureTransportError(e);
    return { kind: "failed", transient, reason };
  }
}

export type FinishAllJournalEntriesOutcome =
  /** At least one entry was enriched. `markdown` is the whole day file now.
   * `reason` is set when a LATER entry failed after earlier ones had landed —
   * the work done is kept, and the user is told about the rest. */
  | { kind: "updated"; markdown: string; reason?: string }
  | { kind: "failed"; reason: string };

/**
 * Enrich every pending entry in a day file, one after another — what "Finish
 * enrichment" does on a Journal note. Sequential on purpose: each entry's
 * result is applied under the file's lock against the file as it is then, and
 * one model call at a time is kinder to a slow local model. Stops at the first
 * failure (the next entry would almost certainly fail the same way).
 */
export async function finishAllPendingJournalEntries(
  input: { filepath: string },
  vaultContext?: VaultContext,
): Promise<FinishAllJournalEntriesOutcome> {
  const date = journalDateFromFilepath(input.filepath);
  if (!date) return { kind: "failed", reason: "This is not a Journal day file." };

  // Read the file as it is now — the screen's copy may be stale.
  const found: { ids: string[] } = { ids: [] };
  await updateJournalDayFile(
    date,
    (current) => {
      found.ids = listPendingEntryIds(current);
      return null;
    },
    rootOf(vaultContext),
  );
  if (found.ids.length === 0) {
    return { kind: "failed", reason: "This day has no entries waiting for enrichment." };
  }

  let markdown: string | null = null;
  for (const id of found.ids) {
    const outcome = await finishJournalEntry({ date, id }, vaultContext);
    if (outcome.kind === "updated") {
      markdown = outcome.markdown;
    } else if (outcome.kind === "failed") {
      return markdown === null
        ? { kind: "failed", reason: outcome.reason }
        : { kind: "updated", markdown, reason: outcome.reason };
    }
    // missing / empty / cancelled: that entry is gone or has no words — move on.
  }
  return markdown === null
    ? { kind: "failed", reason: "The entries waiting for enrichment were changed or removed." }
    : { kind: "updated", markdown };
}
